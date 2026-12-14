#!/usr/bin/env node
// Melete 通用多宿主只读摘要与统计脚本（纯本地运行，零第三方依赖，不联网）。
// 支持 DSH、Codex、Claude Code、Antigravity 与 WorkBuddy；默认优先当前宿主历史。
//
// 用法：
//   node melete/scripts/melete-digest.mjs --detect
//   node melete/scripts/melete-digest.mjs --year 2026 --source auto
//   node melete/scripts/melete-digest.mjs --days 30 --source claude --stats
//   node melete/scripts/melete-digest.mjs --since 2026-01-01 --until 2026-12-31 --domain A
//   node melete/scripts/melete-digest.mjs --all --source dsh,codex --hide-projects --out digest.md
//   node melete/scripts/melete-digest.mjs --source auto --progress

import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  citationId as dshCitationId,
  findLogs as findDshLogs,
  readDshRange,
  redact as dshRedact,
  sessionsRoot as dshSessionsRoot,
  summarizeAiSignals,
  identityLabel,
} from './dsh-digest-core.js'
import {
  CAPABILITY_LABELS,
  CAPABILITY_ORDER,
  computeRhythmAndStats,
  replaceProjectsSmoothly,
} from './tool-capabilities.mjs'

export const SUPPORTED_SOURCES = ['antigravity', 'claude', 'codex', 'dsh', 'workbuddy']

const SOURCE_LABELS = {
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  codex: 'Codex',
  dsh: 'DSH',
  workbuddy: 'WorkBuddy',
}

export function sourceRoot(source) {
  const home = homedir()
  switch (source) {
    case 'dsh': return dshSessionsRoot()
    case 'codex': return process.env.CODEX_HOME || join(home, '.codex')
    case 'claude': return join(process.env.CLAUDE_HOME || join(home, '.claude'), 'projects')
    case 'antigravity': return process.env.ANTIGRAVITY_HOME ? join(process.env.ANTIGRAVITY_HOME, 'brain') : join(home, '.gemini', 'antigravity', 'brain')
    case 'workbuddy': return join(process.env.WORKBUDDY_HOME || join(home, '.workbuddy'), 'sessions')
    default: return ''
  }
}

export function redact(s) {
  if (typeof s !== 'string') return ''
  return dshRedact(
    s
      .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[密钥]')
      .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._+/=-]+/gi, '[凭据]')
      .replace(/\b(?:api[_-]?key|access[_-]?token|password|secret)\s*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '[凭据]')
      .replace(/(?:~\/|\/(?:Users|home|private|Volumes|tmp)\/|[A-Z]:\\)[^\s<>"']+/gi, '[路径]'),
  )
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}……` : s)
const pad2 = n => String(n).padStart(2, '0')
const dayOf = ms => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}
const fmtTime = ms => {
  const d = new Date(ms)
  return `${dayOf(ms)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}
const shortIdOf = id => dshCitationId(String(id || '')) || String(id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 8) || 'session'

function safeEntry(path, type) {
  try {
    const info = lstatSync(path)
    if (/(?:^|[\/])private(?:[\/]|$)/i.test(realpathSync(path).replace(/^\/private\/(?=(?:var|tmp|etc)\/)/, '/'))) return false
    return type === 'dir' ? info.isDirectory() : info.isFile() && info.size <= 64 * 1024 * 1024
  } catch {
    return false
  }
}

function readHistory(file) {
  if (!safeEntry(file, 'file')) throw new Error('history-unreadable')
  return readFileSync(file, { encoding: 'utf8', flag: constants.O_RDONLY | constants.O_NOFOLLOW })
}

function walkFiles(dir, depth, matcher, out = [], limit = 6000) {
  if (depth < 0 || !dir || !safeEntry(dir, 'dir') || out.length >= limit) return out
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (out.length >= limit) break
    if (entry.isSymbolicLink() || entry.name.toLowerCase() === 'private') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkFiles(full, depth - 1, matcher, out, limit)
    else if (entry.isFile() && matcher.test(entry.name)) out.push(full)
  }
  return out
}

export function detectSources() {
  const result = {}
  for (const source of SUPPORTED_SOURCES) {
    const root = sourceRoot(source)
    const exists = Boolean(root && safeEntry(root, 'dir'))
    let files = 0
    if (exists) {
      if (source === 'dsh') files = findDshLogs(0).length
      else if (source === 'codex') {
        files = walkFiles(join(root, 'sessions'), 4, /^rollout-.*\.jsonl$/).length +
          walkFiles(join(root, 'archived_sessions'), 4, /^rollout-.*\.jsonl$/).length
      } else if (source === 'claude') {
        files = walkFiles(root, 3, /\.jsonl$/).length
      } else if (source === 'antigravity') {
        files = walkFiles(root, 3, /^transcript(?:_full)?\.jsonl$/).length
      } else if (source === 'workbuddy') {
        files = walkFiles(root, 3, /\.jsonl$/).length
      }
    }
    result[source] = { label: SOURCE_LABELS[source], root, exists, files }
  }
  return result
}

