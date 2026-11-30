// agy-plugin-melete 本地服务入口与宿主守护
// 纯本地运行，不联网。默认监听 127.0.0.1:53160（可自动顺延或配置端口）
// 提供 /melete/* 路由给前端 client.js 读写 ~/.melete 与触发复盘。

import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildDigest, queryContext } from './agy-digest-core.js'
import { buildPrompt, extractJson, loadLens, normalize, toMarkdown } from './review.js'
import { ROOT, SAFE_FILENAME, SHARES, deleteAll, deleteReview, listReviews, readReview, readSettings, revealInFinder, saveReview, saveSettings, saveShareFile, writeDiagnostics } from './store.js'

export const name = 'agy-plugin-melete'
const VERSION = '0.1.0'
const EDITION = 'Antigravity'
const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets')

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
  res.setHeader('access-control-allow-headers', 'content-type')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

async function readBody(req, limit = 10 * 1024 * 1024) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw Object.assign(new Error('body too large'), { status: 413 })
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const job = { state: 'idle', error: '', reviewId: '', startedAt: 0, stats: null, usage: null }

function parseRange(r) {
  const now = Date.now()
  if (!r || typeof r !== 'object') return { kind: 'days', days: 30, since: now - 30 * 86400000, until: now, label: '最近 30 天' }
  if (r.kind === 'all') return { kind: 'all', days: null, since: 0, until: now, label: '全部记录' }
  if (r.kind === 'year') {
    const y = Number(r.year)
    if (!Number.isInteger(y) || y < 2000 || y > 2100) return null
    const since = new Date(`${y}-01-01T00:00:00`).getTime()
    const until = Math.min(new Date(`${y}-12-31T23:59:59.999`).getTime(), now)
    return { kind: 'year', year: y, since, until, label: `${y} 年` }
  }
  if (r.kind === 'custom') {
    const ok = /^\d{4}-\d{2}-\d{2}$/
    if (!ok.test(String(r.from)) || !ok.test(String(r.to))) return null
    const since = new Date(`${r.from}T00:00:00`).getTime()
    const until = Math.min(new Date(`${r.to}T23:59:59.999`).getTime(), now)
    if (!Number.isFinite(since) || !Number.isFinite(until) || since > until) return null
    return { kind: 'custom', days: null, since, until, label: `${r.from} 至 ${r.to}` }
  }
  const n = Number(r.days)
  if (![7, 30, 90, 365].includes(n)) return null
  return { kind: 'days', days: n, since: now - n * 86400000, until: now, label: n === 365 ? '最近 1 年' : `最近 ${n} 天` }
}

const dayText = ms => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function route(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
    res.setHeader('access-control-allow-headers', 'content-type')
    return res.end()
  }

  const url = new URL(req.url, 'http://127.0.0.1')
  const path = url.pathname.replace(/^\/melete/, '') || '/'
  const method = req.method || 'GET'

  if (method === 'GET' && path === '/state') {
    let lensVersion = ''
    try { lensVersion = loadLens().version } catch {}
    return json(res, 200, {
      version: VERSION,
      edition: EDITION,
      lensVersion,
      dataDir: ROOT,
      model: 'Antigravity Gemini',
      settings: await readSettings(),
      reviews: await listReviews(),
      job,
    })
  }

  if (method === 'GET' && path === '/context') {
    const where = url.searchParams.get('where') || ''
    const session = url.searchParams.get('session') || ''
    const step = url.searchParams.get('seq') || url.searchParams.get('step')
    const result = queryContext({ where, sessionId: session, step })
    return json(res, 200, result)
  }

  if (method === 'GET' && path === '/review') {
    const review = await readReview(url.searchParams.get('id'))
    return review ? json(res, 200, review) : json(res, 404, { error: 'not-found' })
  }

  if (method === 'GET' && path === '/job') return json(res, 200, job)

  if (method === 'POST' && path === '/settings') return json(res, 200, await saveSettings(await readBody(req)))

  if (method === 'POST' && path === '/delete-review') {
    const body = await readBody(req)
    if (body.confirm !== 'delete') return json(res, 400, { error: 'confirm-required' })
    return (await deleteReview(body.id)) ? json(res, 200, { ok: true }) : json(res, 400, { error: 'bad-id' })
  }

  if (method === 'POST' && path === '/delete-all') {
    const body = await readBody(req)
    if (body.confirm !== 'delete') return json(res, 400, { error: 'confirm-required' })
    await deleteAll()
    Object.assign(job, { state: 'idle', error: '', reviewId: '', stats: null })
    return json(res, 200, { ok: true })
  }

  if (method === 'POST' && path === '/share/save') {
    const body = await readBody(req)
    const { filename, data, isBase64 } = body
    if (!filename || typeof data !== 'string') return json(res, 400, { error: 'bad-args' })
    try {
      const savedPath = await saveShareFile({ filename, data, isBase64: Boolean(isBase64) })
      return json(res, 200, { ok: true, filename, path: savedPath })
    } catch (err) {
      return json(res, 400, { error: err.message })
    }
  }

  if (method === 'POST' && path === '/share/reveal') {
    const body = await readBody(req)
    const filename = body.filename
    if (!filename || !SAFE_FILENAME.test(filename)) return json(res, 400, { error: 'bad-filename' })
    revealInFinder(join(SHARES, filename))
    return json(res, 200, { ok: true })
  }

  return json(res, 404, { error: 'not-found' })
}

export function startServer(port = 53160) {
  const server = createServer(async (req, res) => {
    try {
      await route(req, res)
    } catch (err) {
      if (!res.headersSent) {
        json(res, err.status || 500, { error: err.message })
      }
    }
  })

  return new Promise((resolve, reject) => {
    server.listen(port, '127.0.0.1', () => {
      resolve({ server, port })
    })
    server.on('error', reject)
  })
}

// 支持直接通过 node src/host.js 启动守护
if (process.argv[1] && process.argv[1].endsWith('host.js')) {
  const p = Number(process.env.MELETE_PORT) || 53160
  startServer(p).then(({ port }) => {
    console.log(`[agy-plugin-melete] Melete local host running on http://127.0.0.1:${port}`)
  }).catch(err => {
    console.error('[agy-plugin-melete] Failed to start host:', err)
  })
}
