// License notice: Author-owned code from v0.4.0 is MITNC-1.0 (see LICENSE); prior contributions co-authored by Clever530 (c74b7a5) remain Apache-2.0 (see LICENSE-APACHE-2.0 & NOTICE) with subsequent modifications noted per Apache-2.0 §4(b).
import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { buildDigestAsync, redact } from './agy-digest-core.js'
import { extractJson, loadLens, reviewMaxims, toMarkdown } from './review.js'

import { formatFailureDetail, runReviewStages } from './review-stages.js'
import { buildCoverMeta, formatDateInTimeZone, yearInTimeZone } from './free-review.mjs'

// The Antigravity SDK runs this checkpoint on-device. The agent has no tools
// and receives only the already-scoped digest over stdin.
const INFER = `
import asyncio, json, sys
from google.antigravity import Agent, LiteRTAgentConfig
from google.antigravity.hooks.policy import deny

async def run():
    data = json.load(sys.stdin)
    config = LiteRTAgentConfig(model_path=sys.argv[1], tools=[], policies=[deny("*")],
                              mcp_servers=[], subagents=[], workspaces=[],
                              system_instructions=data["system"])
    async with Agent(config) as agent:
        result = await agent.chat(data["user"])
        async for chunk in result:
            print(chunk, end="", flush=True)

asyncio.run(run())
`

export function antigravityLocalModel({
  checkpoint = process.env.MELETE_LITERT_MODEL || join(homedir(), '.litert-lm', 'models', 'gemma4-26b', 'model.litertlm'),
  python = process.env.MELETE_LITERT_PYTHON || '/usr/bin/python3',
} = {}) {
  function run(code, input, timeout = 8000, signal = null) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        return
      }
      const child = spawn(python, ['-I', '-c', code, checkpoint], { stdio: ['pipe', 'pipe', 'ignore'] })
      let settled = false
      const settle = (fn, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        fn(value)
      }
      const onAbort = () => {
        child.kill('SIGKILL')
        settle(reject, Object.assign(new Error('aborted'), { name: 'AbortError' }))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        settle(reject, Object.assign(new Error('model-timeout'), { diagCode: 'model-timeout' }))
      }, timeout)
      let output = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', chunk => {
        output += chunk
        if (output.length > 500000) child.kill('SIGKILL')
      })
      child.stdin.on('error', () => {})
      child.on('error', () => {
        settle(reject, Object.assign(new Error('local-model-unavailable'), { diagCode: 'local-model-unavailable' }))
      })
      child.on('close', status => {
        if (status === 0) settle(resolve, output)
        else settle(reject, Object.assign(new Error('local-model-failed'), { diagCode: 'local-model-failed' }))
      })
      child.stdin.end(input)
    })
  }

  return {
    async available() {
      if (!isAbsolute(checkpoint) || !checkpoint.endsWith('.litertlm') || !isAbsolute(python)) return false
      try {
        if (!(await stat(checkpoint)).isFile()) return false
        await run('from google.antigravity import LiteRTAgentConfig; from google.antigravity.hooks.policy import deny; import litert_lm')
        return true
      } catch {
        return false
      }
    },
    label: basename(dirname(checkpoint)),
    complete: (prompt, options) => run(INFER, JSON.stringify(prompt), 8 * 60 * 1000, options?.signal),
  }
}

const day = date => [
  date.getFullYear(),
  String(date.getMonth() + 1).padStart(2, '0'),
  String(date.getDate()).padStart(2, '0'),
].join('-')

function parseLocalDay(value, endOfDay = false) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
  const date = new Date(value + (endOfDay ? 'T23:59:59.999' : 'T00:00:00'))
  return Number.isFinite(date.getTime()) && day(date) === value ? date.getTime() : NaN
}