export function inferCurrentHost(env = process.env) {
  if (env.MELETE_HOST && SUPPORTED_SOURCES.includes(env.MELETE_HOST)) return env.MELETE_HOST
  if (env.ANTIGRAVITY_HOME || env.ANTIGRAVITY_AGENT || env.AGY_ACCOUNT) return 'antigravity'
  if (env.CODEX_HOME || env.CODEX_SANDBOX || env.CODEX_CI || env.CODEX_THREAD_ID) return 'codex'
  if (env.CLAUDE_HOME || env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT) return 'claude'
  if (env.DSH_HOME || env.DSH_PROFILE) return 'dsh'
  if (env.WORKBUDDY_HOME) return 'workbuddy'
  return ''
}

function textFromContent(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map(block => {
        if (typeof block === 'string') return block
        if (block?.type === 'text' || block?.type === 'input_text' || block?.type === 'output_text') return block.text ?? ''
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

function normalizeProject(raw, source = '') {
  const name = raw ? basename(String(raw)) : ''
  return name || '未知项目'
}

// ---------- Codex adapter ----------
function readCodexSessions(root, since, until, skipped) {
  const files = [
    ...walkFiles(join(root, 'sessions'), 4, /^rollout-.*\.jsonl$/),
    ...walkFiles(join(root, 'archived_sessions'), 4, /^rollout-.*\.jsonl$/),
  ]
  const byId = new Map()
  for (const file of files) {
    let raw
    try { raw = readHistory(file) } catch { skipped.codex_unreadable = (skipped.codex_unreadable || 0) + 1; continue }
    const lines = raw.split('\n').filter(Boolean)
    if (!lines.length) continue
    let meta = null
    try {
      const first = JSON.parse(lines[0])
      if (first?.type === 'session_meta') meta = first.payload || {}
    } catch { continue }
    if (!meta?.id) { skipped.codex_no_header = (skipped.codex_no_header || 0) + 1; continue }
    if (String(meta.cwd || '').includes(`${sep}.melete${sep}`)) continue

    const s = {
      source: 'codex',
      id: String(meta.id),
      project: normalizeProject(meta.cwd, 'codex'),
      created: Date.parse(meta.timestamp) || 0,
      ended: 0,
      user: [],
      userTimestamps: [],
      ai: [],
      tools: Object.create(null),
      toolErrors: 0,
      toolErrorsBy: Object.create(null),
      callNames: new Map(),
      failures: [],
      turns: 0,
      aborts: 0,
      deliverables: 0,
      changes: 0,
      subagents: 0,
      models: new Set(),
      modelTimeline: [],
    }

    const contexts = new Map()
    const turnKey = d => d.turn_id ? 'turn:' + d.turn_id : d.request_id ? 'request:' + d.request_id : ''
    for (let i = 1; i < lines.length; i++) {
      let row
      try { row = JSON.parse(lines[i]) } catch { continue }
      const ts = row.timestamp ? Date.parse(row.timestamp) : 0
      const d = row.payload || {}
      if (Number.isFinite(ts) && ts > 0) {
        if (!s.created || ts < s.created) s.created = ts
        if (ts > s.ended) s.ended = ts
      }
      if (!Number.isFinite(ts) || ts < since || ts > until || (!ts && since > 0)) continue
      const seq = i + 1
      if (row.type === 'turn_context') {
        const model = identityLabel(d.model)
        const agent = identityLabel(d.agent_name)
        const key = turnKey(d)
        if (model) {
          s.models.add(model)
          if (s.modelTimeline.at(-1)?.model !== model) s.modelTimeline.push({ model, seq })
        }
        if (key && (model || agent)) {
          const prior = contexts.get(key)
          if (!contexts.has(key)) contexts.set(key, { model, agent })
          else if (prior?.model !== model || prior?.agent !== agent) contexts.set(key, null)
        }
      }
      if (row.type === 'response_item') {
        if (d.type === 'message' && (d.role === 'user' || d.role === 'assistant')) {
          const txt = textFromContent(d.content).trim()
          if (!txt) continue
          if (d.role === 'user' && /^(<environment_context>|<user_instructions>|# AGENTS\.md|\[MELETE_REVIEW_TASK\])/.test(txt)) continue
          const clean = redact(txt)
          if (!clean) continue
          if (d.role === 'user') {
            s.user.push({ seq, text: clean, time: ts || s.created })
            if (ts > 0) s.userTimestamps.push(ts)
            s.turns++
          } else {
            const context = contexts.get(turnKey(d))
            const model = identityLabel(d.model) || context?.model
            const agent = identityLabel(d.agent_name) || context?.agent
            if (model) s.models.add(model)
            s.ai.push({ seq, text: clean, time: ts || s.created, model, agent })
          }
        } else if (d.type === 'function_call' || d.type === 'custom_tool_call') {
          const name = d.name || 'unknown_tool'
          s.tools[name] = (s.tools[name] || 0) + 1
          if (d.call_id) s.callNames.set(String(d.call_id), name)
        } else if (d.type === 'function_call_output' || d.type === 'custom_tool_call_output') {
          const out = textFromContent(d.output)
          if (/(?:error|failed|exit code [1-9]\d*|traceback|exception)/i.test(out)) {
            s.toolErrors++
            const toolName = s.callNames.get(String(d.call_id)) || '?'
            s.toolErrorsBy[toolName] = (s.toolErrorsBy[toolName] || 0) + 1
            s.failures.push({ seq, text: `报错 · ${toolName}`, time: ts || s.created })
          }
        }
      } else if (row.type === 'event_msg') {
        if (d.type === 'user_message' && typeof d.message === 'string') {
          const txt = d.message.trim()
          if (txt && !/^(<environment_context>|<user_instructions>|# AGENTS\.md|\[MELETE_REVIEW_TASK\])/.test(txt)) {
            const clean = redact(txt)
            if (clean && (s.user.at(-1)?.text !== clean || s.user.at(-1)?.time !== ts)) {
              s.user.push({ seq, text: clean, time: ts || s.created })
              if (ts > 0) s.userTimestamps.push(ts)
              s.turns++
            }
          }
        } else if (d.type === 'turn_aborted') {
          s.aborts++
          s.failures.push({ seq, text: '任务中止', time: ts || s.created })
        }
      }
    }

    if (!s.created || s.created < since || s.created > until) {
      if (!s.user.length && !s.ai.length) continue
    }
    const prev = byId.get(s.id)
    if (!prev || s.user.length + s.ai.length > prev.user.length + prev.ai.length) byId.set(s.id, s)
  }
  return [...byId.values()]
}

// ---------- Claude Code adapter ----------
function readClaudeSessions(root, since, until, skipped) {
  const files = walkFiles(root, 3, /\.jsonl$/)
  const byId = new Map()
  for (const file of files) {
    let raw
    try { raw = readHistory(file) } catch { skipped.claude_unreadable = (skipped.claude_unreadable || 0) + 1; continue }
    const lines = raw.split('\n').filter(Boolean)
    if (!lines.length) continue

    const s = {
      source: 'claude',
      id: basename(file, '.jsonl'),
      project: normalizeProject(basename(dirname(file)), 'claude'),
      created: 0,
      ended: 0,
      user: [],
      userTimestamps: [],
      ai: [],
      tools: Object.create(null),
      toolErrors: 0,
      toolErrorsBy: Object.create(null),
      callNames: new Map(),
      failures: [],
      turns: 0,
      aborts: 0,
      deliverables: 0,
      changes: 0,
      subagents: 0,
      models: new Set(),
    }

    for (let i = 0; i < lines.length; i++) {
      let row
      try { row = JSON.parse(lines[i]) } catch { continue }
      if (row.sessionId) s.id = String(row.sessionId)
      if (row.cwd) s.project = normalizeProject(row.cwd, 'claude')
      if (String(row.cwd || '').includes(`${sep}.melete${sep}`)) continue
      const ts = row.timestamp ? Date.parse(row.timestamp) : 0
      if (Number.isFinite(ts) && ts > 0) {
        if (!s.created || ts < s.created) s.created = ts
        if (ts > s.ended) s.ended = ts
      }
      if (!Number.isFinite(ts) || ts < since || ts > until || (!ts && since > 0)) continue
      const seq = i + 1
      const msg = row.message || {}

      if (row.type === 'user' && !row.isMeta) {
        const content = msg.content ?? row.content
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block?.type === 'tool_result' && block.is_error) {
              s.toolErrors++
              const toolName = s.callNames.get(String(block.tool_use_id)) || '?'
              s.toolErrorsBy[toolName] = (s.toolErrorsBy[toolName] || 0) + 1
              s.failures.push({ seq, text: `报错 · ${toolName}`, time: ts || s.created })
            }
          }
          const pureText = content
            .filter(block => typeof block === 'string' || block?.type === 'text')
            .map(block => (typeof block === 'string' ? block : block.text || ''))
            .join('\n')
            .trim()
          const clean = redact(pureText)
          if (clean) {
            s.user.push({ seq, text: clean, time: ts || s.created })
            if (ts > 0) s.userTimestamps.push(ts)
            s.turns++
          }
        } else {
          const clean = redact(textFromContent(content))
          if (clean) {
            s.user.push({ seq, text: clean, time: ts || s.created })
            if (ts > 0) s.userTimestamps.push(ts)
            s.turns++
          }
        }
      } else if (row.type === 'assistant') {
        const model = identityLabel(msg.model)
        if (model) s.models.add(model)
        const content = msg.content ?? row.content
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block?.type === 'tool_use' && block.name) {
              s.tools[block.name] = (s.tools[block.name] || 0) + 1
              if (block.id) s.callNames.set(String(block.id), block.name)
            }
          }
        }
        const clean = redact(textFromContent(content))
        if (clean) s.ai.push({ seq, text: clean, time: ts || s.created, model, agent: identityLabel(msg.agentName) })
      }
    }

    if (!s.user.length && !s.ai.length && !Object.keys(s.tools).length) continue
    const prev = byId.get(s.id)
    if (!prev || s.user.length + s.ai.length > prev.user.length + prev.ai.length) byId.set(s.id, s)
  }
  return [...byId.values()]
}

