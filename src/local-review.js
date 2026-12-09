import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { buildDigest, redact } from './agy-digest-core.js'
import { extractJson, loadLens, reviewMaxims, toMarkdown } from './review.js'

import { runReviewStages } from './review-stages.js'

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
  function run(code, input, timeout = 8000) {
    return new Promise((resolve, reject) => {
      const child = spawn(python, ['-I', '-c', code, checkpoint], { stdio: ['pipe', 'pipe', 'ignore'] })
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error('model-timeout'))
      }, timeout)
      let output = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', chunk => {
        output += chunk
        if (output.length > 500000) child.kill('SIGKILL')
      })
      child.stdin.on('error', () => {})
      child.on('error', () => {
        clearTimeout(timer)
        reject(new Error('local-model-unavailable'))
      })
      child.on('close', status => {
        clearTimeout(timer)
        if (status === 0) resolve(output)
        else reject(new Error('local-model-failed'))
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
    complete: prompt => run(INFER, JSON.stringify(prompt), 8 * 60 * 1000),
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

export function createLocalReviews({ store, model = antigravityLocalModel(), digest = buildDigest }) {
  const job = { state: 'idle' }
  let active = false

  async function run(range, input, ticket) {
    try {
      const lang = ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt'].includes(input.lang) ? input.lang : 'en'
      const enabled = typeof input.highlightsAndMaxims === 'boolean' ? input.highlightsAndMaxims : (await store.readSettings()).highlightsAndMaxims !== false
      const intention = typeof input.intention === 'string' ? input.intention.trim().slice(0, 500) : ''
      const end = day(new Date(range.until))
      const data = digest({ ...range, cloud: Boolean(ticket), ...(ticket ? { maxChars: 6000 } : {}), label: range.since ? day(new Date(range.since)) + ' ~ ' + end : '全部记录' })
      if (!data.stats.withUserInput) throw new Error('no-records')
      if (data.stats.sampledSessions === 0) throw new Error('no-records')
      const recentData = range.recentRange
        ? digest({ since: range.recentRange.since, until: range.recentRange.until, cloud: false, maxChars: 6000, label: range.recentRange.label })
        : null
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
      job.stats = data.stats
      job.state = 'writing'
      let nextTicket = ticket
      const { body, completions } = await runReviewStages({
        lens: lens.text, digest: data, intention: ticket ? redact(intention) : intention, lang, enabled,
        parse: extractJson, maximBank: enabled ? reviewMaxims(lang) : [],
        progress: (done, total) => { job.progress = { done, total } },
        complete: async prompt => {
          if (!ticket) return model.complete(prompt)
          const current = nextTicket || model.dispatch()
          nextTicket = null
          const result = model.complete(prompt, current)
          job.ticket = current
          try { return await result } finally { delete job.ticket }
        },
      })
      const by = completions.at(-1)?.model || model.label
      const measured = completions.map(completion => completion?.usage).filter(Boolean)
      const nativeUsage = measured.length ? {
        input: measured.reduce((sum, value) => sum + value.input, 0),
        output: measured.reduce((sum, value) => sum + value.output, 0),
        cached: measured.reduce((sum, value) => sum + (value.cached || 0), 0),
        calls: measured.length,
        totalCalls: completions.length,
      } : null
      const now = new Date()
      const id = now.toISOString().replace(/[:.]/g, '-') + '-' + randomBytes(3).toString('hex')
      const review = {
        ...body,
        ...(recentUpdate ? { recentUpdate } : {}),
        meta: {
          format: 1, id, createdAt: now.toISOString(), by, lang, sources: ['antigravity'],
          lens: 'melete-official' + '@' + lens.version, rangeKind: range.kind,
          range: (range.since ? day(new Date(range.since)) : data.stats.earliest || end) + ' ~ ' + end,
          rangeBounds: { since: range.since, until: range.until },
          ...(nativeUsage ? { nativeUsage } : {}), generation: { stages: 2, highlightsAndMaxims: enabled },
          intention, stats: data.stats, shareStats: data.stats.shareStats, rhythm: data.stats.shareRhythm || data.stats.rhythm,
          rhythmDetail: data.stats.rhythmDetail ?? null, toolbox: data.stats.toolbox ?? null,
        },
      }
      job.state = 'saving'
      await store.saveReview(review, toMarkdown(review))
      Object.assign(job, { state: 'done', reviewId: id })
    } catch (error) {
      const safeErrors = ['no-records', 'empty-review', 'model-timeout', 'local-model-failed', 'cloud-model-failed', 'cloud-start-failed', 'cloud-hook-unavailable', 'bad-output']
      Object.assign(job, { state: 'error', error: safeErrors.includes(error?.message) ? error.message : 'review-failed' })
    } finally {
      active = false
    }
  }

  return {
    status: async () => ({ available: await model.available(), model: model.label, kind: model.kind || 'local' }),
    job: () => ({ ...job }),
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
      Object.assign(job, { state: 'reading', error: '', reviewId: '', stats: null, progress: null })
      const ticket = model.dispatch?.()
      setImmediate(() => { void run(range, input, ticket) })
      return { status: 202, ticket }
    },
  }
}
