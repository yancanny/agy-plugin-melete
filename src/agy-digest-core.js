// Antigravity (agy) 专属会话日志读取与出处回溯内核
// 读取本机 Antigravity 会话日志，整理成供复盘/回顾用的摘要。纯本地运行，不联网。
// 数据源来自 ~/.gemini/antigravity/brain/*/transcript.jsonl
// 只取用户亲手写的话（source = USER_EXPLICIT），过滤系统追加的 ADDITIONAL_METADATA；
// 邮箱、电话、密钥一类的敏感字符串在本地替换脱敏。

import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'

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
  if (!existsSync(root)) return out

  let entries = []
  let realRoot
  try {
    realRoot = realpathSync(root)
    entries = readdirSync(realRoot)
  } catch {
    return out
  }

  for (const sessId of entries) {
    const sessDir = join(root, sessId)
    let st
    try {
      st = statSync(sessDir)
    } catch {
      continue
    }
    if (!st.isDirectory()) continue

    // 优先检查常见路径：brain/<id>/.system_generated/logs/transcript.jsonl 或直接 brain/<id>/transcript.jsonl
    const candidates = [
      join(sessDir, '.system_generated', 'logs', 'transcript.jsonl'),
      join(sessDir, 'transcript.jsonl'),
      join(sessDir, 'transcript_full.jsonl'),
    ]

    for (const f of candidates) {
      if (existsSync(f)) {
        try {
          const realFile = realpathSync(f)
          if (!realFile.startsWith(realRoot + sep)) continue
          const fst = statSync(realFile)
          if (fst.isFile() && fst.mtimeMs >= since) {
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
export function readSession(file, sessId = 'unknown', skipped = {}, range) {
  const bump = key => { skipped[key] = (skipped[key] ?? 0) + 1 }
  let raw
  try {
    raw = readFileSync(file, 'utf8')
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
    created: 0,
    ended: 0,
    user: [],
    ai: [],
    tools: Object.create(null),
    toolCalls: 0,
    toolErrors: 0,
    failures: [],
    turns: 0,
    models: new Set(),
  }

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

    const t = entry.created_at ? new Date(entry.created_at).getTime() : 0
    if (range && (!t || t < range.since || t > range.until)) continue
    if (t > 0) {
      if (!s.created || t < s.created) s.created = t
      if (!s.ended || t > s.ended) s.ended = t
    }

    if (source === 'USER_EXPLICIT' || (!source && type === 'USER_INPUT')) {
      const cleanText = extractUserRequest(entry.content || '')
      if (cleanText) {
        s.turns++
        s.user.push({
          step: entry.step_index ?? i,
          text: cleanText,
          time: t,
        })
      }
    } else if (source === 'MODEL' || type === 'PLANNER_RESPONSE') {
      if (type === 'PLANNER_RESPONSE' && typeof entry.model === 'string' && entry.model.trim()) s.models.add(entry.model.trim())
      if (typeof entry.content === 'string' && (!range?.cloud || type === 'PLANNER_RESPONSE')) {
        s.ai.push({
          step: entry.step_index ?? i,
          text: entry.content.trim(),
          time: t,
        })
      }

      if (Array.isArray(entry.tool_calls)) {
        for (const tc of entry.tool_calls) {
          const name = tc?.name || 'unknown_tool'
          s.tools[name] = (s.tools[name] ?? 0) + 1
          s.toolCalls++
        }
      }
    }
    if (['ERROR', 'FAILED', 'ABORTED', 'CANCELLED'].includes(String(entry.status || '').toUpperCase()) ||
        (type === 'TOOL_RESULT' && entry.error)) {
      s.toolErrors++
      s.failures.push({ step: entry.step_index ?? i, time: t, text: '工具报错或任务中止' })
    }
  }

  if (s.user.length === 0 && s.ai.length === 0) {
    bump('no-conversation')
    return null
  }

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

export function buildDigest({ since = 0, until = Date.now(), label = '选定范围', maxChars = 60000, cloud = false } = {}) {
  const logs = findLogs()
  const skipped = {}
  const sessions = []

  for (const item of logs) {
    if (cloud && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.id)) continue
    const s = readSession(item.file, item.id, skipped, { since, until, cloud })
    if (!s) continue
    if (cloud && !s.user.length) continue
    if (until && s.created && s.created > until) continue
    sessions.push(s)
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
    shareStats: {
      sessionsCount: sessions.length,
      turnsCount: sessions.reduce((acc, s) => acc + s.turns, 0),
      sessions: sessions.filter(s => s.user.length > 0).length,
      userMessages: sessions.reduce((acc, s) => acc + s.turns, 0),
      toolCalls: sessions.reduce((acc, s) => acc + s.toolCalls, 0),
    },
  }
  const localDate = time => {
    const date = new Date(time)
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
      .map(value => String(value).padStart(2, '0')).join('-')
  }

  const observedModels = new Set()
  for (const s of sessions) {
    for (const model of s.models) observedModels.add(model)
    for (const [tool, cnt] of Object.entries(s.tools)) {
      stats.toolUsage[tool] = (stats.toolUsage[tool] ?? 0) + cnt
    }
    for (const u of s.user) {
      if (!u.time) continue
      const hr = new Date(u.time).getHours()
      stats.shareRhythm[Math.floor(((hr + 1) % 24) / 2)]++
      if (hr >= 6 && hr < 12) stats.rhythm.morning++
      else if (hr >= 12 && hr < 18) stats.rhythm.afternoon++
      else if (hr >= 18 && hr < 23) stats.rhythm.evening++
      else stats.rhythm.night++
    }
    if (s.created) {
      const from = localDate(s.created)
      const to = localDate(s.ended || s.created)
      if (!stats.earliest || from < stats.earliest) stats.earliest = from
      if (!stats.latest || to > stats.latest) stats.latest = to
    }
  }
  const firstDay = since ? localDate(since) : stats.earliest
  if (firstDay) {
    stats.shareStats.daysCount = Math.round((Date.parse(localDate(until)) - Date.parse(firstDay)) / 86400000) + 1
  }
  if (observedModels.size) stats.shareStats.modelsCount = observedModels.size

  const lines = [
    `# Antigravity 协作摘要（${label}）`,
    `范围内有用户输入的会话：${stats.withUserInput} 段，总轮次：${stats.totalTurns} 次，工具调用：${stats.totalToolCalls} 次`,
    '',
    ...(!cloud ? [
      '## 工具调用分布',
      Object.entries(stats.toolUsage)
        .sort((a, b) => b[1] - a[1])
        .map(([tool, cnt]) => `- ${tool}: ${cnt} 次`)
        .join('\n') || '- 暂无工具调用',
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
  return { text: signals.text ? base + '\n\n' + signals.text : base, domains, stats }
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