// ---------- Antigravity adapter ----------
function extractAgyUserRequest(content) {
  if (typeof content !== 'string') return ''
  const m = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(content)
  if (m && m[1]) return m[1].trim()
  return content
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .trim()
}

function readAgySessions(root, since, until, skipped) {
  if (!safeEntry(root, 'dir')) return []
  const files = walkFiles(root, 3, /^transcript(?:_full)?\.jsonl$/)
  const bySession = new Map()
  for (const file of files) {
    const rel = file.slice(root.length).split(sep).filter(Boolean)
    if (!(rel.length === 2 || rel.length === 4 && rel[1] === '.system_generated' && rel[2] === 'logs')) continue
    const rank = rel.length === 4 ? 0 : rel[1] === 'transcript_full.jsonl' ? 1 : 2
    if (!bySession.has(rel[0]) || rank < bySession.get(rel[0]).rank) bySession.set(rel[0], { file, rank })
  }
  const out = []
  for (const [sessId, { file }] of bySession) {
    if (!file) continue
    let raw
    try { raw = readHistory(file) } catch { skipped.agy_unreadable = (skipped.agy_unreadable || 0) + 1; continue }
    const lines = raw.split('\n').filter(Boolean)
    if (!lines.length) continue
    const s = {
      source: 'antigravity',
      id: sessId,
      project: 'Antigravity',
      created: 0,
      ended: 0,
      user: [],
      userTimestamps: [],
      ai: [],
      tools: Object.create(null),
      toolErrors: 0,
      toolErrorsBy: Object.create(null),
      failures: [],
      turns: 0,
      aborts: 0,
      deliverables: 0,
      changes: 0,
      subagents: 0,
      models: new Set(),
    }
    let skipSession = false
    for (let i = 0; i < lines.length; i++) {
      let entry
      try { entry = JSON.parse(lines[i]) } catch { continue }
      const source = entry.source || ''
      const type = entry.type || ''
      if ((source === 'USER_EXPLICIT' || type === 'USER_INPUT') &&
          /^MELETE_REVIEW_REQUEST [a-f0-9]{32}\b/m.test(extractAgyUserRequest(entry.content))) {
        skipSession = true
        break
      }
      const ts = entry.created_at ? Date.parse(entry.created_at) : 0
      if (!Number.isFinite(ts) || ts < since || ts > until || (!ts && since > 0)) continue
      if (Number.isFinite(ts) && ts > 0) {
        if (!s.created || ts < s.created) s.created = ts
        if (ts > s.ended) s.ended = ts
      }
      const seq = Number(entry.step_index ?? i)
      if (source === 'USER_EXPLICIT' || (!source && type === 'USER_INPUT')) {
        const clean = redact(extractAgyUserRequest(entry.content || ''))
        if (clean) {
          s.user.push({ seq, text: clean, time: ts || s.created })
          if (ts > 0) s.userTimestamps.push(ts)
          s.turns++
        }
      } else if (source === 'MODEL' || type === 'PLANNER_RESPONSE') {
        const model = type === 'PLANNER_RESPONSE' ? identityLabel(entry.model) : ''
        if (model) s.models.add(model)
        if (typeof entry.content === 'string') {
          const clean = redact(entry.content)
          if (clean) s.ai.push({ seq, text: clean, time: ts || s.created, model, agent: identityLabel(entry.agent_name ?? entry.agentName) })
        }
        if (Array.isArray(entry.tool_calls)) {
          for (const tc of entry.tool_calls) {
            const name = tc?.name || 'unknown_tool'
            s.tools[name] = (s.tools[name] || 0) + 1
          }
        }
      }
      if (['ERROR', 'FAILED', 'ABORTED', 'CANCELLED'].includes(String(entry.status || '').toUpperCase()) ||
          (type === 'TOOL_RESULT' && entry.error)) {
        s.toolErrors++
        const toolName = entry.tool_name || entry.name || '?'
        s.toolErrorsBy[toolName] = (s.toolErrorsBy[toolName] || 0) + 1
        s.failures.push({ seq, text: `报错 · ${toolName}`, time: ts || s.created })
      }
    }
    if (!skipSession && (s.user.length || s.ai.length)) out.push(s)
  }
  return out
}

