// Melete 共享日志读取与出处回溯内核（独立 Skill 可携带，不依赖平台插件）
// 读取本机 DSH 会话日志，整理成供复盘/回顾用的摘要。纯本地运行，不联网。
// 只取用户亲手写的话（source.kind = user），不取系统、Skill 目录或插件注入的内容；
// 邮箱、电话、密钥一类的敏感字符串在本地替换脱敏。

import { createHash, randomUUID } from 'node:crypto'
import { constants, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

const KNOWN_VERSIONS = new Set([0, 4])
const CACHE_VERSION = 2

export function sessionCacheDir() {
  if (process.env.MELETE_CACHE_DIR === 'off') return ''
  return join(process.env.MELETE_CACHE_DIR || join(homedir(), '.melete', 'cache'), 'dsh-sessions')
}

export function clearSessionCache() {
  const dir = sessionCacheDir()
  if (!dir) return
  rmSync(dir, { recursive: true, force: true })
}

function serializeSession(s) {
  return {
    ...s,
    models: [...s.models],
    approval: [...s.approval],
    sandbox: [...s.sandbox],
    plugins: [...s.plugins],
    skills: [...s.skills],
    available: [...s.available.entries()],
    callNames: [...s.callNames.entries()],
    tools: { ...s.tools },
    toolErrorsBy: { ...s.toolErrorsBy },
  }
}

function deserializeSession(raw) {
  return {
    ...raw,
    models: new Set(raw.models || []),
    approval: new Set(raw.approval || []),
    sandbox: new Set(raw.sandbox || []),
    plugins: new Set(raw.plugins || []),
    skills: new Set(raw.skills || []),
    available: new Map(raw.available || []),
    callNames: new Map(raw.callNames || []),
    tools: Object.assign(Object.create(null), raw.tools || {}),
    toolErrorsBy: Object.assign(Object.create(null), raw.toolErrorsBy || {}),
  }
}

function cachePathFor(realFile) {
  const dir = sessionCacheDir()
  if (!dir) return ''
  const key = createHash('sha256').update(realFile).digest('hex')
  return join(dir, `${key}.json`)
}

function readCachedSession(realFile, info) {
  const path = cachePathFor(realFile)
  if (!path) return null
  try {
    if ((lstatSync(path).mode & 0o077) !== 0) return null
    const entry = JSON.parse(readFileSync(path, { encoding: 'utf8', flag: constants.O_RDONLY | constants.O_NOFOLLOW }))
    if (entry?.v === CACHE_VERSION && entry.mtimeMs === info.mtimeMs && entry.size === info.size && entry.session) {
      return deserializeSession(entry.session)
    }
  } catch {}
  return null
}

function writeCachedSession(realFile, info, session) {
  const path = cachePathFor(realFile)
  if (!path) return
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    writeFileSync(temporary, JSON.stringify({
      v: CACHE_VERSION,
      mtimeMs: info.mtimeMs,
      size: info.size,
      session: serializeSession(session),
    }), { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    renameSync(temporary, path)
  } catch {
    try { rmSync(temporary, { force: true }) } catch {}
  }
}

export function sessionsRoot() {
  return join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'sessions')
}

function decode(buf, compressed) {
  if (!compressed) return buf.toString('utf8');
  // DSH writes concatenated zstd frames. Do not silently accept partial frames.
  let pos = 0, total = 0, frames = 0;
  const chunks = [];
  const need = count => { if (count < 0 || pos + count > buf.length) throw new Error('history-unreadable'); };
  while (pos < buf.length) {
    const start = pos;
    need(5);
    if (buf.readUInt32LE(pos) !== 0xfd2fb528) throw new Error('history-unreadable');
    pos += 4;
    const descriptor = buf[pos++];
    if (descriptor & 0x18) throw new Error('history-unreadable');
    const single = !!(descriptor & 0x20), checksum = !!(descriptor & 0x04);
    const dictBytes = [0, 1, 2, 4][descriptor & 3];
    const sizeFlag = descriptor >>> 6;
    const sizeBytes = sizeFlag === 0 ? (single ? 1 : 0) : [0, 2, 4, 8][sizeFlag];
    const headerBytes = (single ? 0 : 1) + dictBytes + sizeBytes;
    need(headerBytes);
    pos += headerBytes;
    let last = false;
    while (!last) {
      need(3);
      const block = buf.readUIntLE(pos, 3);
      pos += 3;
      last = !!(block & 1);
      const kind = (block >>> 1) & 3, size = block >>> 3;
      if (kind === 3 || size > 131072) throw new Error('history-unreadable');
      const bytes = kind === 1 ? 1 : size;
      need(bytes);
      pos += bytes;
    }
    if (checksum) { need(4); pos += 4; }
    const remaining = 128 * 1024 * 1024 - total;
    if (remaining <= 0) throw new Error('history-too-large');
    const decoded = zstdDecompressSync(buf.subarray(start, pos), { maxOutputLength: remaining });
    if (decoded.length > remaining) throw new Error('history-too-large');
    chunks.push(decoded);
    total += decoded.length;
    frames++;
  }
  if (!frames) throw new Error('history-unreadable');
  return Buffer.concat(chunks, total).toString('utf8');
}

function textOf(content) {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content.map(b => (typeof b === 'string' ? b : b?.type === 'text' ? (b.text ?? '') : '')).join('\n')
  }
  return ''
}

