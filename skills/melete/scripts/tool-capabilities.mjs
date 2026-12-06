// Melete 跨平台工具做法分类、节律统计与项目名平滑替换共用模块（纯本地运行，零依赖）

export const CAPABILITIES = {
  look: [
    'read', 'read_file', 'Read', 'view_file', 'view_file_outline', 'view_code_item',
    'grep', 'grep_search', 'Grep', 'glob', 'find_by_name', 'Glob', 'list_dir', 'LS',
    'read_image', 'read_browser', 'job_output', 'job_list', 'list_agents', 'list_bots',
    'list_models', 'team_task_list', 'team_task_get', 'list_resources', 'read_resource',
    'search_files',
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
    'message_bot', 'create_bot', 'team_task_create', 'team_task_update',
    'swarm', 'run_workflow',
  ],
  ask: [
    'ask_user', 'ask_user_question', 'AskUserQuestion', 'ask_question', 'request_user_input',
  ],
  plan: [
    'todo_write', 'TodoWrite', 'update_plan', 'update_steps', 'update_focus',
    'exit_plan_mode', 'create_goal', 'update_goal', 'get_goal', 'schedule',
  ],
  memory: [
    'remember', 'recall', 'session_search',
  ],
  deliver: [
    'present', 'notify_user',
  ],
  extend: [
    'skill', 'Skill', 'plugin_manager', 'call_mcp_tool', 'search_marketplace',
    'list_plugin_accounts',
  ],
}

export const CAPABILITY_ORDER = [
  'look', 'change', 'run', 'verify', 'delegate', 'ask', 'plan', 'memory', 'deliver', 'extend',
]

export const CAPABILITY_LABELS = {
  look: '查看',
  change: '改动',
  run: '执行',
  verify: '求证',
  delegate: '分派',
  ask: '询问',
  plan: '计划',
  memory: '记忆',
  deliver: '交付',
  extend: '扩展',
  unknown: '未归类',
}

export const CAPABILITY_LABELS_EN = {
  look: 'Look',
  change: 'Change',
  run: 'Run',
  verify: 'Verify',
  delegate: 'Delegate',
  ask: 'Ask',
  plan: 'Plan',
  memory: 'Memory',
  deliver: 'Deliver',
  extend: 'Extend',
  unknown: 'Unclassified',
}

const CAP_OF = new Map(
  Object.entries(CAPABILITIES).flatMap(([cap, names]) => names.map(name => [name, cap])),
)

export function capabilityOf(name) {
  return CAP_OF.get(name) ?? 'unknown'
}