// ---------- WorkBuddy adapter (best-effort) ----------
function readWorkBuddySessions(root, since, until, skipped) {
  const files = walkFiles(root, 3, /\.jsonl$/)
  const out = []
  for (const file of files) {
    let raw
    try { raw = readHistory(file) } catch { skipped.workbuddy_unreadable = (skipped.workbuddy_unreadable || 0) + 1; continue }
    const lines = raw.split('\n').filter(Boolean)
    const s = {
      source: 'workbuddy',
      id: basename(file, '.jsonl'),
      project: 'WorkBuddy',
      created: 0,
      ended: 0,
      user: [],
      userTimestamps: [],
      ai: [],
      tools: Object.create(null),
      toolErrors: 0,
      toolErrorsBy: Object.create(null),
      failures: [],
      turns: 0,
      aborts: 0,
      deliverables: 0,
      changes: 0,
      subagents: 0,
      models: new Set(),
    }
    let recognized = 0
    for (let i = 0; i < lines.length; i++) {
      let row
      try { row = JSON.parse(lines[i]) } catch { continue }
      const value = row.createdAt || row.time || row.timestamp
      const ts = typeof value === 'number' ? value : Date.parse(value || '')
      if (Number.isFinite(ts) && ts > 0) {
        if (!s.created || ts < s.created) s.created = ts
        if (ts > s.ended) s.ended = ts
      }
      if (!Number.isFinite(ts) || ts < since || ts > until || (!ts && since > 0)) continue
      const role = row.role || row.message?.role || (row.type === 'user/message' ? 'user' : row.type === 'assistant/message' ? 'assistant' : '')
      const text = textFromContent(row.content ?? row.message?.content ?? row.data?.content ?? row.text)
      if (role && text) {
        recognized++
        const clean = redact(text)
        const seq = Number(row.seq ?? i + 1)
        if (role === 'user' && clean) {
          s.user.push({ seq, text: clean, time: ts || s.created })
          if (ts > 0) s.userTimestamps.push(ts)
          s.turns++
        } else if (role === 'assistant' && clean) {
          const model = identityLabel(row.message?.model ?? row.model)
          if (model) s.models.add(model)
          s.ai.push({ seq, text: clean, time: ts || s.created, model, agent: identityLabel(row.message?.agentName ?? row.agentName) })
        }
      }
    }
    if (!recognized && lines.length) {
      skipped.workbuddy_unknown_format = (skipped.workbuddy_unknown_format || 0) + 1
      continue
    }
    if (s.user.length || s.ai.length) out.push(s)
  }
  return out
}

