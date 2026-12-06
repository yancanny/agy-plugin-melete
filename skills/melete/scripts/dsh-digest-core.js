// Melete 共享日志读取与出处回溯内核（独立 Skill 可携带，不依赖平台插件）
// 读取本机 DSH 会话日志，整理成供复盘/回顾用的摘要。纯本地运行，不联网。
// 只取用户亲手写的话（source.kind = user），不取系统、Skill 目录或插件注入的内容；
// 邮箱、电话、密钥一类的敏感字符串在本地替换脱敏。

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

const KNOWN_VERSIONS = new Set([0, 4])

export function sessionsRoot() {
  return join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'sessions')
}

function decode(buf, compressed) {
  if (!compressed) return buf.toString('utf8')
  // 多段 zstd 帧首尾相接：按帧头 28 B5 2F FD 切开，逐段解压
  const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
  const starts = []
  for (let i = buf.indexOf(magic); i !== -1; i = buf.indexOf(magic, i + 1)) starts.push(i)
  const parts = []
  let pending = null
  for (let k = 0; k < starts.length; k++) {
    const chunk = buf.subarray(starts[k], k + 1 < starts.length ? starts[k + 1] : buf.length)
    const tryBuf = pending ? Buffer.concat([pending, chunk]) : chunk
    try {
      parts.push(zstdDecompressSync(tryBuf).toString('utf8'))
      pending = null
    } catch {
      pending = tryBuf
    }
  }
  return parts.join('')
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
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[邮箱]')
    .replace(/\b(sk|pk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{10,}/g, '[密钥]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[长串]')
    .replace(/(?<!\d)(\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g, '[电话]')
    .replace(/\s+/g, ' ')
    .trim()
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}……` : s)

export function findLogs(since) {
  const root = sessionsRoot()
  const out = []
  if (!existsSync(root)) return out
  for (const proj of readdirSync(root)) {
    const p = join(root, proj)
    if (!statSync(p).isDirectory()) continue
    for (const sess of readdirSync(p)) {
      const s = join(p, sess)
      if (!statSync(s).isDirectory()) continue
      let best = null
      for (const f of readdirSync(s)) {
        const m = /^session(?:\.v(\d+))?\.jsonl(\.zstd)?$/.exec(f)
        if (!m) continue
        const v = m[1] ? Number(m[1]) : 0
        if (!best || v > best.version) best = { file: join(s, f), version: v }
      }
      if (best && statSync(best.file).mtimeMs >= since) out.push(best)
    }
  }
  return out
}

export function readSession(file, skipped) {
  const bump = key => { skipped[key] = (skipped[key] ?? 0) + 1 }
  let text
  try {
    text = decode(readFileSync(file), file.endsWith('.zstd'))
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
  const s = {
    id: String(header.id), project: basename(String(header.cwd ?? '')) || '?', created: Number(header.createdAt) || 0,
    version: header.version, user: [], ai: [], tools: {}, toolErrors: 0, sources: 0, aborts: 0, turns: 0,
    models: new Set(), approval: new Set(), sandbox: new Set(), deliverables: 0, changes: 0, subagents: 0,
    depth: Number(header.delegationDepth) || 0, available: new Map(), plugins: new Set(), skills: new Set(),
    toolErrorsBy: {}, callNames: new Map(), failures: [],
  }
  for (let i = 1; i < lines.length; i++) {
    let o
    try { o = JSON.parse(lines[i]) } catch { continue }
    const d = o.data ?? {}
    const seq = Number(o.seq) || i
    const pluginEvent = /^plugin:([^/]+)\//.exec(String(o.type))
    if (pluginEvent) s.plugins.add(pluginEvent[1])
    switch (o.type) {
      case 'user/message':
        if (d.source?.kind === 'plugin' && typeof d.source.plugin === 'string') s.plugins.add(d.source.plugin)
        if (d.source?.kind === 'user' || (!d.source && d.role === 'user')) {
          const txt = redact(textOf(d.content))
          if (txt) s.user.push({ seq, text: txt })
        }
        break
      case 'assistant/message': {
        const txt = redact(textOf(d.message?.content))
        if (txt) s.ai.push({ seq, text: txt })
        break
      }
      case 'tool/call':
        if (d.name) {
          s.tools[d.name] = (s.tools[d.name] ?? 0) + 1
          if (d.callId) s.callNames.set(String(d.callId), d.name)
          if (d.name === 'skill') {
            try {
              const a = JSON.parse(d.arguments || '{}')
              if (typeof a.name === 'string' && a.name.length <= 80) s.skills.add(a.name)
            } catch { /* 参数读不出来就不记 */ }
          }
        }
        break
      case 'request/header':
        for (const tool of (Array.isArray(d.header?.tools) ? d.header.tools : [])) {
          if (tool && typeof tool.name === 'string') s.available.set(tool.name, typeof tool.description === 'string' ? tool.description : '')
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
      case 'request/context': if (d.model) s.models.add(`${d.provider ?? ''}/${d.model}`); break
      case 'approval/policy': if (d.policy) s.approval.add(String(d.policy)); break
      case 'sandbox/mode': if (d.mode) s.sandbox.add(String(d.mode)); break
      case 'deliverables/presented': s.deliverables += Array.isArray(d.files) ? d.files.length : 1; break
      case 'workspace/changes': s.changes++; break
      case 'subagent/descriptor': s.subagents++; break
    }
  }
  return s
}

const fmtTime = ms => {
  const d = new Date(ms)
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}


// ---------- 工具与环境：按"做法"归类，环境从日志里的工具清单推断 ----------
// 做法对照表：左边是做法的编号，右边是属于它的工具名。没列进来的工具一律算"未归类"，不猜。
export const CAPABILITIES = {
  look: ['read', 'grep', 'glob', 'read_image', 'read_browser', 'job_output', 'job_list', 'list_agents', 'list_bots', 'list_models', 'team_task_list', 'team_task_get'],
  change: ['write', 'edit'],
  run: ['bash', 'job_kill', 'load_workspace_dependencies'],
  verify: ['web_search', 'web_fetch'],
  delegate: ['subagent', 'spawn_teammate', 'wait_agent', 'send_message', 'message_bot', 'create_bot', 'team_task_create', 'team_task_update'],
  ask: ['ask_user', 'ask_user_question'],
  plan: ['todo_write', 'create_goal', 'update_goal', 'get_goal'],
  memory: ['remember', 'recall', 'session_search'],
  deliver: ['present'],
  extend: ['skill', 'plugin_manager'],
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
  const calls = {}
  const errors = {}
  const plugins = new Set()
  const skills = new Set()
  const available = new Set()
  for (const s of inRange) {
    const seen = new Set()
    for (const [name, n] of Object.entries(s.tools)) {
      const cap = capabilityOf(name)
      const c = (caps[cap] ??= { calls: 0, sessions: 0, errors: 0, tools: {} })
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
      out.push(`- ${it.who}（#${it.seq}）：${clip(it.text.replace(/\s+/g, ' '), it.who === '用户' ? userClip : aiClip)} · ${dayOf(s.created)} · ${redact(s.project)} · ${citationId(s.id)} #${it.seq}`)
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
  const scene = lines.filter(line => /^#{1,3} |^- 模型|^- 轮次/.test(line))
  const paired = lines.filter(line => /[a-f0-9]{8}\s*#\d/i.test(line))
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
    H: compact([base, signals]),
    A: compact([signals, ...paired.filter(line => /AI|纠|停|核|错|stop|error/i.test(line)), ...scene, ...user]),
    S: compact([...external, ...paired, ...scene]),
    I: compact(user),
  }
}

export function buildDigest({ since = 0, until = Date.now(), label = '', maxChars = 60000 } = {}) {
  const skipped = {}
  // 工具名册要看全部历史，所以这里读全部日志，再按范围筛
  const all = findLogs(0).map(l => readSession(l.file, skipped)).filter(Boolean)
  const sessions = all.filter(s => s.created >= since && s.created <= until)
  const toolbox = buildToolbox(all, sessions, since, until)
  const toolboxText = renderToolbox(toolbox).split('\n').map(line => line.slice(0, 220)).join('\n')
  const real = sessions.filter(s => s.user.length > 0).sort((a, b) => a.created - b.created)
  const auto = sessions.length - real.length
  const signals = summarizeAiSignals(real, Math.floor(maxChars * .28), (session, item, who, value) =>
    `- ${who}：${value} · ${dayOf(session.created)} · ${redact(session.project)} · ${citationId(session.id)} #${item.seq}`, redact)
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

  // 本地无模型计算分享数据：十二时辰与统计指标
  const rhythm = new Array(12).fill(0)
  const allTools = {}
  let totalToolCalls = 0
  let maxTurns = 0
  let totalAborts = 0
  let totalDeliverables = 0
  let totalChanges = 0
  const allModels = new Set()

  for (const s of sessions) {
    if (s.created) {
      const h = new Date(s.created).getHours()
      const shichen = Math.floor(((h + 1) % 24) / 2)
      rhythm[shichen]++
    }
    if ((s.turns || 0) > maxTurns) maxTurns = s.turns
    totalAborts += (s.aborts || 0)
    totalDeliverables += (s.deliverables || 0)
    totalChanges += (s.changes || 0)
    if (s.models) s.models.forEach(m => allModels.add(m))
    if (s.tools) {
      Object.entries(s.tools).forEach(([k, v]) => {
        allTools[k] = (allTools[k] || 0) + v
        totalToolCalls += v
      })
    }
  }
  const topTools = Object.entries(allTools).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k)

  const shareStats = {
    sessions: sessions.length,
    withUserInput: real.length,
    userMessages: real.reduce((n, x) => n + x.user.length, 0),
    toolCalls: totalToolCalls,
    topTools,
    modelsCount: allModels.size || 1,
    models: [...allModels],
    deliverables: totalDeliverables,
    changes: totalChanges,
    maxTurns,
    aborts: totalAborts,
  }

  return {
    text, domains,
    stats: {
      sessions: sessions.length, withUserInput: real.length, userMessages: real.reduce((n, x) => n + x.user.length, 0),
      used: sampledSessions, sampledSessions, aiSignalChars: signals.text.length, earliest: first ? `${first.getFullYear()}-${pad(first.getMonth() + 1)}-${pad(first.getDate())}` : '',
      shareStats,
      toolbox,
      rhythm,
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
