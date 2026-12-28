// Antigravity (agy) 专属会话日志读取与出处回溯内核
// 读取本机 Antigravity 会话日志，整理成供复盘/回顾用的摘要。纯本地运行，不联网。
// 数据源来自 ~/.gemini/antigravity/brain/*/transcript.jsonl
// 只取用户亲手写的话（source = USER_EXPLICIT），过滤系统追加的 ADDITIONAL_METADATA；
// 邮箱、电话、密钥一类的敏感字符串在本地替换脱敏。

import { createHash, randomUUID } from 'node:crypto'
import { constants, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, sep } from 'node:path'

const CACHE_VERSION = 2

export function sessionCacheDir() {
  if (process.env.MELETE_CACHE_DIR === 'off') return ''
  const base = process.env.MELETE_CACHE_DIR || join(process.env.MELETE_DATA_DIR || join(homedir(), '.melete', 'antigravity'), 'cache')
  return join(base, 'agy-sessions')
}

export function clearSessionCache() {
  const dir = sessionCacheDir()
  if (!dir) return
  rmSync(dir, { recursive: true, force: true })
}

function serializeSession({ id, file, ...s }) {
  return {
    ...s,
    user: (s.user || []).map(u => ({ ...u, text: redact(u.text || '') })),
    ai: (s.ai || []).map(a => ({ ...a, text: redact(a.text || '') })),
    models: [...s.models],
    callNames: [...s.callNames.entries()],
    tools: { ...s.tools },
    toolErrorsBy: { ...s.toolErrorsBy },
  }
}

function deserializeSession(raw) {
  return {
    ...raw,
    models: new Set(raw.models || []),
    callNames: new Map(raw.callNames || []),
    tools: Object.assign(Object.create(null), raw.tools || {}),
    toolErrorsBy: Object.assign(Object.create(null), raw.toolErrorsBy || {}),
  }
}

function cachePathFor(realFile, range) {
  const dir = sessionCacheDir()
  if (!dir) return ''
  const key = createHash('sha256').update(realFile).digest('hex')
  return join(dir, `${key}${range ? '-range' : ''}.json`)
}

function readCachedSession(realFile, info, range) {
  const path = cachePathFor(realFile, range)
  if (!path) return null
  try {
    if ((lstatSync(path).mode & 0o077) !== 0) return null
    const entry = JSON.parse(readFileSync(path, { encoding: 'utf8', flag: constants.O_RDONLY | constants.O_NOFOLLOW }))
    if (entry?.v === CACHE_VERSION && entry.mtimeMs === info.mtimeMs && entry.size === info.size && entry.session) {
      if (range && (range.since !== entry.bounds?.since || range.until < entry.bounds.lastIncluded ||
          (entry.bounds.nextExcluded !== null && range.until >= entry.bounds.nextExcluded))) return null
      return deserializeSession(entry.session)
    }
  } catch {}
  return null
}