function readAllForSource(source, since, until, skipped) {
  const root = sourceRoot(source)
  if (!root || !safeEntry(root, 'dir')) return { all: [], inRange: [] }
  if (source === 'dsh') {
    const { all, inRange } = readDshRange(since, until, skipped)
    for (const session of [...all, ...inRange]) session.source = 'dsh'
    return { all, inRange }
  }
  if (source === 'codex') {
    const list = readCodexSessions(root, since, until, skipped)
    return { all: list, inRange: list }
  }
  if (source === 'claude') {
    const list = readClaudeSessions(root, since, until, skipped)
    return { all: list, inRange: list }
  }
  if (source === 'antigravity') {
    const list = readAgySessions(root, since, until, skipped)
    return { all: list, inRange: list }
  }
  if (source === 'workbuddy') {
    const list = readWorkBuddySessions(root, since, until, skipped)
    return { all: list, inRange: list }
  }
  return { all: [], inRange: [] }
}

function renderToolboxSection(tb) {
  if (!tb) return ''
  const out = ['## 工具与行为分类（由本机日志算出）']
  for (const cap of CAPABILITY_ORDER) {
    const c = tb.caps[cap]
    if (!c) continue
    const tools = Object.entries(c.tools).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}×${v}`).join('、')
    out.push(`- ${CAPABILITY_LABELS[cap]}：${c.calls} 次，出现在 ${c.sessions} 段会话${c.errors ? `，报错 ${c.errors} 次` : ''}（${tools}）`)
  }
  if (tb.unknown?.length) {
    out.push(`- 未归类：${tb.unknown.map(u => `${u.name}×${u.calls}`).join('、')}`)
  }
  out.push('')
  return out.join('\n')
}

function replyIdentity(item) {
  const labels = [identityLabel(item.agent), identityLabel(item.model)].filter(Boolean)
  return labels.length ? ` [${labels.join(' · ')}]` : ''
}

function digestCitation(session, item, project) {
  return `${dayOf(item.time || session.created)} · ${SOURCE_LABELS[session.source]}（${session.source} / 本机） · ${project} · ${shortIdOf(session.id)} #${item.seq}`
}

function renderDigestSessions(real, sources, label, skipped, { userClip, aiClip, perSession, note, auto, toolboxText, statsSummary, hideProjects, projects }) {
  const fmtProj = p => (hideProjects ? replaceProjectsSmoothly(p, [p], 'zh') : redact(p))
  const out = [
    `# Melete 多宿主协作摘要 · ${label}`,
    '',
    `> 纳入来源：${sources.map(s => SOURCE_LABELS[s]).join('、') || '无'}`,
    `> 共 ${real.length} 段有用户亲手输入的会话；另有 ${auto} 段无用户输入（自动或子 Agent），只计数。`,
    statsSummary ? `> ${statsSummary}` : '',
    note ? `> ${note}` : '',
    '> 包含用户亲手写的话和 AI 可见回复。邮箱、电话、密钥、路径已在本地替换。出处沿用各行末尾坐标。',
    Object.keys(skipped).length ? `> 跳过的日志：${JSON.stringify(skipped)}` : '',
    '',
  ].filter(v => v !== undefined)

  if (toolboxText) out.push(toolboxText)

  for (const s of real.slice().sort((a, b) => a.created - b.created)) {
    const tools = Object.entries(s.tools || {}).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}×${v}`).join('、') || '无'
    const proj = fmtProj(s.project || '未知项目')
    const sid = shortIdOf(s.id)
    out.push(
      `## ${fmtTime(s.created)} · ${SOURCE_LABELS[s.source] || s.source} · ${proj} · ${sid}`,
      `- 模型（会话记录）：${[...(s.models || [])].join('、') || '未记录'}；轮次 ${s.turns || s.user.length}，中止 ${s.aborts || 0} 次；工具：${tools}；报错 ${s.toolErrors || 0}`,
    )
    if (s.modelTimeline?.length > 1) {
      out.push(`- 模型切换记录（会话级）：${s.modelTimeline.map(e => `#${e.seq} ${e.model}`).join(' → ')}`)
    }
    const items = [
      ...s.user.map(u => ({ ...u, who: '用户' })),
      ...s.ai.map(a => ({ ...a, who: 'AI' })),
    ].sort((a, b) => a.seq - b.seq)
    const keep = items.length > perSession
      ? [...items.slice(0, Math.ceil(perSession / 2)), null, ...items.slice(items.length - Math.floor(perSession / 2))]
      : items
    for (const it of keep) {
      if (!it) { out.push(`- ……（中间略去 ${items.length - perSession} 条）`); continue }
      const rawTxt = clip(it.text.replace(/\s+/g, ' '), it.who === '用户' ? userClip : aiClip)
      const txt = hideProjects ? replaceProjectsSmoothly(rawTxt, projects, 'zh') : rawTxt
      out.push(`- ${it.who}（#${it.seq}）${it.who === 'AI' ? replyIdentity(it) : ''}：${txt} · ${digestCitation(s, it, proj)}`)
    }
    out.push('')
  }
  return out.join('\n')
}