const dayOf = ms => {
  const d = new Date(ms)
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const fmtDateTime = ms => {
  const d = new Date(ms)
  const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function longestConsecutiveDays(dateStrings) {
  const sorted = [...new Set(dateStrings)].filter(Boolean).sort()
  if (!sorted.length) return 0
  let best = 1
  let cur = 1
  for (let i = 1; i < sorted.length; i++) {
    const prev = Date.parse(sorted[i - 1] + 'T00:00:00Z')
    const next = Date.parse(sorted[i] + 'T00:00:00Z')
    if (Math.round((next - prev) / 86400_000) === 1) {
      cur++
      if (cur > best) best = cur
    } else {
      cur = 1
    }
  }
  return best
}

export function peakHourWindow(hours24) {
  if (!Array.isArray(hours24) || hours24.length !== 24 || !hours24.some(v => v > 0)) return ''
  let bestStart = 0
  let bestSum = -1
  for (let h = 0; h < 24; h++) {
    const sum = (hours24[h] || 0) + (hours24[(h + 1) % 24] || 0)
    if (sum > bestSum) {
      bestSum = sum
      bestStart = h
    }
  }
  const pad = n => String(n).padStart(2, '0')
  const end = (bestStart + 2) % 24
  return `${pad(bestStart)}:00 – ${pad(end)}:00`
}

export function computeToolbox(sessions, { allSessions = null, since = 0, until = Date.now(), provider = 'unknown' } = {}) {
  const rosterSource = Array.isArray(allSessions) ? allSessions : sessions
  const tops = rosterSource
    .filter(s => (s.depth || 0) === 0 && s.available && s.available.size > 0 && (s.created || 0) > 0)
    .sort((a, b) => a.created - b.created)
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

  for (const s of sessions) {
    const seen = new Set()
    for (const [name, count] of Object.entries(s.tools || {})) {
      const cap = capabilityOf(name)
      const entry = (caps[cap] ??= { calls: 0, sessions: 0, errors: 0, tools: Object.create(null) })
      entry.calls += count
      entry.tools[name] = (entry.tools[name] ?? 0) + count
      if (!seen.has(cap)) {
        entry.sessions++
        seen.add(cap)
      }
      calls[name] = (calls[name] ?? 0) + count
    }
    for (const [name, errCount] of Object.entries(s.toolErrorsBy || {})) {
      errors[name] = (errors[name] ?? 0) + errCount
      const entry = caps[capabilityOf(name)]
      if (entry) entry.errors += errCount
    }
    if (s.plugins) s.plugins.forEach(p => plugins.add(p))
    if (s.skills) s.skills.forEach(k => skills.add(k))
    if ((s.depth || 0) === 0 && s.available) {
      for (const name of s.available.keys()) available.add(name)
    }
  }

  const firstTop = tops.length ? tops[0].created : 0
  const later = ms => tops.filter(s => s.created > ms).length
  const appeared = []
  const gone = []
  for (const [name, r] of roster) {
    if (r.first >= since && r.first <= until && r.first > firstTop) appeared.push({ name, on: dayOf(r.first) })
    if (r.last >= since && r.last <= until && later(r.last) >= 2) gone.push({ name, on: dayOf(r.last) })
  }
  const byName = (a, b) => a.name.localeCompare(b.name)
  const unknown = Object.keys(caps.unknown?.tools ?? {}).sort().map(name => ({
    name,
    calls: caps.unknown.tools[name],
    desc: (roster.get(name)?.desc ?? '').replace(/\s+/g, ' ').slice(0, 80),
  }))

  return {
    v: 1,
    caps,
    unknown,
    errors,
    appeared: appeared.sort(byName),
    gone: gone.sort(byName),
    idle: [...available].filter(n => !calls[n]).sort(),
    availableCount: available.size || Object.keys(calls).length,
    plugins: [...plugins].sort(),
    skills: [...skills].sort(),
    provider,
  }
}

const IGNORED_PROJECTS = new Set(['', '?', '未知项目', '未命名项目', 'unknown'])

export function computeRhythmAndStats(sessions, { since = 0, until = Date.now(), provider = 'unknown', allSessions = null } = {}) {
  const hours_24 = new Array(24).fill(0)
  const monthly_intensity = new Array(12).fill(0)
  const shichen_12 = new Array(12).fill(0)
  const activeDatesSet = new Set()
  const allTools = Object.create(null)
  const allModels = new Set()
  const projectsSet = new Set()

  let totalToolCalls = 0
  let maxTurns = 0
  let totalAborts = 0
  let totalDeliverables = 0
  let totalChanges = 0
  let userMessages = 0
  let withUserInput = 0
  let earliestMs = 0
  let latestMs = 0

  let lateAnchor = null
  let maxTurnAnchor = null

  for (const s of sessions) {
    const userList = Array.isArray(s.user) ? s.user : []
    const hasUser = userList.length > 0
    if (hasUser) withUserInput++
    userMessages += userList.length

    const timestamps = Array.isArray(s.userTimestamps) && s.userTimestamps.length
      ? s.userTimestamps
      : userList.map(u => u.time).filter(t => Number.isFinite(t) && t > 0)

    const fallbackTs = Number(s.created) || 0
    const points = timestamps.length ? timestamps : (fallbackTs > 0 ? [fallbackTs] : [])
    for (const ts of points) {
      const d = new Date(ts)
      if (!Number.isFinite(d.getTime())) continue
      const h = d.getHours()
      const m = d.getMonth()
      hours_24[h]++
      monthly_intensity[m]++
      shichen_12[Math.floor(((h + 1) % 24) / 2)]++
      activeDatesSet.add(dayOf(ts))
      if (!earliestMs || ts < earliestMs) earliestMs = ts
      if (!latestMs || ts > latestMs) latestMs = ts
    }

    const sessionTurns = Number(s.turns) || userList.length || 0
    if (sessionTurns > maxTurns) maxTurns = sessionTurns
    totalAborts += Number(s.aborts) || 0
    totalDeliverables += Number(s.deliverables) || 0
    totalChanges += Number(s.changes) || 0
    if (s.models) s.models.forEach(m => m && allModels.add(m))
    const proj = String(s.project || '').trim()
    if (proj && !IGNORED_PROJECTS.has(proj)) projectsSet.add(proj)

    for (const [tool, cnt] of Object.entries(s.tools || {})) {
      allTools[tool] = (allTools[tool] || 0) + cnt
      totalToolCalls += cnt
    }

    if (hasUser) {
      const anchorTs = Number(s.ended) || (points.length ? Math.max(...points) : fallbackTs)
      if (anchorTs > 0) {
        const h = new Date(anchorTs).getHours()
        if (h >= 0 && h < 5) {
          if (!lateAnchor || anchorTs > lateAnchor.ts) {
            lateAnchor = { ts: anchorTs, time: fmtDateTime(anchorTs), turns: sessionTurns, sessionId: String(s.id || '') }
          }
        }
        if (!maxTurnAnchor || sessionTurns > maxTurnAnchor.turns || (sessionTurns === maxTurnAnchor.turns && anchorTs > maxTurnAnchor.ts)) {
          maxTurnAnchor = { ts: anchorTs, time: fmtDateTime(anchorTs), turns: sessionTurns, sessionId: String(s.id || '') }
        }
      }
    }
  }

  const chosenAnchor = lateAnchor || maxTurnAnchor
  const anchor_moment = chosenAnchor
    ? { time: chosenAnchor.time, turns: chosenAnchor.turns, sessionId: chosenAnchor.sessionId }
    : null

  const toolbox = computeToolbox(sessions, { allSessions, since, until, provider })
  const totalCapCalls = CAPABILITY_ORDER.reduce((sum, cap) => sum + (toolbox.caps[cap]?.calls || 0), 0) +
    (toolbox.caps.unknown?.calls || 0)

  const topCapabilities = [...CAPABILITY_ORDER, 'unknown']
    .map(cap => {
      const calls = toolbox.caps[cap]?.calls || 0
      return {
        id: cap,
        label: CAPABILITY_LABELS[cap] || cap,
        calls,
        share_pct: totalCapCalls > 0 ? Math.round((calls / totalCapCalls) * 100) : 0,
      }
    })
    .filter(item => item.calls > 0)
    .sort((a, b) => b.calls - a.calls)
    .slice(0, 3)

  const topTools = Object.entries(allTools)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name]) => name)

  const activeDates = [...activeDatesSet].sort()
  const activeDays = activeDates.length
  const longestStreak = longestConsecutiveDays(activeDates)
  const startBound = since > 0 ? since : earliestMs
  const endBound = until > 0 ? until : latestMs
  const daysSpan = startBound > 0 && endBound >= startBound
    ? Math.max(1, Math.round((Date.parse(dayOf(endBound) + 'T00:00:00Z') - Date.parse(dayOf(startBound) + 'T00:00:00Z')) / 86400_000) + 1)
    : activeDays

  const rhythmDetail = {
    hours_24,
    monthly_intensity,
    shichen_12,
    peak_window: peakHourWindow(hours_24),
    anchor_moment,
  }

  const shareStats = {
    sessions: sessions.length,
    withUserInput,
    userMessages,
    toolCalls: totalToolCalls,
    activeDays,
    longestStreak,
    daysSpan,
    topTools,
    topCapabilities,
    modelsCount: allModels.size || null,
    models: [...allModels],
    deliverables: totalDeliverables,
    changes: totalChanges,
    maxTurns,
    aborts: totalAborts,
    projects: [...projectsSet].sort(),
  }

  return {
    rhythm: shichen_12,
    rhythmDetail,
    shareStats,
    toolbox,
    activeDates,
    earliest: earliestMs ? dayOf(earliestMs) : '',
    latest: latestMs ? dayOf(latestMs) : '',
  }
}