function writeCachedSession(realFile, info, session, bounds) {
  const path = cachePathFor(realFile, bounds)
  if (!path) return
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(temporary, JSON.stringify({
      v: CACHE_VERSION,
      mtimeMs: info.mtimeMs,
      size: info.size,
      ...(bounds ? { bounds } : {}),
      session: serializeSession(session),
    }), { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    renameSync(temporary, path)
  } catch {
    try { rmSync(temporary, { force: true }) } catch {}
  }
}

export function sessionsRoot() {
  return process.env.ANTIGRAVITY_HOME
    ? join(process.env.ANTIGRAVITY_HOME, 'brain')
    : join(homedir(), '.gemini', 'antigravity', 'brain')
}

export function redact(s) {
  if (typeof s !== 'string') return ''
  return s
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[密钥]')
    .replace(/\b(?:https?|file):\/\/[^\s<>"']+/gi, '[链接]')
    .replace(/(?:~\/|\/(?:Users|home|private|Volumes|tmp)\/|[A-Z]:\\)[^\s<>"']+/gi, '[路径]')
    .replace(/\{\{API_KEY_[^}]+\}\}/g, '[密钥]')
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._+/=-]+/gi, '[凭据]')
    .replace(/\b(?:api[_-]?key|access[_-]?token|password|secret)\s*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '[凭据]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[邮箱]')
    .replace(/\b(sk|pk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{10,}/g, '[密钥]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[长串]')
    .replace(/(?<!\d)(\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g, '[电话]')
    .replace(/\s+/g, ' ')
    .trim()
}

const CAPABILITIES = {
  look: [
    'read', 'read_file', 'Read', 'view_file', 'view_file_outline', 'view_code_item',
    'grep', 'grep_search', 'Grep', 'glob', 'find_by_name', 'Glob', 'list_dir', 'LS',
    'read_image', 'read_browser', 'job_output', 'job_list', 'list_agents', 'list_bots',
    'list_models', 'team_task_list', 'team_task_get', 'list_resources', 'read_resource', 'search_files',
  ],
  change: [
    'write', 'write_file', 'write_to_file', 'Write', 'edit', 'edit_file',
    'replace_file_content', 'multi_replace_file_content', 'Edit', 'MultiEdit',
    'apply_patch', 'NotebookEdit',
  ],
  run: [
    'bash', 'Bash', 'run_command', 'shell', 'exec_command', 'write_stdin',
    'shell_command', 'command_status', 'send_command_input', 'job_kill',
    'manage_task', 'load_workspace_dependencies',
  ],
  verify: [
    'web_search', 'search_web', 'WebSearch', 'web_fetch', 'read_url_content',
    'WebFetch', 'browser_subagent',
  ],
  delegate: [
    'subagent', 'invoke_subagent', 'define_subagent', 'manage_subagents',
    'Task', 'Agent', 'spawn_teammate', 'spawn_agent', 'wait_agent', 'send_message',
    'message_bot', 'create_bot', 'team_task_create', 'team_task_update', 'swarm', 'run_workflow',
  ],
  ask: ['ask_user', 'ask_user_question', 'AskUserQuestion', 'ask_question', 'request_user_input'],
  plan: [
    'todo_write', 'TodoWrite', 'update_plan', 'update_steps', 'update_focus',
    'exit_plan_mode', 'create_goal', 'update_goal', 'get_goal', 'schedule',
  ],
  memory: ['remember', 'recall', 'session_search'],
  deliver: ['present', 'notify_user'],
  extend: ['skill', 'Skill', 'plugin_manager', 'call_mcp_tool', 'search_marketplace', 'list_plugin_accounts'],
}
const CAPABILITY_ORDER = ['look', 'change', 'run', 'verify', 'delegate', 'ask', 'plan', 'memory', 'deliver', 'extend']
const CAPABILITY_LABELS = {
  look: '查看', change: '改动', run: '执行', verify: '求证', delegate: '分派',
  ask: '询问', plan: '计划', memory: '记忆', deliver: '交付', extend: '扩展', unknown: '未归类',
}
const CAP_OF = new Map(Object.entries(CAPABILITIES).flatMap(([cap, names]) => names.map(name => [name, cap])))
export const capabilityOf = name => CAP_OF.get(name) ?? 'unknown'

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}……` : s)

/**
 * 从 USER_INPUT 的 content 中提取纯净的用户发言，剔除 <ADDITIONAL_METADATA>、<USER_SETTINGS_CHANGE> 等
 */
export function extractUserRequest(content) {
  if (typeof content !== 'string') return ''
  const m = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(content)
  if (m && m[1]) {
    return m[1].trim()
  }
  // 如果没有 XML 标签包裹，去掉常见的系统注入标记
  return content
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .trim()
}

/**
 * 寻找指定时间以后的所有 Antigravity 会话文件
 */
export function findLogs(since = 0) {
  const root = sessionsRoot()
  const out = []

  let entries = []
  let realRoot
  try {
    if (!lstatSync(root).isDirectory()) return out
    realRoot = realpathSync(root)
    if (/(?:^|[\/])private(?:[\/]|$)/i.test(realRoot.replace(/^\/private\/(?=(?:var|tmp|etc)\/)/, '/'))) return out
    entries = readdirSync(realRoot)
  } catch {
    return out
  }

  for (const sessId of entries) {
    const sessDir = join(root, sessId)
    let st
    try {
      st = lstatSync(sessDir)
    } catch {
      continue
    }
    if (sessId.toLowerCase() === 'private' || !st.isDirectory()) continue

    // 优先检查常见路径：brain/<id>/.system_generated/logs/transcript.jsonl 或直接 brain/<id>/transcript.jsonl
    const candidates = [
      join(sessDir, '.system_generated', 'logs', 'transcript.jsonl'),
      join(sessDir, 'transcript.jsonl'),
      join(sessDir, 'transcript_full.jsonl'),
    ]

    for (const f of candidates) {
      {
        try {
          const realFile = realpathSync(f)
          if (realFile !== join(realRoot, sessId, f.slice(sessDir.length + 1))) continue
          const fst = lstatSync(realFile)
          if (fst.isFile() && fst.size <= 64 * 1024 * 1024 && fst.mtimeMs >= since) {
            out.push({ file: realFile, id: sessId, mtime: fst.mtimeMs })
            break
          }
        } catch {}
      }
    }
  }

  return out.sort((a, b) => b.mtime - a.mtime)
}

/**
 * 读取并解析单个 Antigravity 会话
 */
function identityLabel(value) {
  const label = typeof value === 'string' ? value.trim() : ''
  return /^[\p{L}\p{N}][\p{L}\p{N} ._/:+()@-]{0,99}$/u.test(label) && redact(label) === label ? label : ''
}

function evidenceAttribution(sessions, host, keyOf, posOf) {
  const records = {}
  const sessionsByShortId = new Map()
  for (const session of sessions) {
    const key = keyOf(session)
    if (key) sessionsByShortId.set(key, (sessionsByShortId.get(key) || 0) + 1)
  }
  for (const session of sessions) {
    const key = keyOf(session)
    if (sessionsByShortId.get(key) !== 1) continue
    for (const [role, events] of [['assistant', session.ai], ['user', session.user]]) {
      for (const event of events) {
        const pos = posOf(event)
        const coordinate = key.toLowerCase() + '#' + pos
        if (Object.hasOwn(records, coordinate)) {
          records[coordinate] = null
          continue
        }
        records[coordinate] = {
          host, role, agent: event.agent || '', model: event.model || '', basis: event.basis || '',
          ...(role === 'assistant' && session.modelTimeline?.length ? { timeline: session.modelTimeline.slice(0, 30) } : {}),
        }
      }
    }
  }
  return records
}

export function readSession(file, sessId = 'unknown', skipped = {}, range) {
  const bump = key => { skipped[key] = (skipped[key] ?? 0) + 1 }
  let raw, info, realFile
  try {
    info = lstatSync(file)
    realFile = realpathSync(file)
    if (!info.isFile() || info.size > 64 * 1024 * 1024 || /(?:^|[\/])private(?:[\/]|$)/i.test(realFile.replace(/^\/private\/(?=(?:var|tmp|etc)\/)/, '/'))) throw new Error('unreadable')
    if (!range?.cloud) {
      const cached = readCachedSession(realFile, info, range)
      if (cached) return { ...cached, id: sessId, file }
    }
    raw = readFileSync(file, { encoding: 'utf8', flag: constants.O_RDONLY | constants.O_NOFOLLOW })
  } catch {
    bump('unreadable')
    return null
  }

  const lines = raw.split('\n').filter(Boolean)
  if (lines.length === 0) {
    bump('empty-file')
    return null
  }

  const s = {
    id: sessId,
    file,
    project: '',
    created: 0,
    ended: 0,
    user: [],
    ai: [],
    tools: Object.create(null),
    toolCalls: 0,
    toolErrors: 0,
    toolErrorsBy: Object.create(null),
    callNames: new Map(),
    lastToolName: '',
    failures: [],
    turns: 0,
    aborts: 0,
    models: new Set(),
    modelTimeline: [],
  }

  const bounds = range ? { since: range.since, lastIncluded: 0, nextExcluded: null } : null
  for (let i = 0; i < lines.length; i++) {
    let entry
    try {
      entry = JSON.parse(lines[i])
    } catch {
      continue
    }

    const source = entry.source || ''
    const type = entry.type || ''
    if ((source === 'USER_EXPLICIT' || type === 'USER_INPUT') &&
        /^MELETE_REVIEW_REQUEST [a-f0-9]{32}\b/m.test(extractUserRequest(entry.content))) return null
    if (!s.project && typeof (entry.cwd || entry.workspace) === 'string') {
      const p = (entry.cwd || entry.workspace).trim().split(/[\\/]/).filter(Boolean).pop()
      if (p) s.project = redact(p)
    }

    const t = entry.created_at ? new Date(entry.created_at).getTime() : 0
    if (bounds) {
      if (!t || t < range.since) continue
      if (t > range.until) {
        bounds.nextExcluded = Math.min(t, bounds.nextExcluded ?? Infinity)
        continue
      }
      bounds.lastIncluded = Math.max(t, bounds.lastIncluded)
    }
    if (t > 0) {
      if (!s.created || t < s.created) s.created = t
      if (!s.ended || t > s.ended) s.ended = t
    }

    if (source === 'USER_EXPLICIT' || (!source && type === 'USER_INPUT')) {
      const cleanText = redact(extractUserRequest(entry.content || ''))
      if (cleanText) {
        s.turns++
        s.user.push({
          step: entry.step_index ?? i,
          text: cleanText,
          time: t,
        })
      }
    } else if (source === 'MODEL' || type === 'PLANNER_RESPONSE') {
      const model = type === 'PLANNER_RESPONSE' ? identityLabel(entry.model) : ''
      if (model) {
        s.models.add(model)
        if (s.modelTimeline.at(-1)?.model !== model) s.modelTimeline.push({ model, time: t, seq: entry.step_index ?? i })
      }
      if (typeof entry.content === 'string' && (!range?.cloud || type === 'PLANNER_RESPONSE')) {
        s.ai.push({
          step: entry.step_index ?? i,
          text: redact(entry.content),
          time: t,
          model, agent: identityLabel(entry.agent_name ?? entry.agentName), basis: model ? 'event' : '',
        })
      }

      if (Array.isArray(entry.tool_calls)) {
        for (const tc of entry.tool_calls) {
          const name = redact(tc?.name) || 'unknown_tool'
          s.tools[name] = (s.tools[name] ?? 0) + 1
          s.toolCalls++
          s.lastToolName = name
          if (tc?.id) s.callNames.set(String(tc.id), name)
        }
      }
    }
    const upperStatus = String(entry.status || '').toUpperCase()
    if (['ERROR', 'FAILED', 'ABORTED', 'CANCELLED'].includes(upperStatus) ||
        (type === 'TOOL_RESULT' && entry.error)) {
      s.toolErrors++
      if (upperStatus === 'ABORTED' || upperStatus === 'CANCELLED') s.aborts++
      const toolName = redact(entry.tool_name || entry.name) || (entry.call_id && s.callNames.get(String(entry.call_id))) || s.lastToolName || '?'
      s.toolErrorsBy[toolName] = (s.toolErrorsBy[toolName] ?? 0) + 1
      s.failures.push({ step: entry.step_index ?? i, time: t, text: '工具报错或任务中止' })
    }
  }

  if (s.user.length === 0 && s.ai.length === 0) {
    bump('no-conversation')
    return null
  }

  if (!range?.cloud) writeCachedSession(realFile, info, s, bounds)
  return s
}

/**
 * 汇总多段会话，生成复盘摘要文本与统计数据
 */
// Keep actionable AI-side excerpts in their own budget, with their original citation coordinates.
export function summarizeAiSignals(sessions, budget, describe, scrub) {
  const clipText = (value, size) => {
    const text = scrub(String(value || '')).replace(/\s+/g, ' ').trim()
    return text.slice(0, size)
  }
  const buckets = [[], [], []]
  const coordinate = item => Number(item.seq ?? item.step)
  const correction = /(?:先停|停一下|别再|撤回|改回来|我说的是|我没让|不对|弄错|理解错|先别|\b(?:stop|undo|hold on|that's wrong|i said|i meant|don't do)\b)/i
  const pivot = /(?:但(?:是)?|不过|然而|改用|换成|\b(?:however|instead|but|although|rather)\b)/i
  for (const session of sessions) {
    const ai = session.ai.filter(item => item.text).sort((a, b) => coordinate(a) - coordinate(b))
    const nearby = (item, includeTool = false) => {
      let next = 0
      while (next < ai.length && coordinate(ai[next]) <= coordinate(item)) next++
      const before = ai[next - 1]
      const after = ai[next]
      return [
        ...(before ? [describe(session, before, 'AI 此前', clipText(before.text, 84))] : []),
        includeTool ? describe(session, item, '工具事件', clipText(item.text, 76)) : describe(session, item, '用户纠偏/打断', clipText(item.text, 76)),
        ...(after ? [describe(session, after, 'AI 随后', clipText(after.text, 100))] : []),
      ].join('\n')
    }
    for (const item of session.user.filter(item => correction.test(item.text))) {
      const block = nearby(item)
      if (block.includes('AI 此前') && block.includes('AI 随后')) buckets[0].push({ session, block })
    }
    for (const item of session.failures || []) {
      const block = nearby(item, true)
      if (block.includes('AI 此前') || block.includes('AI 随后')) buckets[1].push({ session, block })
    }
    for (const item of ai.filter(item => item.text.length > 360)) {
      const sentences = item.text.match(/[^。！？.!?\n]+[。！？.!?]?/g) || [item.text]
      const transition = sentences.slice(1).find(sentence => pivot.test(sentence))
      const start = describe(session, item, 'AI 开头', clipText(sentences[0], 100))
      const block = transition ? start + '\n' + describe(session, item, 'AI 转折', clipText(transition, 110)) : start
      buckets[2].push({ session, block })
    }
  }
  const header = '## AI 行为切片'
  const selected = new Set()
  const parts = []
  let length = header.length
  for (const bucket of buckets) {
    const representatives = [...new Set([0, Math.floor(bucket.length / 2), bucket.length - 1])]
    bucket.splice(0, bucket.length, ...representatives.map(i => bucket[i]).filter(Boolean), ...bucket.filter((_, i) => !representatives.includes(i)))
  }
  const count = Math.max(...buckets.map(bucket => bucket.length))
  for (let index = 0; index < count; index++) {
    for (const bucket of buckets) {
      const entry = bucket[index]
      if (!entry || length + entry.block.length + 2 > budget) continue
      parts.push(entry.block)
      length += entry.block.length + 2
      selected.add(entry.session)
    }
  }
  return { text: parts.length ? [header, ...parts].join('\n\n') : '', sessions: selected }
}

function buildDomainDigests(base, signals, maximum) {
  const lines = base.split('\n')
  const user = lines.filter(line => /^- \[用户 #\d+\]/.test(line) && /[a-f0-9]{8}\s*#\d/i.test(line))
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
  // 公共三域（H / A / S）共享逐字节一致的公共摘要以命中模型服务端 Prefix Cache；
  // 域四（I）严格独立，仅保留用户亲手写下的话，绝不混入 AI 回复。
  const sharedPublic = compact([base, signals])
  return {
    H: sharedPublic,
    A: sharedPublic,
    S: sharedPublic,
    I: compact(user),
  }
}

const DIGEST_SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function digestLogs(cloud) {
  const logs = findLogs()
  return cloud ? logs.filter(item => DIGEST_SESSION_ID.test(item.id)) : logs
}

function includeDigestSession(session, cloud, until) {
  if (!session) return false
  if (cloud && !session.user.length) return false
  if (until && session.created && session.created > until) return false
  return true
}

export function buildDigest({ since = 0, until = Date.now(), label = '选定范围', maxChars = 60000, cloud = false } = {}) {
  const skipped = {}
  const sessions = []
  for (const item of digestLogs(cloud)) {
    const s = readSession(item.file, item.id, skipped, { since, until, cloud })
    if (includeDigestSession(s, cloud, until)) sessions.push(s)
  }
  return buildDigestFromSessions({ sessions, since, until, label, maxChars, cloud })
}

/** 逐条上报本机读取进度，并在每条会话之间让出事件循环；整理结果与 buildDigest 相同。 */
export async function buildDigestAsync({ since = 0, until = Date.now(), label = '选定范围', maxChars = 60000, cloud = false, onProgress = () => {}, signal = null } = {}) {
  const skipped = {}
  const sessions = []
  const aborted = () => {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
  }
  aborted()
  onProgress({ phase: 'scanning', done: 0, total: 0 })
  await new Promise(resolve => setImmediate(resolve))
  aborted()
  const logs = digestLogs(cloud)
  const total = logs.length
  onProgress({ phase: 'reading', done: 0, total })
  for (let i = 0; i < logs.length; i++) {
    const item = logs[i]
    const s = readSession(item.file, item.id, skipped, { since, until, cloud })
    if (includeDigestSession(s, cloud, until)) sessions.push(s)
    onProgress({ phase: 'reading', done: i + 1, total })
    await new Promise(resolve => setImmediate(resolve))
    aborted()
  }
  onProgress({ phase: 'digesting', done: total, total })
  await new Promise(resolve => setImmediate(resolve))
  aborted()
  return buildDigestFromSessions({ sessions, since, until, label, maxChars, cloud })
}

function buildDigestFromSessions({ sessions, since, until, label, maxChars, cloud }) {

  const hours_24 = new Array(24).fill(0)
  const monthly_intensity = new Array(12).fill(0)
  const daily_counts = Object.create(null)
  const dailyHourlyRaw = new Map()
  const dayEventsRaw = []
  const projectMap = new Map()
  const activeDatesSet = new Set()
  const projectsSet = new Set()
  const caps = {}
  const toolErrors = Object.create(null)
  let userChars = 0
  let aiChars = 0
  let firstUserQuote = null
  let lastUserQuote = null
  let firstUserTs = Infinity
  let lastUserTs = -1
  let lateAnchorAny = null
  let maxTurnAnchorAny = null
  const NOISE_RE = /(?:model-selection probe passed|isolated workdir passed|\bprobe passed\b|\bsmoke[- ]?test\b|\bhealth[- ]?check\b|\bcanary[- ]?test\b|\bmock\s*dns\b|198\.18\.\d|\bR\d{1,2}\s*(?:修订验证|验证第一轮|两轮都守着)|\bH\d+\s+isolated\b|\bJ\d+\s+首次交付|首次交付正常|本轮.*验证第一轮)/i
  const NOISE_SHORT = /^(?:ok|okay|ping|pong|test|pass|passed|hello|hi|好的|测试|收到|通过|正常)[.!。！]?$/i
  const isNoiseText = txt => { const t = String(txt || '').trim(); return Boolean(t) && (NOISE_RE.test(t) || (t.length <= 16 && NOISE_SHORT.test(t))) }
  const isNoiseSession = s => {
    const users = Array.isArray(s.user) ? s.user : []
    if (!users.length) return true
    if (users.every(u => isNoiseText(u.text))) return true
    return users.length <= 2 && users.some(u => NOISE_RE.test(String(u.text || '')))
  }

  const stats = {
    totalSessions: sessions.length,
    withUserInput: sessions.filter(s => s.user.length > 0).length,
    totalTurns: sessions.reduce((acc, s) => acc + s.turns, 0),
    totalToolCalls: sessions.reduce((acc, s) => acc + s.toolCalls, 0),
    toolUsage: Object.create(null),
    earliest: null,
    latest: null,
    rhythm: { morning: 0, afternoon: 0, evening: 0, night: 0 },
    shareRhythm: Array(12).fill(0),
    rhythmDetail: null,
    toolbox: null,
    shareStats: {
      sessionsCount: sessions.length,
      turnsCount: sessions.reduce((acc, s) => acc + s.turns, 0),
      sessions: sessions.filter(s => s.user.length > 0).length,
      withUserInput: sessions.filter(s => s.user.length > 0).length,
      userMessages: sessions.reduce((acc, s) => acc + s.turns, 0),
      toolCalls: sessions.reduce((acc, s) => acc + s.toolCalls, 0),
      aborts: sessions.reduce((acc, s) => acc + (s.aborts || 0), 0),
    },
  }
  const localDate = time => {
    const date = new Date(time)
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
      .map(value => String(value).padStart(2, '0')).join('-')
  }
  const fmtDateTime = time => {
    const d = new Date(time)
    const p = n => String(n).padStart(2, '0')
    return `${localDate(time)} ${p(d.getHours())}:${p(d.getMinutes())}`
  }

  const observedModels = new Set()
  let maxTurns = 0
  let lateAnchor = null
  let maxTurnAnchor = null
  for (const s of sessions) {
    if ((s.turns || 0) > maxTurns) maxTurns = s.turns
    if (s.project) projectsSet.add(s.project)
    for (const model of s.models) observedModels.add(model)
    const seenCaps = new Set()
    for (const [tool, cnt] of Object.entries(s.tools)) {
      stats.toolUsage[tool] = (stats.toolUsage[tool] ?? 0) + cnt
      const cap = capabilityOf(tool)
      const entry = (caps[cap] ??= { calls: 0, sessions: 0, errors: 0, tools: Object.create(null) })
      entry.calls += cnt
      entry.tools[tool] = (entry.tools[tool] ?? 0) + cnt
      if (!seenCaps.has(cap)) { entry.sessions++; seenCaps.add(cap) }
    }
    for (const [tool, errCnt] of Object.entries(s.toolErrorsBy || {})) {
      toolErrors[tool] = (toolErrors[tool] ?? 0) + errCnt
      const entry = caps[capabilityOf(tool)]
      if (entry) entry.errors += errCnt
    }
    const noise = isNoiseSession(s)
    const sDates = new Set()
    const pts = s.user.map(u => u.time).filter(t => Number.isFinite(t) && t > 0)
    const points = pts.length ? pts : (s.created > 0 ? [s.created] : [])
    for (const ts of points) {
      const d = new Date(ts)
      const hr = d.getHours()
      const dk = localDate(ts)
      hours_24[hr]++
      monthly_intensity[d.getMonth()]++
      daily_counts[dk] = (daily_counts[dk] || 0) + 1
      let arr24 = dailyHourlyRaw.get(dk)
      if (!arr24) { arr24 = new Array(24).fill(0); dailyHourlyRaw.set(dk, arr24) }
      arr24[hr]++
      stats.shareRhythm[Math.floor(((hr + 1) % 24) / 2)]++
      activeDatesSet.add(dk)
      sDates.add(dk)
      if (hr >= 6 && hr < 12) stats.rhythm.morning++
      else if (hr >= 12 && hr < 18) stats.rhythm.afternoon++
      else if (hr >= 18 && hr < 23) stats.rhythm.evening++
      else stats.rhythm.night++
    }
    for (const u of (s.user || [])) {
      const ut = String(u.text || '')
      userChars += ut.length
      if (!noise && ut.length >= 6) {
        const uts = Number.isFinite(u.time) && u.time > 0 ? u.time : s.created
        if (uts > 0) {
          const entry = { date: fmtDateTime(uts), text: ut.slice(0, 120), where: `${localDate(uts)} · ${s.project || 'AGY'} · ${String(s.id || '').slice(0, 8)} #${u.seq ?? 1}` }
          if (uts < firstUserTs) { firstUserTs = uts; firstUserQuote = entry }
          if (uts > lastUserTs) { lastUserTs = uts; lastUserQuote = entry }
        }
      }
    }
    for (const a of (s.ai || [])) aiChars += String(a.text || '').length
    const projName = String(s.project || '').trim()
    if (projName && !['?', '未知项目', '未命名项目'].includes(projName)) {
      let ps = projectMap.get(projName)
      if (!ps) { ps = { name: projName, sessions: 0, noiseSessions: 0, userMessages: 0, turns: 0, activeDates: new Set(), firstDate: '', lastDate: '' }; projectMap.set(projName, ps) }
      ps.sessions++
      if (noise) ps.noiseSessions++
      ps.userMessages += (s.user?.length || 0)
      ps.turns += (s.turns || 0)
      for (const dk of sDates) {
        ps.activeDates.add(dk)
        if (!ps.firstDate || dk < ps.firstDate) ps.firstDate = dk
        if (!ps.lastDate || dk > ps.lastDate) ps.lastDate = dk
      }
    }
    if (s.user.length > 0) {
      const anchorTs = s.ended || (pts.length ? Math.max(...pts) : s.created)
      if (anchorTs > 0) {
        const dA = new Date(anchorTs)
        const pad2 = n => String(n).padStart(2, '0')
        dayEventsRaw.push({
          ts: anchorTs, time: `${pad2(dA.getHours())}:${pad2(dA.getMinutes())}`,
          hour: dA.getHours(), minute: dA.getMinutes(), turns: s.turns || 0,
          project: projName && projName !== '?' ? projName : '', isNoise: noise,
          preview: String(s.user[0]?.text || '').slice(0, 48),
        })
        const ah = dA.getHours()
        const cand = { ts: anchorTs, time: fmtDateTime(anchorTs), turns: s.turns, sessionId: s.id }
        if (ah >= 0 && ah < 5) {
          if (!lateAnchorAny || anchorTs > lateAnchorAny.ts) lateAnchorAny = cand
          if (!noise && (!lateAnchor || anchorTs > lateAnchor.ts)) lateAnchor = cand
        }
        if (!maxTurnAnchorAny || s.turns > maxTurnAnchorAny.turns || (s.turns === maxTurnAnchorAny.turns && anchorTs > maxTurnAnchorAny.ts)) maxTurnAnchorAny = cand
        if (!noise && (!maxTurnAnchor || s.turns > maxTurnAnchor.turns || (s.turns === maxTurnAnchor.turns && anchorTs > maxTurnAnchor.ts))) maxTurnAnchor = cand
      }
    }
    if (s.created) {
      const from = localDate(s.created)
      const to = localDate(s.ended || s.created)
      if (!stats.earliest || from < stats.earliest) stats.earliest = from
      if (!stats.latest || to > stats.latest) stats.latest = to
    }
  }
  const activeDates = [...activeDatesSet].sort()
  let longestStreak = activeDates.length ? 1 : 0
  let streak = 1
  for (let i = 1; i < activeDates.length; i++) {
    const diff = Math.round((Date.parse(activeDates[i] + 'T00:00:00Z') - Date.parse(activeDates[i - 1] + 'T00:00:00Z')) / 86400_000)
    if (diff === 1) { streak++; if (streak > longestStreak) longestStreak = streak }
    else streak = 1
  }
  let peak_window = ''
  if (hours_24.some(v => v > 0)) {
    let bestH = 0, bestSum = -1
    for (let h = 0; h < 24; h++) {
      const sum = hours_24[h] + hours_24[(h + 1) % 24]
      if (sum > bestSum) { bestSum = sum; bestH = h }
    }
    const pad = n => String(n).padStart(2, '0')
    peak_window = `${pad(bestH)}:00 – ${pad((bestH + 2) % 24)}:00`
  }
  const chosenAnchor = lateAnchor || maxTurnAnchor || lateAnchorAny || maxTurnAnchorAny
  const anchor_moment = chosenAnchor ? { time: chosenAnchor.time, turns: chosenAnchor.turns, sessionId: chosenAnchor.sessionId } : null
  const rangeStart = since > 0 ? localDate(since) : (stats.earliest || activeDates[0] || '')
  const rangeEnd = until > 0 ? localDate(until) : (stats.latest || activeDates[activeDates.length - 1] || '')
  const daysSpanTmp = rangeStart && rangeEnd && rangeEnd >= rangeStart
    ? Math.max(1, Math.round((Date.parse(rangeEnd + 'T00:00:00Z') - Date.parse(rangeStart + 'T00:00:00Z')) / 86400_000) + 1)
    : activeDates.length
  const daily_hourly = daysSpanTmp <= 21 && dailyHourlyRaw.size
    ? Object.fromEntries([...dailyHourlyRaw.entries()].sort((a, b) => a[0].localeCompare(b[0])))
    : null
  const day_events = daysSpanTmp <= 2 && dayEventsRaw.length
    ? dayEventsRaw.filter(e => !e.isNoise).concat(dayEventsRaw.every(e => e.isNoise) ? dayEventsRaw : []).sort((a, b) => a.ts - b.ts).slice(0, 16)
    : null
  const projectStats = [...projectMap.values()]
    .map(p => ({ name: p.name, sessions: p.sessions, activeDays: p.activeDates.size, userMessages: p.userMessages, turns: p.turns, firstDate: p.firstDate, lastDate: p.lastDate, isNoise: p.noiseSessions >= p.sessions }))
    .sort((a, b) => (Number(a.isNoise) - Number(b.isNoise)) || (b.sessions * 2 + b.activeDays) - (a.sessions * 2 + a.activeDays))
    .slice(0, 12)
  stats.rhythmDetail = {
    hours_24,
    monthly_intensity,
    daily_counts,
    ...(daily_hourly ? { daily_hourly } : {}),
    ...(day_events?.length ? { day_events } : {}),
    range_start: rangeStart,
    range_end: rangeEnd,
    shichen_12: stats.shareRhythm,
    peak_window,
    anchor_moment,
  }
  stats.shareStats.userChars = userChars
  stats.shareStats.aiChars = aiChars
  if (projectStats.length) stats.shareStats.projectStats = projectStats
  if (firstUserQuote) stats.shareStats.firstUserQuote = firstUserQuote
  if (lastUserQuote) stats.shareStats.lastUserQuote = lastUserQuote

  const unknownTools = Object.keys(caps.unknown?.tools ?? {}).sort().map(name => ({
    name, calls: caps.unknown.tools[name], desc: '',
  }))
  stats.toolbox = {
    v: 1,
    caps,
    unknown: unknownTools,
    errors: toolErrors,
    appeared: [],
    gone: [],
    idle: [],
    availableCount: Object.keys(stats.toolUsage).length,
    plugins: [],
    skills: [],
    provider: 'antigravity',
  }

  const totalCapCalls = [...CAPABILITY_ORDER, 'unknown'].reduce((sum, cap) => sum + (caps[cap]?.calls || 0), 0)
  const topCapabilities = [...CAPABILITY_ORDER, 'unknown'].map(cap => {
    const calls = caps[cap]?.calls || 0
    return {
      id: cap,
      label: CAPABILITY_LABELS[cap] || cap,
      calls,
      share_pct: totalCapCalls > 0 ? Math.round((calls / totalCapCalls) * 100) : 0,
    }
  }).filter(x => x.calls > 0).sort((a, b) => b.calls - a.calls).slice(0, 3)

  const firstDay = since ? localDate(since) : stats.earliest
  if (firstDay) {
    stats.shareStats.daysCount = Math.round((Date.parse(localDate(until)) - Date.parse(firstDay)) / 86400000) + 1
    stats.shareStats.daysSpan = stats.shareStats.daysCount
  }
  stats.shareStats.activeDays = activeDates.length
  stats.shareStats.longestStreak = longestStreak
  stats.shareStats.maxTurns = maxTurns
  stats.shareStats.topTools = Object.entries(stats.toolUsage).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k)
  stats.shareStats.topCapabilities = topCapabilities
  stats.shareStats.models = [...observedModels]
  stats.shareStats.projects = [...projectsSet].sort()
  if (observedModels.size) stats.shareStats.modelsCount = observedModels.size

  const toolboxSummaryLines = CAPABILITY_ORDER.filter(cap => caps[cap]).map(cap => {
    const c = caps[cap]
    const tools = Object.entries(c.tools).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k}×${v}`).join('、')
    return `- ${CAPABILITY_LABELS[cap]}：${c.calls} 次，出现在 ${c.sessions} 段会话${c.errors ? `，报错 ${c.errors} 次` : ''}（${tools}）`
  })
  if (unknownTools.length) {
    toolboxSummaryLines.push(`- 未归类：${unknownTools.map(u => `${u.name}×${u.calls}`).join('、')}`)
  }

  const lines = [
    `# Antigravity 协作摘要（${label}）`,
    `范围内有用户输入的会话：${stats.withUserInput} 段，总轮次：${stats.totalTurns} 次，工具调用：${stats.totalToolCalls} 次`,
    '',
    ...(!cloud ? [
      '## 工具与行为分布（按做法归类）',
      toolboxSummaryLines.join('\n') || '- 暂无工具调用',
      '',
    ] : []),
    '## 对话切片与真实样本（用于提炼镜子与出处）',
  ]

  const evidence = sessions.filter(s => s.user.length).sort((a, b) => a.created - b.created)
  const choice = (session, item, who, value) =>
    `- [${who} #${item.step}] 「${value}」 · ${localDate(item.time || session.created)} · 会话 ${session.id.slice(0, 8)} #${item.step}`
  const signals = summarizeAiSignals(evidence, Math.floor(maxChars * .28), choice, redact)
  const baseBudget = maxChars - (signals.text ? signals.text.length + 2 : 0)
  const blocks = evidence.map(s => {
    const sDate = s.created ? localDate(s.created) : '未知日期'
    const shortId = s.id.slice(0, 8)
    const header = `### 会话 ${shortId} (${sDate})`
    const last = s.user.length - 1
    const indexes = [...new Set([0, Math.round(last / 2), last])]
    const turns = indexes.map(index => {
      const u = s.user[index]
      const next = s.user[index + 1]
      const cleanU = clip(redact(u.text).replace(/\s+/g, ' '), 160)
      const pair = [`- [用户 #${u.step}] 「${cleanU}」 · ${u.time ? localDate(u.time) : sDate} · 会话 ${shortId} #${u.step}`]

      const aiReply = s.ai.find(a => a.text && Number(a.step) > Number(u.step) && (!next || Number(a.step) < Number(next.step)))
      if (aiReply) {
        const cleanAi = clip(redact(aiReply.text).replace(/\s+/g, ' '), 180)
        pair.push(`  ↳ [AI #${aiReply.step}] 「${cleanAi}」 · ${aiReply.time ? localDate(aiReply.time) : sDate} · 会话 ${shortId} #${aiReply.step}`)
      }
      return pair.join('\n')
    })
    return { header, turns, time: s.created, session: s }
  })

  let turnsPerSession = 3
  const render = sample => [
    ...lines,
    `实际纳入 ${sample.length} 段对话的片段，每段最多 ${turnsPerSession} 次用户发言。`,
    ...sample.map(({ header, turns }) => {
      const selected = turnsPerSession === 1 ? [turns[Math.floor(turns.length / 2)]]
        : turnsPerSession === 2 && turns.length > 2 ? [turns[0], turns.at(-1)] : turns
      return [header, ...selected].join('\n')
    }),
  ].join('\n\n')
  let count = blocks.length
  let sample = blocks
  let text = render(blocks)
  while (text.length > baseBudget && turnsPerSession > 1) {
    turnsPerSession--
    text = render(blocks)
  }
  while (text.length > baseBudget && count > 0) {
    count = Math.max(0, Math.min(count - 1, Math.floor(count * baseBudget / text.length)))
    const first = blocks[0].time
    const span = blocks[blocks.length - 1].time - first
    let next = 0
    sample = Array.from({ length: count }, (_, i) => {
      const fraction = count === 1 ? 0.5 : i / (count - 1)
      if (!span) return blocks[Math.round(fraction * (blocks.length - 1))]
      const target = first + fraction * span
      const limit = blocks.length - count + i
      while (next < limit && Math.abs(blocks[next + 1].time - target) <= Math.abs(blocks[next].time - target)) next++
      return blocks[next++]
    })
    text = render(sample)
  }

  stats.sampledSessions = new Set([...sample.map(block => block.session), ...signals.sessions]).size
  stats.aiSignalChars = signals.text.length
  const base = text.slice(0, baseBudget)
  const domains = buildDomainDigests(base, signals.text, maxChars)
  return { text: signals.text ? base + '\n\n' + signals.text : base, domains, stats,
    attribution: evidenceAttribution(evidence, 'Antigravity', s => s.id.slice(0, 8), e => e.step), }
}

/**
 * 出处上下文回溯查询
 */
export function queryContext({ where = '', sessionId = '', step = null } = {}) {
  let targetId = sessionId
  if (!targetId && where) {
    const m = /会话\s+([0-9a-fA-F-]+)/.exec(where)
    if (m) targetId = m[1]
  }

  if (!targetId) return { ok: false, error: 'no-session-id' }

  const root = sessionsRoot()
  const logs = findLogs(0)
  const matched = logs.find(l => l.id.startsWith(targetId) || l.id === targetId)
  if (!matched) return { ok: false, error: 'session-not-found' }

  const s = readSession(matched.file, matched.id)
  if (!s) return { ok: false, error: 'unreadable-session' }

  return {
    ok: true,
    sessionId: s.id,
    user: s.user.map(u => ({ step: u.step, text: redact(u.text), time: u.time })),
    ai: s.ai.map(a => ({ step: a.step, text: redact(a.text), time: a.time })),
  }
}