export function redact(s) {
  return s
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[密钥]')
    .replace(/\b(?:https?|file):\/\/[^\s<>"']+/gi, '[链接]')
    .replace(/(?:~\/|\/(?:Users|home|private|Volumes|tmp)\/|[A-Z]:\\)[^\s<>"']+/gi, '[路径]')
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._+/=-]+/gi, '[凭据]')
    .replace(/\b(?:api[_-]?key|access[_-]?token|password|secret)\s*["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, '[凭据]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[邮箱]')
    .replace(/\b(sk|pk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{10,}/g, '[密钥]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[长串]')
    .replace(/(?<!\d)(\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g, '[电话]')
    .replace(/\s+/g, ' ')
    .trim()
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}……` : s)

function directoryEntries(dir) {
  try {
    if (!lstatSync(dir).isDirectory() || /(?:^|[\/])private(?:[\/]|$)/i.test(realpathSync(dir).replace(/^\/private\/(?=(?:var|tmp|etc)\/)/, '/'))) return []
    return readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

export function findLogs(since) {
  const root = sessionsRoot()
  const out = []
  for (const proj of directoryEntries(root)) {
    if (!proj.isDirectory()) continue
    const p = join(root, proj.name)
    for (const sess of directoryEntries(p)) {
      if (!sess.isDirectory()) continue
      const dir = join(p, sess.name)
      let best = null
      for (const f of directoryEntries(dir)) {
        const m = /^session(?:\.v(\d+))?\.jsonl(\.zstd)?$/.exec(f.name)
        if (!m || !f.isFile()) continue
        const version = Number(m[1] || 0)
        const file = join(dir, f.name)
        try {
          const info = lstatSync(file)
          if (info.isFile() && info.mtimeMs >= since && (!best || version > best.version)) best = { file, version }
        } catch {}
      }
      if (best) out.push(best)
    }
  }
  return out
}

export function identityLabel(value) {
  const label = typeof value === 'string' ? value.trim() : ''
  return /^[\p{L}\p{N}][\p{L}\p{N} ._/:+()@-]{0,99}$/u.test(label) && redact(label) === label ? label : ''
}

function requestKey(event, data) {
  const request = data.requestId ?? event.requestId
  const turn = data.turnId ?? event.turnId
  return request ? 'request:' + request : turn ? 'turn:' + turn : ''
}

export function evidenceAttribution(sessions, host, keyOf, posOf) {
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

export function readSession(file, skipped = {}, range = null) {
  const bump = key => { skipped[key] = (skipped[key] ?? 0) + 1 }
  let text, info, realFile
  try {
    info = lstatSync(file)
    realFile = realpathSync(file)
    if (!info.isFile() || info.size > 64 * 1024 * 1024 || /(?:^|[\/])private(?:[\/]|$)/i.test(realFile.replace(/^\/private\/(?=(?:var|tmp|etc)\/)/, '/'))) {
      bump('outside-or-too-large')
      return null
    }
    if (!range) {
      const cached = readCachedSession(realFile, info)
      if (cached) return cached
    }
    text = decode(readFileSync(file, { flag: constants.O_RDONLY | constants.O_NOFOLLOW }), file.endsWith('.zstd'))
  } catch {
    bump('unreadable')
    return null
  }
  const lines = text.split('\n').filter(Boolean)
  let header
  try {
    header = JSON.parse(lines[0])
  } catch {
    bump('no-header')
    return null
  }
  if (header?.type !== 'session') { bump('no-header'); return null }
  if (!KNOWN_VERSIONS.has(header.version)) { bump(`unknown-version-${header.version}`); return null }
  const headerTime = typeof header.createdAt === 'number' ? header.createdAt : Date.parse(header.createdAt)
  const inRange = time => !range || time >= range.since && time <= range.until
  const start = inRange(headerTime) ? headerTime || 0 : 0
  const s = {
    id: String(header.id), project: redact(basename(String(header.cwd ?? ''))) || '?', created: start,
    ended: start,
    version: header.version, user: [], userTimestamps: [], ai: [], tools: Object.create(null), toolErrors: 0, sources: 0, aborts: 0, turns: 0,
    models: new Set(), approval: new Set(), sandbox: new Set(), deliverables: 0, changes: 0, subagents: 0,
    depth: Number(header.delegationDepth) || 0, available: new Map(), plugins: new Set(), skills: new Set(), modelTimeline: [],
    toolErrorsBy: Object.create(null), callNames: new Map(), failures: [],
  }
  const requests = new Map()
  for (let i = 1; i < lines.length; i++) {
    let o
    try { o = JSON.parse(lines[i]) } catch { continue }
    const d = o.data ?? {}
    const seq = Number(o.seq) || i
    const evTime = typeof o.time === 'number' ? o.time : (typeof o.time === 'string' ? Date.parse(o.time) : 0)
    const time = Number.isFinite(evTime) && evTime > 0 ? evTime : headerTime
    if (!inRange(time)) continue
    if (time > 0 && (!s.created || time < s.created)) s.created = time
    if (time > s.ended) s.ended = time
    const pluginEvent = /^plugin:([^/]+)\//.exec(String(o.type))
    if (pluginEvent) s.plugins.add(redact(pluginEvent[1]))
    switch (o.type) {
      case 'user/message':
        if (d.source?.kind === 'plugin' && typeof d.source.plugin === 'string') s.plugins.add(redact(d.source.plugin))
        if (d.source?.kind === 'user' || (!d.source && d.role === 'user')) {
          const txt = redact(textOf(d.content))
          if (txt) {
            s.user.push({ seq, text: txt, ...(Number.isFinite(evTime) && evTime > 0 ? { time: evTime } : {}) })
            if (Number.isFinite(evTime) && evTime > 0) s.userTimestamps.push(evTime)
          }
        }
        break
      case 'assistant/message': {
        const txt = redact(textOf(d.message?.content))
        const explicit = identityLabel(d.message?.source?.model ?? d.message?.model ?? d.model)
        const context = requests.get(requestKey(o, d))
        const explicitAgent = identityLabel(d.message?.agentName ?? d.agentName ?? d.message?.source?.agentName)
        const model = explicit || context?.model || ''
        const agent = explicitAgent || context?.agent || ''
        const linked = (model && !explicit) || (agent && !explicitAgent)
        if (explicit) {
          s.models.add(explicit)
          if (s.modelTimeline.at(-1)?.model !== explicit) s.modelTimeline.push({ model: explicit, time, seq })
        }
        if (txt) s.ai.push({ seq, text: txt, time, model,
          agent, basis: linked ? 'request' : explicit || explicitAgent ? 'event' : '',
        })
        break
      }
      case 'tool/call':
        if (typeof d.name === 'string' && d.name) {
          const name = redact(d.name)
          s.tools[name] = (s.tools[name] ?? 0) + 1
          if (d.callId) s.callNames.set(String(d.callId), name)
          if (d.name === 'skill') {
            try {
              const a = JSON.parse(d.arguments || '{}')
              if (typeof a.name === 'string' && a.name.length <= 80) s.skills.add(redact(a.name))
            } catch { /* 参数读不出来就不记 */ }
          }
        }
        break
      case 'request/header':
        for (const tool of (Array.isArray(d.header?.tools) ? d.header.tools : [])) {
          if (tool && typeof tool.name === 'string') s.available.set(redact(tool.name), typeof tool.description === 'string' ? redact(tool.description) : '')
        }
        break
      case 'tool/result':
        if (d.error) {
          s.toolErrors++
          const callId = d.callId ?? d.message?.toolCallId ?? d.message?.content?.[0]?.toolCallId
          const toolName = s.callNames.get(String(callId)) ?? '?'
          s.toolErrorsBy[toolName] = (s.toolErrorsBy[toolName] ?? 0) + 1
          s.failures.push({ seq, text: '报错 · ' + toolName })
        }
        if (Array.isArray(d.meta?.sources)) s.sources += d.meta.sources.length
        break
      case 'turn/end':
        s.turns++
        if (d.reason?.kind === 'aborted') {
          s.aborts++
          s.failures.push({ seq, text: '任务中止' })
        }
        break
      case 'request/context': {
        const model = identityLabel(d.model)
        const key = requestKey(o, d)
        const agent = identityLabel(d.agentName)
        if (model) {
          s.models.add(identityLabel(d.provider) ? `${d.provider}/${model}` : model)
          if (s.modelTimeline.at(-1)?.model !== model) s.modelTimeline.push({ model, time, seq })
        }
        if (key && (model || agent)) {
          const prior = requests.get(key)
          if (!requests.has(key)) requests.set(key, { model, agent })
          else if (prior?.model !== model || prior?.agent !== agent) requests.set(key, null)
        }
        break
      }
      case 'approval/policy': if (d.policy) s.approval.add(redact(String(d.policy))); break
      case 'sandbox/mode': if (d.mode) s.sandbox.add(redact(String(d.mode))); break
      case 'deliverables/presented': s.deliverables += Array.isArray(d.files) ? d.files.length : 1; break
      case 'workspace/changes': s.changes++; break
      case 'subagent/descriptor': s.subagents++; break
    }
  }
  if (range) return !s.created ? null : s
  writeCachedSession(realFile, info, s)
  return s
}

export function readDshRange(since, until, skipped) {
  const all = []
  const inRange = []
  for (const { file } of findLogs(0)) {
    const session = readSession(file, skipped)
    if (!session) continue
    all.push(session)
    if (session.created > until || session.ended < since) continue
    const scoped = session.created < since || session.ended > until
      ? readSession(file, skipped, { since, until })
      : session
    if (scoped) inRange.push(scoped)
  }
  return { all, inRange }
}

/** 与 readDshRange 相同的读取顺序；逐条上报本机检查进度，并在每条之间让出事件循环。 */
export async function readDshRangeAsync(since, until, skipped, { onProgress = () => {}, signal = null } = {}) {
  onProgress({ phase: 'scanning', done: 0, total: 0 })
  await new Promise(resolve => setImmediate(resolve))
  const logs = findLogs(0)
  const all = []
  const inRange = []
  const total = logs.length
  const aborted = () => {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
  }
  aborted()
  onProgress({ phase: 'reading', done: 0, total })
  for (let i = 0; i < logs.length; i++) {
    const { file } = logs[i]
    const session = readSession(file, skipped)
    if (session) {
      all.push(session)
      if (!(session.created > until || session.ended < since)) {
        const scoped = session.created < since || session.ended > until
          ? readSession(file, skipped, { since, until })
          : session
        if (scoped) inRange.push(scoped)
      }
    }
    onProgress({ phase: 'reading', done: i + 1, total })
    await new Promise(resolve => setImmediate(resolve))
    aborted()
  }
  return { all, inRange, total }
}

const fmtTime = ms => {
  const d = new Date(ms)
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}


// ---------- 工具与环境：按"做法"归类，环境从日志里的工具清单推断 ----------
// 做法对照表：左边是做法的编号，右边是属于它的工具名。没列进来的工具一律算"未归类"，不猜。
export const CAPABILITIES = {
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
export const CAPABILITY_LABELS = {
  look: '查看', change: '改动', run: '执行', verify: '求证', delegate: '分派', ask: '询问',
  plan: '计划', memory: '记忆', deliver: '交付', extend: '扩展', unknown: '未归类',
}
const CAP_OF = new Map(Object.entries(CAPABILITIES).flatMap(([cap, names]) => names.map(n => [n, cap])))
export const capabilityOf = name => CAP_OF.get(name) ?? 'unknown'

const dayOf = ms => {
  const d = new Date(ms)
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * 算出"工具与环境"的事实。全部在本机完成，不经过模型。
 * @param {Array} all 所有读得出来的会话（不限时间），用来建工具名册
 * @param {Array} inRange 落在回看范围里的会话
 * @param {number} since 范围起点（毫秒，0 表示从最早开始）
 * @param {number} until 范围终点（毫秒）
 */
export function buildToolbox(all, inRange, since, until) {
  // 名册只看顶层会话（depth 为 0）：子 Agent 拿到的工具清单本来就少，算进来会误报"工具不见了"
  const tops = all.filter(s => s.depth === 0 && s.available.size > 0 && s.created > 0).sort((a, b) => a.created - b.created)
  const roster = new Map()
  for (const s of tops) {
    for (const [name, desc] of s.available) {
      const r = roster.get(name) ?? { first: s.created, last: s.created, desc: '' }
      r.first = Math.min(r.first, s.created)
      r.last = Math.max(r.last, s.created)
      if (desc) r.desc = desc
      roster.set(name, r)
    }
  }
  const caps = {}
  const calls = Object.create(null)
  const errors = Object.create(null)
  const plugins = new Set()
  const skills = new Set()
  const available = new Set()
  for (const s of inRange) {
    const seen = new Set()
    for (const [name, n] of Object.entries(s.tools)) {
      const cap = capabilityOf(name)
      const c = (caps[cap] ??= { calls: 0, sessions: 0, errors: 0, tools: Object.create(null) })
      c.calls += n
      c.tools[name] = (c.tools[name] ?? 0) + n
      if (!seen.has(cap)) { c.sessions++; seen.add(cap) }
      calls[name] = (calls[name] ?? 0) + n
    }
    for (const [name, n] of Object.entries(s.toolErrorsBy)) {
      errors[name] = (errors[name] ?? 0) + n
      const c = caps[capabilityOf(name)]
      if (c) c.errors += n
    }
    s.plugins.forEach(p => plugins.add(p))
    s.skills.forEach(k => skills.add(k))
    if (s.depth === 0) for (const name of s.available.keys()) available.add(name)
  }
  const firstTop = tops.length ? tops[0].created : 0
  const later = ms => tops.filter(s => s.created > ms).length
  const appeared = []
  const gone = []
  for (const [name, r] of roster) {
    // 新出现：第一次见到它落在范围内，而且在那之前已经有别的记录（否则只是"记录从这里开始"）
    if (r.first >= since && r.first <= until && r.first > firstTop) appeared.push({ name, on: dayOf(r.first) })
    // 不再出现：最后一次见到它落在范围内，而且之后至少还有两段顶层会话的清单里没有它
    if (r.last >= since && r.last <= until && later(r.last) >= 2) gone.push({ name, on: dayOf(r.last) })
  }
  const byName = (a, b) => a.name.localeCompare(b.name)
  const unknown = Object.keys(caps.unknown?.tools ?? {}).sort().map(name => ({
    name, calls: caps.unknown.tools[name], desc: (roster.get(name)?.desc ?? '').replace(/\s+/g, ' ').slice(0, 80),
  }))
  return {
    v: 1,
    caps,
    unknown,
    errors,
    appeared: appeared.sort(byName),
    gone: gone.sort(byName),
    idle: [...available].filter(n => !calls[n]).sort(),
    availableCount: available.size,
    plugins: [...plugins].sort(),
    skills: [...skills].sort(),
    provider: 'unknown',
  }
}

const few = (names, n = 6) => (names.length > n ? `${names.slice(0, n).join('、')} 等 ${names.length} 个` : names.join('、'))
const groupByDay = list => {
  const days = new Map()
  for (const x of list) days.set(x.on, [...(days.get(x.on) ?? []), x.name])
  return [...days].sort((a, b) => a[0].localeCompare(b[0])).map(([on, names]) => `${on}：${few(names)}`).join('；')
}

/** 把"工具与环境"写成摘要里的一节，给复盘的模型看。 */
export function renderToolbox(tb) {
  if (!tb) return ''
  const order = ['look', 'change', 'run', 'verify', 'delegate', 'ask', 'plan', 'memory', 'deliver', 'extend']
  const out = ['## 工具与环境（由本机日志算出）']
  for (const cap of order) {
    const c = tb.caps[cap]
    if (!c) continue
    const tools = Object.entries(c.tools).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join('、')
    out.push(`- ${CAPABILITY_LABELS[cap]}：${c.calls} 次，出现在 ${c.sessions} 段会话${c.errors ? `，报错 ${c.errors} 次` : ''}（${tools}）`)
  }
  if (tb.unknown.length) out.push(`- 未归类：${tb.unknown.map(u => `${u.name}×${u.calls}${u.desc ? `（清单里的说明：${u.desc}）` : ''}`).join('；')}`)
  if (tb.appeared.length) out.push(`- 这段时间里新出现在工具清单上的：${groupByDay(tb.appeared)}`)
  if (tb.gone.length) out.push(`- 这段时间之后不再出现在工具清单上的（括号前是最后见到的日期）：${groupByDay(tb.gone)}`)
  if (tb.idle.length) out.push(`- 清单上有、这段时间没有调用过的：${few(tb.idle, 12)}`)
  if (tb.plugins.length) out.push(`- 日志里留下名字的插件：${tb.plugins.join('、')}`)
  if (tb.skills.length) out.push(`- 调用过的 Skill：${tb.skills.join('、')}`)
  out.push('- 每个工具属于哪个插件：日志里没有这一项，一律写"未明"，不要猜。')
  out.push('- 工具清单为什么变（装卸插件、DSH 升级、会话类型不同），日志里看不出；只说明环境变了，不要把它写成用户的变化。')
  out.push('')
  return out.join('\n')
}

export const citationId = id => String(id).replace(/^session-/i, '').slice(0, 8)

export function render(real, label, skipped, userClip, aiClip, perSession, note, auto, toolboxText = '') {
  const out = [
    `# DSH 复盘摘要 · ${label}`,
    '',
    `> 共 ${real.length} 段有用户亲手输入的会话；另有 ${auto} 段没有用户输入（自动或子 Agent），只计数。`,
    note ? `> ${note}` : '',
    '> 包含用户亲手写的话和 AI 可见回复。邮箱、电话、密钥已在本地替换。长消息已截断。出处沿用各行末尾的坐标。',
    Object.keys(skipped).length ? `> 跳过的日志：${JSON.stringify(skipped)}` : '',
    '',
  ]
  if (toolboxText) out.push(toolboxText)
  for (const s of real.sort((a, b) => a.created - b.created)) {
    const tools = Object.entries(s.tools).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}×${v}`).join('、') || '无'
    out.push(
      `## ${fmtTime(s.created)} · ${s.project} · ${citationId(s.id)}`,
      `- 模型：${[...s.models].join('、') || '未记录'}；审批：${[...s.approval].join('、') || '未记录'}；沙箱：${[...s.sandbox].join('、') || '未记录'}`,
      `- 轮次 ${s.turns}，用户中止 ${s.aborts} 次；工具：${tools}；工具报错 ${s.toolErrors}；搜索来源 ${s.sources} 条；交出成品 ${s.deliverables}；改动工作区 ${s.changes} 次；子 Agent ${s.subagents}`,
    )
    const items = [...s.user.map(u => ({ ...u, who: '用户' })), ...s.ai.map(a => ({ ...a, who: 'AI' }))].sort((a, b) => a.seq - b.seq)
    const keep = items.length > perSession
      ? [...items.slice(0, Math.ceil(perSession / 2)), null, ...items.slice(items.length - Math.floor(perSession / 2))]
      : items
    for (const it of keep) {
      if (!it) { out.push(`- ……（中间略去 ${items.length - perSession} 条）`); continue }
      out.push(`- ${it.who}（#${it.seq}）：${clip(it.text.replace(/\s+/g, ' '), it.who === '用户' ? userClip : aiClip)} · ${dayOf(it.time || s.created)} · ${redact(s.project)} · ${citationId(s.id)} #${it.seq}`)
    }
    out.push('')
  }
  return out.join('\n')
}

/**
 * 生成摘要。
 * @param {{since?: number, until?: number, label?: string, maxChars?: number}} options
 *   since / until 是毫秒时间戳；since = 0 表示从最早的记录开始。
 * @returns {{text: string, stats: {sessions: number, withUserInput: number, userMessages: number, used: number, earliest: string}}}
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
  const user = lines.filter(line => /^- 用户（#\d+）/.test(line) && /[a-f0-9]{8}\s*#\d/i.test(line))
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

export function buildDigest({ since = 0, until = Date.now(), label = '', maxChars = 60000 } = {}) {
  const skipped = {}
  // 工具名册要看全部历史，所以这里读全部日志，再按范围筛
  const { all, inRange: sessions } = readDshRange(since, until, skipped)
  return buildDigestFromSessions({ all, sessions, skipped, since, until, label, maxChars })
}

/** 读取版本：逐条上报进度并让出事件循环，其余整理逻辑与 buildDigest 完全相同。 */
export async function buildDigestAsync({ since = 0, until = Date.now(), label = '', maxChars = 60000, onProgress = () => {}, signal = null } = {}) {
  const skipped = {}
  const { all, inRange: sessions, total } = await readDshRangeAsync(since, until, skipped, { onProgress, signal })
  onProgress({ phase: 'digesting', done: total, total })
  await new Promise(resolve => setImmediate(resolve))
  return buildDigestFromSessions({ all, sessions, skipped, since, until, label, maxChars })
}

function buildDigestFromSessions({ all, sessions, skipped, since, until, label, maxChars }) {
  const toolbox = buildToolbox(all, sessions, since, until)
  const toolboxText = renderToolbox(toolbox).split('\n').map(line => line.slice(0, 220)).join('\n')
  const real = sessions.filter(s => s.user.length > 0).sort((a, b) => a.created - b.created)
  const auto = sessions.length - real.length
  const signals = summarizeAiSignals(real, Math.floor(maxChars * .28), (session, item, who, value) =>
    `- ${who}：${value} · ${dayOf(item.time || session.created)} · ${redact(session.project)} · ${citationId(session.id)} #${item.seq}`, redact)
  const baseBudget = maxChars - (signals.text ? signals.text.length + 2 : 0)
  const tiers = [[400, 300, 40], [250, 150, 30], [160, 100, 20], [100, 60, 12], [80, 40, 8]]
  let text = ''
  let used = real
  for (const [u, a, n] of tiers) {
    text = render(real, label, skipped, u, a, n, '', auto, toolboxText)
    if (text.length <= baseBudget) break
  }
  if (text.length > baseBudget) {
    // 会话太多时，沿时间均匀抽取，让前后各段都有代表，而不是只看到开头
    const [u, a, n] = tiers[tiers.length - 1]
    for (let k = 2; k <= real.length; k++) {
      used = real.filter((_, idx) => idx % k === 0)
      const note = `会话太多，沿时间均匀抽取了 ${used.length} 段（共 ${real.length} 段）。`
      text = render(used, label, skipped, u, a, n, note, auto, toolboxText)
      if (text.length <= baseBudget) break
    }
  }
  if (text.length > baseBudget) {
    text = text.slice(0, baseBudget + 1)
    text = text.slice(0, Math.max(0, text.lastIndexOf('\n')))
  }
  const domains = buildDomainDigests(text, signals.text, maxChars)
  if (signals.text) text += '\n\n' + signals.text
  const sampledSessions = new Set([...used, ...signals.sessions]).size
  const first = real.length ? new Date(real[0].created) : null
  const pad = n => String(n).padStart(2, '0')

  // 本地无模型计算分享数据：24 小时、12 个月、每日计数、十二时辰、首尾原话与项目统计
  const rhythm = new Array(12).fill(0)
  const hours_24 = new Array(24).fill(0)
  const monthly_intensity = new Array(12).fill(0)
  const daily_counts = Object.create(null)
  const dailyHourlyRaw = new Map()
  const dayEventsRaw = []
  const projectMap = new Map()
  const activeDatesSet = new Set()
  const projectsSet = new Set()
  const allTools = Object.create(null)
  let totalToolCalls = 0
  let maxTurns = 0
  let totalAborts = 0
  let totalDeliverables = 0
  let totalChanges = 0
  let userChars = 0
  let aiChars = 0
  const allModels = new Set()
  let earliestMs = 0
  let latestMs = 0
  let lateAnchor = null
  let maxTurnAnchor = null
  let lateAnchorAny = null
  let maxTurnAnchorAny = null
  let firstUserQuote = null
  let lastUserQuote = null
  let firstUserTs = Infinity
  let lastUserTs = -1

  const NOISE_RE = /(?:model-selection probe passed|isolated workdir passed|\bprobe passed\b|\bsmoke[- ]?test\b|\bhealth[- ]?check\b|\bcanary[- ]?test\b|\bmock\s*dns\b|198\.18\.\d|\bR\d{1,2}\s*(?:修订验证|验证第一轮|两轮都守着)|\bH\d+\s+isolated\b|\bJ\d+\s+首次交付|首次交付正常|本轮.*验证第一轮)/i
  const NOISE_SHORT = /^(?:ok|okay|ping|pong|test|pass|passed|hello|hi|好的|测试|收到|通过|正常)[.!。！]?$/i
  const isNoiseText = txt => {
    const t = String(txt || '').trim()
    if (!t) return false
    return NOISE_RE.test(t) || (t.length <= 16 && NOISE_SHORT.test(t))
  }
  const isNoiseSession = s => {
    const users = Array.isArray(s.user) ? s.user : []
    if (!users.length) return true
    if (users.every(u => isNoiseText(u.text))) return true
    if (users.length <= 2 && users.some(u => NOISE_RE.test(String(u.text || '')))) return true
    return false
  }

  for (const s of sessions) {
    const noise = isNoiseSession(s)
    const pts = s.userTimestamps?.length ? s.userTimestamps : (s.created ? [s.created] : [])
    const sDates = new Set()
    for (const ts of pts) {
      const d = new Date(ts)
      if (!Number.isFinite(d.getTime())) continue
      const h = d.getHours()
      const dk = dayOf(ts)
      hours_24[h]++
      monthly_intensity[d.getMonth()]++
      daily_counts[dk] = (daily_counts[dk] || 0) + 1
      let arr24 = dailyHourlyRaw.get(dk)
      if (!arr24) { arr24 = new Array(24).fill(0); dailyHourlyRaw.set(dk, arr24) }
      arr24[h]++
      rhythm[Math.floor(((h + 1) % 24) / 2)]++
      activeDatesSet.add(dk)
      sDates.add(dk)
      if (!earliestMs || ts < earliestMs) earliestMs = ts
      if (!latestMs || ts > latestMs) latestMs = ts
    }
    for (const u of (s.user || [])) {
      const ut = String(u.text || '')
      userChars += ut.length
      if (!noise && ut.length >= 6) {
        const uts = Number.isFinite(u.time) && u.time > 0 ? u.time : s.created
        if (uts > 0) {
          const entry = { date: fmtTime(uts), text: ut.slice(0, 120), where: `${dayOf(uts)} · ${redact(s.project)} · ${citationId(s.id)} #${u.seq}` }
          if (uts < firstUserTs) { firstUserTs = uts; firstUserQuote = entry }
          if (uts > lastUserTs) { lastUserTs = uts; lastUserQuote = entry }
        }
      }
    }
    for (const a of (s.ai || [])) aiChars += String(a.text || '').length

    const turns = s.turns || s.user.length || 0
    if (turns > maxTurns) maxTurns = turns
    totalAborts += (s.aborts || 0)
    totalDeliverables += (s.deliverables || 0)
    totalChanges += (s.changes || 0)
    if (s.models) s.models.forEach(m => allModels.add(m))
    const proj = String(s.project || '').trim()
    if (proj && !['?', '未知项目', '未命名项目'].includes(proj)) {
      projectsSet.add(proj)
      let ps = projectMap.get(proj)
      if (!ps) { ps = { name: proj, sessions: 0, noiseSessions: 0, userMessages: 0, turns: 0, activeDates: new Set(), firstDate: '', lastDate: '' }; projectMap.set(proj, ps) }
      ps.sessions++
      if (noise) ps.noiseSessions++
      ps.userMessages += (s.user?.length || 0)
      ps.turns += turns
      for (const dk of sDates) {
        ps.activeDates.add(dk)
        if (!ps.firstDate || dk < ps.firstDate) ps.firstDate = dk
        if (!ps.lastDate || dk > ps.lastDate) ps.lastDate = dk
      }
    }
    if (s.tools) {
      Object.entries(s.tools).forEach(([k, v]) => {
        allTools[k] = (allTools[k] || 0) + v
        totalToolCalls += v
      })
    }
    if (s.user.length > 0) {
      const anchorTs = s.ended || (pts.length ? Math.max(...pts) : s.created)
      if (anchorTs > 0) {
        const dA = new Date(anchorTs)
        dayEventsRaw.push({
          ts: anchorTs,
          time: `${pad(dA.getHours())}:${pad(dA.getMinutes())}`,
          hour: dA.getHours(),
          minute: dA.getMinutes(),
          turns,
          project: proj && proj !== '?' ? proj : '',
          isNoise: noise,
          preview: String(s.user[0]?.text || '').slice(0, 48),
        })
        const ah = dA.getHours()
        const cand = { ts: anchorTs, time: fmtTime(anchorTs), turns, sessionId: s.id }
        if (ah >= 0 && ah < 5) {
          if (!lateAnchorAny || anchorTs > lateAnchorAny.ts) lateAnchorAny = cand
          if (!noise && (!lateAnchor || anchorTs > lateAnchor.ts)) lateAnchor = cand
        }
        if (!maxTurnAnchorAny || turns > maxTurnAnchorAny.turns || (turns === maxTurnAnchorAny.turns && anchorTs > maxTurnAnchorAny.ts)) maxTurnAnchorAny = cand
        if (!noise && (!maxTurnAnchor || turns > maxTurnAnchor.turns || (turns === maxTurnAnchor.turns && anchorTs > maxTurnAnchor.ts))) maxTurnAnchor = cand
      }
    }
  }
  const topTools = Object.entries(allTools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k)
  const capOrder = ['look', 'change', 'run', 'verify', 'delegate', 'ask', 'plan', 'memory', 'deliver', 'extend', 'unknown']
  const totalCapCalls = capOrder.reduce((sum, cap) => sum + (toolbox.caps[cap]?.calls || 0), 0)
  const topCapabilities = capOrder.map(cap => {
    const calls = toolbox.caps[cap]?.calls || 0
    return {
      id: cap,
      label: CAPABILITY_LABELS[cap] || cap,
      calls,
      share_pct: totalCapCalls > 0 ? Math.round((calls / totalCapCalls) * 100) : 0,
    }
  }).filter(x => x.calls > 0).sort((a, b) => b.calls - a.calls).slice(0, 3)

  const activeDates = [...activeDatesSet].sort()
  let longestStreak = activeDates.length ? 1 : 0
  let curStreak = 1
  for (let i = 1; i < activeDates.length; i++) {
    const diff = Math.round((Date.parse(activeDates[i] + 'T00:00:00Z') - Date.parse(activeDates[i - 1] + 'T00:00:00Z')) / 86400_000)
    if (diff === 1) { curStreak++; if (curStreak > longestStreak) longestStreak = curStreak }
    else curStreak = 1
  }
  let peak_window = ''
  if (hours_24.some(v => v > 0)) {
    let bestH = 0, bestSum = -1
    for (let h = 0; h < 24; h++) {
      const sum = hours_24[h] + hours_24[(h + 1) % 24]
      if (sum > bestSum) { bestSum = sum; bestH = h }
    }
    peak_window = `${pad(bestH)}:00 – ${pad((bestH + 2) % 24)}:00`
  }
  const chosenAnchor = lateAnchor || maxTurnAnchor || lateAnchorAny || maxTurnAnchorAny
  const anchor_moment = chosenAnchor ? { time: chosenAnchor.time, turns: chosenAnchor.turns, sessionId: chosenAnchor.sessionId } : null
  const startBound = since > 0 ? since : earliestMs
  const endBound = until > 0 ? until : latestMs
  const range_start = startBound > 0 ? dayOf(startBound) : (activeDates[0] || '')
  const range_end = endBound > 0 ? dayOf(endBound) : (activeDates[activeDates.length - 1] || '')
  const daysSpan = startBound > 0 && endBound >= startBound
    ? Math.max(1, Math.round((Date.parse(range_end + 'T00:00:00Z') - Date.parse(range_start + 'T00:00:00Z')) / 86400_000) + 1)
    : activeDates.length

  const daily_hourly = daysSpan <= 21 && dailyHourlyRaw.size
    ? Object.fromEntries([...dailyHourlyRaw.entries()].sort((a, b) => a[0].localeCompare(b[0])))
    : null
  const day_events = daysSpan <= 2 && dayEventsRaw.length
    ? dayEventsRaw.filter(e => !e.isNoise).concat(dayEventsRaw.every(e => e.isNoise) ? dayEventsRaw : []).sort((a, b) => a.ts - b.ts).slice(0, 16)
    : null
  const projectStats = [...projectMap.values()]
    .map(p => ({
      name: p.name,
      sessions: p.sessions,
      activeDays: p.activeDates.size,
      userMessages: p.userMessages,
      turns: p.turns,
      firstDate: p.firstDate,
      lastDate: p.lastDate,
      isNoise: p.noiseSessions >= p.sessions,
    }))
    .sort((a, b) => (Number(a.isNoise) - Number(b.isNoise)) || (b.sessions * 2 + b.activeDays) - (a.sessions * 2 + a.activeDays))
    .slice(0, 12)

  const rhythmDetail = {
    hours_24,
    monthly_intensity,
    daily_counts,
    ...(daily_hourly ? { daily_hourly } : {}),
    ...(day_events?.length ? { day_events } : {}),
    range_start,
    range_end,
    shichen_12: rhythm,
    peak_window,
    anchor_moment,
  }

  const shareStats = {
    sessions: sessions.length,
    withUserInput: real.length,
    userMessages: real.reduce((n, x) => n + x.user.length, 0),
    userChars,
    aiChars,
    toolCalls: totalToolCalls,
    activeDays: activeDates.length,
    longestStreak,
    daysSpan,
    topTools,
    topCapabilities,
    modelsCount: allModels.size || 1,
    models: [...allModels],
    deliverables: totalDeliverables,
    changes: totalChanges,
    maxTurns,
    aborts: totalAborts,
    projects: [...projectsSet].sort(),
    ...(projectStats.length ? { projectStats } : {}),
    ...(firstUserQuote ? { firstUserQuote } : {}),
    ...(lastUserQuote ? { lastUserQuote } : {}),
  }

  return {
    text, domains,
    attribution: evidenceAttribution(real, 'DSH', session => citationId(session.id), event => event.seq),
    stats: {
      sessions: sessions.length, withUserInput: real.length, userMessages: real.reduce((n, x) => n + x.user.length, 0),
      used: sampledSessions, sampledSessions, aiSignalChars: signals.text.length, earliest: first ? `${first.getFullYear()}-${pad(first.getMonth() + 1)}-${pad(first.getDate())}` : '',
      shareStats,
      toolbox,
      rhythm,
      rhythmDetail,
    },
  }
}

/**
 * 根据出处标识（如 "2026-11-02 · 明明研究中心 · 9bf05e19 #1"）或 ID/序号查找上下文
 */
export function queryContext({ where = '', sessionId = '', seq = null, since = 0, until = Infinity } = {}) {
  let targetId = sessionId.trim().toLowerCase()
  let targetSeq = seq !== null ? Number(seq) : null

  if (!targetId && where) {
    const ref = /\b([0-9a-f]{8,}(?:-[0-9a-f-]+)?)\s*#(\d+)\b/i.exec(where)
    if (ref) { targetId = ref[1].toLowerCase(); targetSeq = Number(ref[2]) }
  }

  if (!targetId) return { found: false, reason: 'no-session-id' }

  targetId = targetId.replace(/^session-/, '')
  const candidates = findLogs(0).filter(({ file }) => {
    const id = basename(dirname(file)).replace(/^session-/i, '').toLowerCase()
    return targetId.length === 8 ? id.startsWith(targetId) : id === targetId
  })
  if (candidates.length > 1) return { found: false, reason: 'ambiguous-session-id' }
  const targetFile = candidates[0]?.file
  if (!targetFile) return { found: false, reason: 'file-not-found' }

  let text = ''
  try {
    text = decode(readFileSync(targetFile), targetFile.endsWith('.zstd'))
  } catch {
    return { found: false, reason: 'unreadable' }
  }

  const lines = text.split('\n').filter(Boolean)
  let header = null
  try { header = JSON.parse(lines[0]) } catch {}
  const createdAt = Number(header?.createdAt)
  if (!Number.isFinite(createdAt) || createdAt < since || createdAt > until) return { found: false, reason: 'out-of-range' }

  const allMessages = []
  for (let i = 1; i < lines.length; i++) {
    let o
    try { o = JSON.parse(lines[i]) } catch { continue }
    const d = o.data ?? {}
    const s = Number(o.seq) || i
    if (o.type === 'user/message') {
      if (d.source?.kind === 'user' || (!d.source && d.role === 'user')) {
        const txt = redact(textOf(d.content))
        if (txt) allMessages.push({ seq: s, who: '用户', text: txt })
      }
    } else if (o.type === 'assistant/message') {
      const txt = redact(textOf(d.message?.content))
      if (txt) allMessages.push({ seq: s, who: 'AI', text: txt })
    }
  }

  if (!allMessages.length) return { found: false, reason: 'no-messages' }

  let matchIndex = -1
  if (targetSeq !== null) {
    matchIndex = allMessages.findIndex(m => m.seq === targetSeq)
  }

  // 若没找到精确 seq，默认显示最贴近或前几条
  if (matchIndex < 0) {
    if (targetSeq !== null) {
      // 找 seq 最接近的
      let minDiff = Infinity
      allMessages.forEach((m, idx) => {
        const diff = Math.abs(m.seq - targetSeq)
        if (diff < minDiff) { minDiff = diff; matchIndex = idx }
      })
    } else {
      matchIndex = 0
    }
  }

  const start = Math.max(0, matchIndex - 2)
  const end = Math.min(allMessages.length, matchIndex + 3)
  const contextItems = allMessages.slice(start, end).map(item => ({
    ...item,
    isTarget: item.seq === (allMessages[matchIndex]?.seq ?? targetSeq),
  }))

  return {
    found: true,
    project: header?.cwd ? basename(header.cwd) : '未知项目',
    sessionId: header?.id || targetId,
    createdAt: header?.createdAt || 0,
    targetSeq: targetSeq ?? allMessages[matchIndex]?.seq,
    items: contextItems,
  }
}
