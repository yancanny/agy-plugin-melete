// Antigravity (agy) 专属会话日志读取与出处回溯内核
// 读取本机 Antigravity 会话日志，整理成供复盘/回顾用的摘要。纯本地运行，不联网。
// 数据源来自 ~/.gemini/antigravity/brain/*/transcript.jsonl
// 只取用户亲手写的话（source = USER_EXPLICIT），过滤系统追加的 ADDITIONAL_METADATA；
// 邮箱、电话、密钥一类的敏感字符串在本地替换脱敏。

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function sessionsRoot() {
  return process.env.ANTIGRAVITY_HOME
    ? join(process.env.ANTIGRAVITY_HOME, 'brain')
    : join(homedir(), '.gemini', 'antigravity', 'brain')
}

export function redact(s) {
  if (typeof s !== 'string') return ''
  return s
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
  try {
    entries = readdirSync(root)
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
          const fst = statSync(f)
          if (fst.mtimeMs >= since) {
            out.push({ file: f, id: sessId, mtime: fst.mtimeMs })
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
export function readSession(file, sessId = 'unknown', skipped = {}) {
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
    tools: {},
    toolCalls: 0,
    toolErrors: 0,
    turns: 0,
    models: new Set(['antigravity-gemini']),
  }

  for (let i = 0; i < lines.length; i++) {
    let entry
    try {
      entry = JSON.parse(lines[i])
    } catch {
      continue
    }

    const t = entry.created_at ? new Date(entry.created_at).getTime() : 0
    if (t > 0) {
      if (!s.created || t < s.created) s.created = t
      if (!s.ended || t > s.ended) s.ended = t
    }

    const source = entry.source || ''
    const type = entry.type || ''

    if (source === 'USER_EXPLICIT' || type === 'USER_INPUT') {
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
      if (entry.content) {
        s.ai.push({
          step: entry.step_index ?? i,
          text: String(entry.content).trim(),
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
    } else if (type === 'TOOL_RESULT' || entry.status === 'ERROR') {
      if (entry.status === 'ERROR') s.toolErrors++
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
export function buildDigest({ since = 0, until = Date.now(), label = '选定范围', maxChars = 60000 } = {}) {
  const logs = findLogs(since)
  const skipped = {}
  const sessions = []

  for (const item of logs) {
    const s = readSession(item.file, item.id, skipped)
    if (!s) continue
    if (until && s.created && s.created > until) continue
    sessions.push(s)
  }

  const stats = {
    totalSessions: sessions.length,
    withUserInput: sessions.filter(s => s.user.length > 0).length,
    totalTurns: sessions.reduce((acc, s) => acc + s.turns, 0),
    totalToolCalls: sessions.reduce((acc, s) => acc + s.toolCalls, 0),
    toolUsage: {},
    earliest: null,
    latest: null,
    rhythm: { morning: 0, afternoon: 0, evening: 0, night: 0 },
    shareStats: {
      daysCount: Math.max(1, Math.round((until - (since || until)) / 86400000)),
      sessionsCount: sessions.length,
      turnsCount: sessions.reduce((acc, s) => acc + s.turns, 0),
      modelsCount: 1,
    },
  }

  for (const s of sessions) {
    for (const [tool, cnt] of Object.entries(s.tools)) {
      stats.toolUsage[tool] = (stats.toolUsage[tool] ?? 0) + cnt
    }
    for (const u of s.user) {
      if (!u.time) continue
      const hr = new Date(u.time).getHours()
      if (hr >= 6 && hr < 12) stats.rhythm.morning++
      else if (hr >= 12 && hr < 18) stats.rhythm.afternoon++
      else if (hr >= 18 && hr < 23) stats.rhythm.evening++
      else stats.rhythm.night++
    }
    if (s.created) {
      const dStr = new Date(s.created).toISOString().slice(0, 10)
      if (!stats.earliest || dStr < stats.earliest) stats.earliest = dStr
      if (!stats.latest || dStr > stats.latest) stats.latest = dStr
    }
  }

  const lines = [
    `# Antigravity 协作摘要（${label}）`,
    `涵盖会话数：${stats.totalSessions} 段，总轮次：${stats.totalTurns} 次，工具调用：${stats.totalToolCalls} 次`,
    '',
    '## 工具调用分布',
    Object.entries(stats.toolUsage)
      .sort((a, b) => b[1] - a[1])
      .map(([tool, cnt]) => `- ${tool}: ${cnt} 次`)
      .join('\n') || '- 暂无工具调用',
    '',
    '## 对话切片与真实样本（用于提炼镜子与出处）',
  ]

  let curLen = lines.join('\n').length
  for (const s of sessions) {
    if (curLen >= maxChars) break
    const sDate = s.created ? new Date(s.created).toISOString().slice(0, 10) : '未知日期'
    const shortId = s.id.slice(0, 8)
    const header = `### 会话 ${shortId} (${sDate})`
    lines.push(header)
    curLen += header.length

    for (let i = 0; i < Math.min(s.user.length, 3); i++) {
      const u = s.user[i]
      const cleanU = clip(redact(u.text), 160)
      const uLine = `- [用户 #${u.step}] 「${cleanU}」 · ${sDate} · 会话 ${shortId} #${u.step}`
      lines.push(uLine)
      curLen += uLine.length

      const aiReply = s.ai.find(a => a.step > u.step)
      if (aiReply) {
        const cleanAi = clip(redact(aiReply.text), 180)
        const aLine = `  ↳ [AI #${aiReply.step}] 「${cleanAi}」`
        lines.push(aLine)
        curLen += aLine.length
      }
      if (curLen >= maxChars) break
    }
    lines.push('')
  }

  return { text: lines.join('\n'), stats }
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