function buildDomainSlices(base, signalsText, maximum) {
  const lines = base.split('\n')
  const user = lines.filter(line => /^- 用户（#\d+）/.test(line) && /[\w-]+ #\d+$/.test(line))
  const scene = lines.filter(line => /^#{1,3} |^- 模型/.test(line))
  const paired = [...lines, ...signalsText.split('\n')].filter(line => /^- (?:用户|AI|工具事件)/.test(line) && /[\w-]+ #\d+$/.test(line))
  const societal = /(?:客户|同事|需求方|外部|反馈|交付|发布|读者|观众|用户反馈|批评|\b(?:client|team|feedback|publish|customer|audience|stakeholder)\b)/i
  const external = paired.filter(line => societal.test(line))
  const compact = (groups, cap = maximum) => {
    const result = []
    let available = cap
    for (const block of new Set(groups)) {
      const length = block.length + Number(result.length > 0)
      if (!block || length > available) continue
      result.push(block)
      available -= length
    }
    return result.join('\n')
  }
  return {
    H: compact([base, signalsText]),
    A: compact([signalsText, ...paired.filter(line => /AI|纠|停|核|错|stop|error/i.test(line)), ...scene, ...user]),
    S: compact([...external, ...paired, ...scene]),
    I: compact(user),
  }
}

export function buildMultiHostDigest({
  sources = ['auto'],
  since = 0,
  until = Date.now(),
  label = '选定范围',
  maxChars = 90_000,
  hideProjects = false,
  onProgress = () => {},
} = {}) {
  if (!sources.length || sources.some(s => ![...SUPPORTED_SOURCES, 'auto', 'all'].includes(s))) throw new Error('请选用支持的历史来源')
  if (sources.length > 1 && sources.some(s => s === 'auto' || s === 'all')) throw new Error('auto 或 all 须单独使用')
  if (!(Number.isFinite(since) && Number.isFinite(until) && since <= until)) throw new Error('无效日期范围')
  if (!Number.isInteger(maxChars) || maxChars < 1000) throw new Error('--max-chars 至少为 1000')
  let chosen = [...new Set(sources)]
  if (sources[0] === 'all') {
    chosen = SUPPORTED_SOURCES
  } else if (sources[0] === 'auto') {
    const host = inferCurrentHost()
    if (!host) throw new Error('请先用 --detect 查看来源，再用 --source 选择')
    chosen = [host]
  }
  onProgress({ phase: 'scanning', label, sources: chosen })

  const skipped = {}
  const allInRange = []
  const allRoster = []
  const bySource = {}

  for (const [sourceIndex, src] of chosen.entries()) {
    if (!safeEntry(sourceRoot(src), 'dir')) {
      bySource[src] = { status: 'unavailable' }
      onProgress({ phase: 'reading', label, source: src, done: sourceIndex + 1, total: chosen.length, unavailable: true })
      continue
    }
    onProgress({ phase: 'reading', label, source: src, done: sourceIndex, total: chosen.length })
    const { all, inRange } = readAllForSource(src, since, until, skipped)
    allRoster.push(...all)
    allInRange.push(...inRange)
    const srcCalc = computeRhythmAndStats(inRange, { since, until, provider: src, allSessions: all })
    bySource[src] = {
      status: inRange.length ? 'read' : 'no_records_in_range',
      sessions: inRange.length,
      withUserInput: srcCalc.shareStats.withUserInput,
      userMessages: srcCalc.shareStats.userMessages,
      toolCalls: srcCalc.shareStats.toolCalls,
      activeDays: srcCalc.shareStats.activeDays,
    }
    onProgress({ phase: 'reading', label, source: src, done: sourceIndex + 1, total: chosen.length, sessions: inRange.length })
  }
  onProgress({ phase: 'digesting', label })

  const calc = computeRhythmAndStats(allInRange, {
    since,
    until,
    provider: chosen.length === 1 ? chosen[0] : 'multi',
    allSessions: allRoster,
  })
  const availableSources = chosen.filter(src => bySource[src].status === 'read')
  const coverageNote = chosen.filter(src => bySource[src].status !== 'read').map(src =>
    `${SOURCE_LABELS[src]}：${bySource[src].status === 'unavailable' ? '本机目录不存在或不可访问' : '范围内没有可读记录'}`).join('；')
  const projects = calc.shareStats.projects
  const real = allInRange.filter(s => s.user.length > 0).sort((a, b) => a.created - b.created)
  const auto = allInRange.length - real.length
  const toolboxText = renderToolboxSection(calc.toolbox).split('\n').map(l => l.slice(0, 220)).join('\n')

  const describeSignal = (session, item, who, value) => {
    const proj = hideProjects ? replaceProjectsSmoothly(session.project || '', [session.project], 'zh') : redact(session.project || '未知项目')
    const val = hideProjects ? replaceProjectsSmoothly(value, projects, 'zh') : value
    return `- ${who}${who.startsWith('AI') ? replyIdentity(item) : ''}：${val} · ${digestCitation(session, item, proj)}`
  }

  const signals = summarizeAiSignals(real, Math.floor(maxChars * 0.28), describeSignal, redact)
  const baseBudget = maxChars - (signals.text ? signals.text.length + 2 : 0)

  const statsSummary = `活跃 ${calc.shareStats.activeDays} 天（最长连续 ${calc.shareStats.longestStreak} 天），工具调用 ${calc.shareStats.toolCalls} 次${calc.rhythmDetail.peak_window ? `，高峰时段 ${calc.rhythmDetail.peak_window}` : ''}。`

  const tiers = [[400, 300, 40], [250, 150, 30], [160, 100, 20], [100, 60, 12], [80, 40, 8]]
  let text = ''
  let used = real
  for (const [u, a, n] of tiers) {
    text = renderDigestSessions(real, availableSources, label, skipped, { userClip: u, aiClip: a, perSession: n, note: coverageNote, auto, toolboxText, statsSummary, hideProjects, projects })
    if (text.length <= baseBudget) break
  }
  if (text.length > baseBudget && real.length > 0) {
    const [u, a, n] = tiers[tiers.length - 1]
    for (let k = 2; k <= real.length; k++) {
      used = real.filter((_, idx) => idx % k === 0)
      const note = [coverageNote, `会话太多，沿时间均匀抽取了 ${used.length} 段（共 ${real.length} 段）。`].filter(Boolean).join('。')
      text = renderDigestSessions(used, availableSources, label, skipped, { userClip: u, aiClip: a, perSession: n, note, auto, toolboxText, statsSummary, hideProjects, projects })
      if (text.length <= baseBudget) break
    }
  }
  if (text.length > baseBudget) {
    text = text.slice(0, baseBudget + 1)
    text = text.slice(0, Math.max(0, text.lastIndexOf('\n')))
  }

  const domains = buildDomainSlices(text, signals.text, maxChars)
  if (signals.text) text += '\n\n' + signals.text
  const sampledSessions = new Set([...used, ...signals.sessions]).size

  return {
    text,
    domains,
    sources: chosen,
    bySource,
    skipped,
    stats: {
      range: label,
      sources: chosen,
      bySource,
      sessions: allInRange.length,
      withUserInput: real.length,
      sampledSessions,
      used: sampledSessions,
      userMessages: calc.shareStats.userMessages,
      aiSignalChars: signals.text.length,
      earliest: calc.earliest,
      latest: calc.latest,
      rhythm: calc.rhythm,
      rhythmDetail: calc.rhythmDetail,
      shareStats: hideProjects ? { ...calc.shareStats, projects: projects.length ? ['某项目'] : [] } : calc.shareStats,
      toolbox: calc.toolbox,
    },
  }
}

export function defaultAnnualYear(now = new Date()) {
  return now.getMonth() < 2 ? now.getFullYear() - 1 : now.getFullYear()
}

export function resolveDefaultRange(now = new Date()) {
  const ref = now instanceof Date ? now : new Date(now)
  const nowMs = ref.getTime()
  const curYear = ref.getFullYear()
  if (ref.getMonth() < 2) {
    const prevYear = curYear - 1
    const since = new Date(`${prevYear}-01-01T00:00:00`).getTime()
    const until = new Date(`${prevYear}-12-31T23:59:59.999`).getTime()
    const recentSince = new Date(`${curYear}-01-01T00:00:00`).getTime()
    return {
      kind: 'year',
      year: prevYear,
      since,
      until,
      label: `${prevYear} 年度`,
      isDefault: true,
      recentRange: {
        kind: 'recent_ytd',
        year: curYear,
        since: recentSince,
        until: nowMs,
        label: `${curYear} 年以来近况（截至 ${dayOf(nowMs)}）`,
      },
    }
  }
  const since = new Date(`${curYear}-01-01T00:00:00`).getTime()
  return {
    kind: 'year',
    year: curYear,
    since,
    until: nowMs,
    label: `${curYear} 年度（截至 ${dayOf(nowMs)}）`,
    isDefault: true,
    recentRange: null,
  }
}

export function parseCliRange(args) {
  const opt = name => {
    const idx = args.indexOf(name)
    return idx >= 0 ? args[idx + 1] : undefined
  }
  const nowOpt = opt('--now')
  const now = nowOpt ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(nowOpt) ? `${nowOpt}T12:00:00` : nowOpt) : new Date()
  if (Number.isNaN(now.getTime())) throw new Error(`无效日期：${nowOpt}`)
  const nowMs = now.getTime()
  if (args.includes('--all')) return { kind: 'all', since: 0, until: nowMs, label: '全部记录', isDefault: false, recentRange: null }
  const yearOpt = opt('--year')
  if (yearOpt !== undefined) {
    const y = Number(yearOpt)
    if (!Number.isInteger(y) || y < 2000 || y > now.getFullYear()) {
      throw new Error(`无效年份：${yearOpt}`)
    }
    const since = new Date(`${y}-01-01T00:00:00`).getTime()
    const until = Math.min(new Date(`${y}-12-31T23:59:59.999`).getTime(), nowMs)
    return { kind: 'year', year: y, since, until, label: y === now.getFullYear() ? `${y} 年度（截至 ${dayOf(nowMs)}）` : `${y} 年度`, isDefault: false, recentRange: null }
  }
  const sinceOpt = opt('--since')
  const untilOpt = opt('--until')
  if (sinceOpt || untilOpt) {
    const since = sinceOpt ? new Date(`${sinceOpt}T00:00:00`).getTime() : 0
    const until = untilOpt ? Math.min(new Date(`${untilOpt}T23:59:59.999`).getTime(), nowMs) : nowMs
    return { kind: 'custom', since, until, label: `${sinceOpt || '最早'} 至 ${untilOpt || dayOf(nowMs)}`, isDefault: false, recentRange: null }
  }
  const daysOpt = opt('--days')
  if (daysOpt !== undefined) {
    const days = Number(daysOpt)
    if (!Number.isFinite(days) || days <= 0) throw new Error('--days 必须是正数')
    return { kind: 'days', days, since: nowMs - days * 86400_000, until: nowMs, label: days === 365 ? '近 1 年' : `最近 ${days} 天`, isDefault: false, recentRange: null }
  }
  return resolveDefaultRange(now)
}

function main() {
  const args = process.argv.slice(2)
  if (args.includes('--detect')) {
    console.log(JSON.stringify({
      currentHost: inferCurrentHost() || null,
      sources: detectSources(),
    }, null, 2))
    return
  }

  const opt = name => {
    const idx = args.indexOf(name)
    return idx >= 0 ? args[idx + 1] : undefined
  }
  const sourceArg = (opt('--source') || 'auto').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
  const domain = opt('--domain')?.toUpperCase()
  if (domain && !['H', 'A', 'S', 'I'].includes(domain)) {
    console.error('--domain 只能是 H、A、S 或 I')
    process.exit(2)
  }

  const rangeInfo = parseCliRange(args)
  const { since, until, label, recentRange } = rangeInfo
  const maxChars = Number(opt('--max-chars') ?? 90_000)
  const hideProjects = args.includes('--hide-projects')
  const statsOnly = args.includes('--stats')
  const outPath = opt('--out')
  const progress = args.includes('--progress') ? event => {
    if (event.phase === 'scanning') console.error(`[Melete] ${event.label} · 清点来源：${event.sources.map(src => SOURCE_LABELS[src] || src).join('、')}`)
    else if (event.phase === 'reading') {
      const status = event.unavailable ? '不可用' : Number.isInteger(event.sessions) ? `范围内 ${event.sessions} 段` : '读取中'
      console.error(`[Melete] ${event.label} · 读取 ${SOURCE_LABELS[event.source] || event.source} · ${event.done} / ${event.total} · ${status}`)
    } else if (event.phase === 'digesting') console.error(`[Melete] ${event.label} · 正在整理本机摘要…`)
  } : undefined

  const res = buildMultiHostDigest({ sources: sourceArg, since, until, label, maxChars, hideProjects, onProgress: progress })
  const recentRes = recentRange && !domain && !args.includes('--no-recent')
    ? buildMultiHostDigest({
        sources: sourceArg,
        since: recentRange.since,
        until: recentRange.until,
        label: recentRange.label,
        maxChars: Math.max(1_000, Math.min(18_000, Math.round(maxChars * 0.25))),
        hideProjects,
        onProgress: progress,
      })
    : null

  if (statsOnly) {
    console.log(JSON.stringify({
      ...res.stats,
      rangeKind: rangeInfo.kind,
      year: rangeInfo.year ?? null,
      digestChars: (domain ? (res.domains[domain] ?? '') : res.text).length,
      domainChars: Object.fromEntries(Object.entries(res.domains).map(([k, v]) => [k, v.length])),
      skipped: res.skipped,
      recent: recentRes ? {
        isolated: true,
        year: recentRange.year,
        range: recentRange.label,
        stats: recentRes.stats,
        digestChars: recentRes.text.length,
      } : null,
    }, null, 2))
    return
  }

  let output = domain ? (res.domains[domain] ?? '') : res.text
  if (!domain && recentRes) {
    output += `\n\n---\n## ${recentRange.label}（独立近况，不计入主年度统计与判断）\n\n${recentRes.text}`
  }
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, output, { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, mode: 0o600 })
  }
  console.log(output)
}

const isMain = () => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}
if (isMain()) {
  try { main() } catch (error) {
    console.error(error.message)
    process.exitCode = 2
  }
}