export function replaceProjectsSmoothly(text, projects = [], lang = 'zh') {
  if (typeof text !== 'string' || !text) return ''
  const isCjkPlaceholder = /^(?:zh|ja)/i.test(String(lang || 'zh'))
  const placeholder = isCjkPlaceholder ? '某项目' : 'a project'

  const uniqueProjects = [...new Set(
    [...(projects || [])].map(p => String(p || '').trim()).filter(p => p.length >= 2 && !IGNORED_PROJECTS.has(p) && p !== placeholder),
  )].sort((a, b) => b.length - a.length)

  const withKnownNames = uniqueProjects.length ? replaceKnownNames(text, uniqueProjects, placeholder) : text
  return withKnownNames.replace(/([在和与及对把从到给])(?:(?![在和与及对把从到给的了里中])\p{Script=Han}){2,10}(?:项目|工程|计划|工作区|研究中心)(?=[中里内])/gu, (_, prefix) =>
    prefix + placeholder)
}

function replaceKnownNames(text, uniqueProjects, placeholder) {
  const names = uniqueProjects.map(name => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const left = /^[A-Za-z0-9_]/.test(name) ? '(?<![A-Za-z0-9_])' : ''
    const right = /[A-Za-z0-9_]$/.test(name) ? '(?![A-Za-z0-9_])' : ''
    return left + escaped + right
  }).join('|')
  const quoted = ['「」', '“”', '""'].map(([left, right]) => left + '(?:' + names + ')' + right)
  return text.replace(new RegExp([...quoted, names].join('|'), 'gi'), placeholder)
}