export function reviewRange(input, now = new Date()) {
  if (!input || typeof input !== 'object') return null
  const curYear = now.getFullYear()
  const isJanFeb = now.getMonth() < 2
  if (input.kind === 'all') return { since: 0, until: now.getTime(), kind: 'all', recentRange: null }
  if (input.kind === 'days' && [7, 30, 90, 365].includes(input.days)) {
    const start = new Date(now)
    start.setDate(start.getDate() - input.days + 1)
    return { since: start.setHours(0, 0, 0, 0), until: now.getTime(), kind: 'days', recentRange: null }
  }
  if (input.kind === 'year' && Number.isInteger(input.year) && input.year >= 2020 && input.year <= curYear) {
    const includeRecent = Boolean(input.includeRecentYtd && isJanFeb && input.year === curYear - 1)
    return {
      since: parseLocalDay(input.year + '-01-01'),
      until: Math.min(now.getTime(), parseLocalDay(input.year + '-12-31', true)),
      kind: 'year',
      year: input.year,
      recentRange: includeRecent ? {
        kind: 'recent_ytd',
        year: curYear,
        since: parseLocalDay(curYear + '-01-01'),
        until: now.getTime(),
        label: `${curYear} 年以来近况`,
      } : null,
    }
  }
  if (input.kind !== 'custom') return null
  const since = parseLocalDay(input.from)
  const until = Math.min(now.getTime(), parseLocalDay(input.to, true))
  return Number.isFinite(since) && Number.isFinite(until) && since <= until
    ? { since, until, kind: 'custom', recentRange: null }
    : null
}

export function createLocalReviews({ store, model = antigravityLocalModel(), digest = buildDigestAsync }) {
  const job = { state: 'idle', error: '', detail: '', reviewId: '', reading: null, stages: null, conversationIds: [] }
  let active = false
  let runSeq = 0
  let activeRunId = 0
  let currentController = null

  async function run(range, input, ticket, runId, controller) {
    const isActive = () => runId === activeRunId && !controller.signal.aborted
    let currentStage = 'reading'
    let readingBase = 0
    const reportReading = ({ phase = 'reading', done = 0, total = 0 } = {}) => {
      if (!isActive()) return
      job.reading = phase === 'scanning'
        ? { phase, done: readingBase, total: readingBase }
        : { phase, done: readingBase + done, total: readingBase + total }
    }
    try {
      const lang = ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt'].includes(input.lang) ? input.lang : 'en'
      const savedSettings = await store.readSettings()
      const enabled = typeof input.highlightsAndMaxims === 'boolean' ? input.highlightsAndMaxims : savedSettings.highlightsAndMaxims !== false
      const freeReviewEnabled = typeof input.freeReview === 'boolean' ? input.freeReview : savedSettings.enableFreeReview !== false
      const memorySpaceEnabled = typeof input.memorySpace === 'boolean' ? input.memorySpace : savedSettings.enableMemorySpace !== false
      const aiLetterEnabled = typeof input.aiLetter === 'boolean' ? input.aiLetter : savedSettings.enableAiLetter !== false
      if (!isActive()) return
      const intention = typeof input.intention === 'string' ? input.intention.trim().slice(0, 500) : ''
      const end = day(new Date(range.until))
      const data = await digest({ ...range, cloud: Boolean(ticket), ...(ticket ? { maxChars: 6000 } : {}), label: range.since ? day(new Date(range.since)) + ' ~ ' + end : '全部记录', onProgress: reportReading, signal: controller.signal })
      if (!isActive()) return
      if (!data.stats.withUserInput) throw new Error('no-records')
      if (data.stats.sampledSessions === 0) throw new Error('no-records')
      let recentData = null
      if (range.recentRange) {
        readingBase = job.reading?.total || 0
        recentData = await digest({ since: range.recentRange.since, until: range.recentRange.until, cloud: false, maxChars: 6000, label: range.recentRange.label, onProgress: reportReading, signal: controller.signal })
      }
      if (!isActive()) return
      const recentUpdate = range.recentRange ? (() => {
        const rStart = day(new Date(range.recentRange.since))
        const rEnd = day(new Date(range.recentRange.until))
        const rs = recentData?.stats || {}
        const count = Number(rs.withUserInput || 0)
        const msgs = Number(rs.userMessages || 0)
        const isZh = String(lang || 'zh').startsWith('zh')
        return {
          year: range.recentRange.year,
          isolated: true,
          range: `${rStart} ~ ${rEnd}`,
          stats: {
            sessions: Number(rs.sessions || 0),
            withUserInput: count,
            userMessages: msgs,
            earliest: rs.earliest || null,
            latest: rs.latest || null,
          },
          summary: count > 0
            ? (isZh
              ? `${range.recentRange.year} 年以来（${rStart} 至 ${rEnd}）共记录 ${count} 段含用户发言的对话（${msgs} 条发言）。该段近况独立统计，不计入 ${range.year} 主年度判断。`
              : `Since ${rStart} through ${rEnd}, ${count} sessions (${msgs} messages) were recorded in ${range.recentRange.year}. Kept separate from the ${range.year} annual review.`)
            : (isZh
              ? `${range.recentRange.year} 年以来（${rStart} 至 ${rEnd}）暂未发现含用户发言的记录。`
              : `No user sessions recorded yet in ${range.recentRange.year} (${rStart} to ${rEnd}).`),
        }
      })() : null
      const lens = loadLens()
      if (!isActive()) return
      job.stats = data.stats
      currentStage = 'writing'
      job.state = 'writing'
      job.reading = null
      job.stages = { H: 'queued', A: 'queued', S: 'queued', I: 'queued', ...(memorySpaceEnabled ? { memory: 'queued' } : {}), summary: 'queued', ...(aiLetterEnabled ? { letter: 'queued' } : {}), ...(freeReviewEnabled ? { free: 'queued' } : {}) }
      let nextTicket = ticket
      const now = new Date()
      const id = now.toISOString().replace(/[:.]/g, '-') + '-' + randomBytes(3).toString('hex')
      const { body, completions, freeReviewSource } = await runReviewStages({
        lens: lens.text, digest: data, intention: ticket ? redact(intention) : intention, lang, enabled, includeMemorySpace: memorySpaceEnabled, includeFreeReview: freeReviewEnabled, includeAiLetter: aiLetterEnabled, freeReviewSeed: id, rangeLabel: range.since ? day(new Date(range.since)) + ' ~ ' + end : '全部记录',
        freeReviewMode: input.freeReviewMode ?? savedSettings.freeReviewMode,
        recentForms: Array.isArray(savedSettings.lastFreeForms) ? savedSettings.lastFreeForms : [],
        writerIdentity: {
          displayName: model.label || '',
          modelId: ticket ? '' : (model.label || ''),
          provider: ticket ? '' : 'litert-local',
          host: 'Antigravity',
          basis: ticket ? 'platform-only' : (model.label ? 'host-selected' : 'platform-only'),
        },
        onFreeForms: nextForms => { void store.saveSettings({ lastFreeForms: nextForms }).catch(() => {}) },
        signal: controller.signal,
        parse: extractJson, maximBank: enabled ? reviewMaxims(lang) : [],
        progress: (done, total) => { if (isActive()) job.progress = { done, total } },
        onStage: (stage, state) => { if (isActive() && job.stages) job.stages[stage] = state },
        complete: async prompt => {
          if (!isActive()) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
          if (!ticket) return model.complete(prompt, { signal: controller.signal })
          const current = nextTicket || model.dispatch()
          nextTicket = null
          const result = model.complete(prompt, current, { signal: controller.signal })
          if (isActive()) job.ticket = current
          try { return await result } finally { if (job.ticket === current) delete job.ticket }
        },
      })
      if (!isActive()) return
      const by = completions.at(-1)?.model || model.label
      const measured = completions.map(completion => completion?.usage).filter(Boolean)
      const conversationIds = ticket ? [...new Set(completions
        .map(completion => completion?.conversationId)
        .filter(id => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)))] : []
      const nativeUsage = measured.length ? {
        input: measured.reduce((sum, value) => sum + value.input, 0),
        output: measured.reduce((sum, value) => sum + value.output, 0),
        cached: measured.reduce((sum, value) => sum + (value.cached || 0), 0),
        calls: measured.length,
        totalCalls: completions.length,
      } : null
      const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || '' } catch { return '' } })()
      const rangeStr = (range.since ? day(new Date(range.since)) : data.stats.earliest || end) + ' ~ ' + end
      const createdDateLocal = formatDateInTimeZone(now, tz)
      const createdYearLocal = yearInTimeZone(now, tz)
      const coverInfo = buildCoverMeta({ meta: { rangeKind: range.kind, year: range.year ?? null, days: input?.range?.kind === 'days' ? input.range.days : null, range: rangeStr, rangeBounds: { since: range.since, until: range.until }, createdAt: now.toISOString(), timezone: tz, createdDateLocal, createdYearLocal } }, lang)
      const review = {
        ...body,
        ...(recentUpdate ? { recentUpdate } : {}),
        meta: {
          format: 1, id, createdAt: now.toISOString(), timezone: tz, createdDateLocal, createdYearLocal, coverDate: coverInfo.subtitleDate,
          by, lang, sources: ['antigravity'],
          lens: 'melete-official' + '@' + lens.version, rangeKind: range.kind,
          year: range.year ?? null, days: input?.range?.kind === 'days' ? input.range.days : null,
          range: rangeStr,
          rangeBounds: { since: range.since, until: range.until },
          ...(nativeUsage ? { nativeUsage } : {}), generation: { stages: 2, highlightsAndMaxims: enabled, freeReview: freeReviewEnabled, ...(freeReviewSource ? { freeReviewSource } : {}) },
          intention, stats: data.stats, shareStats: data.stats.shareStats, rhythm: data.stats.shareRhythm || data.stats.rhythm,
          rhythmDetail: data.stats.rhythmDetail ?? null, toolbox: data.stats.toolbox ?? null,
        },
      }
      if (!isActive()) return
      currentStage = 'saving'
      job.state = 'saving'
      try {
        await store.saveReview(review, toMarkdown(review))
      } finally {
        if (!isActive()) await store.deleteReview(id).catch(() => {})
      }
      if (!isActive()) return
      Object.assign(job, { state: 'done', reviewId: id, detail: '', reading: null, stages: null, conversationIds })
    } catch (error) {
      if (!isActive()) return
      const safeErrors = ['no-records', 'empty-review', 'model-timeout', 'local-model-failed', 'cloud-model-failed', 'cloud-start-failed', 'cloud-hook-unavailable', 'bad-output']
      const code = safeErrors.includes(error?.message) ? error.message : 'review-failed'
      const noDetail = ['no-records', 'empty-review'].includes(code)
      const detail = noDetail ? '' : formatFailureDetail(error, { stage: currentStage })
      Object.assign(job, { state: 'error', error: code, detail, reading: null, stages: null, conversationIds: [] })
    } finally {
      if (runId === activeRunId) {
        active = false
        currentController = null
      }
    }
  }

  return {
    status: async () => ({ available: await model.available(), model: model.label, kind: model.kind || 'local' }),
    job: () => ({ ...job }),
    complete: prompt => model.complete(prompt),
    cancel() {
      if (!['reading', 'writing', 'saving'].includes(job.state)) {
        return { status: 409, error: 'not-running' }
      }
      activeRunId = ++runSeq
      const controller = currentController
      currentController = null
      active = false
      delete job.ticket
      controller?.abort()
      Object.assign(job, { state: 'cancelled', error: '', detail: '', reviewId: '', reading: null, stages: null, conversationIds: [] })
      return { status: 200, ok: true }
    },
    async start(input) {
      const range = reviewRange(input?.range)
      if (!range) return { status: 400, error: 'bad-range' }
      if (active) return { status: 409, error: 'busy' }
      active = true
      let ready = false
      try {
        ready = await model.available()
      } catch {}
      if (!ready) {
        active = false
        return { status: 503, error: 'local-model-unavailable' }
      }
      const runId = ++runSeq
      activeRunId = runId
      const controller = new AbortController()
      currentController = controller
      Object.assign(job, { state: 'reading', runId, error: '', detail: '', reviewId: '', stats: null, progress: null, reading: null, stages: null, conversationIds: [] })
      const ticket = model.dispatch?.()
      setImmediate(() => { void run(range, input, ticket, runId, controller) })
      return { status: 202, ticket, runId }
    },
  }
}
