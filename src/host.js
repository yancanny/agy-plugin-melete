// License notice: Author-owned code from v0.4.0 is MITNC-1.1 (see LICENSE); prior contributions co-authored by Clever530 (c74b7a5) remain Apache-2.0 (see LICENSE-APACHE-2.0 & NOTICE) with subsequent modifications noted per Apache-2.0 §4(b).
import { createPluginUpdates } from './plugin-updates.mjs'
import { fileURLToPath } from 'node:url'
import { isStaticHtml } from './static-html.mjs'
// agy-plugin-melete 本地环回受保护宿主桥接服务
// 纯本地环回运行（127.0.0.1 / ::1），不暴露源会话记录（transcript）。
// 向已登记的 Antigravity 桌面渲染器提供本地复盘任务和报告。

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { extractJson, loadLens } from './review.js'
import { generateAiLetterForReview, generateMemorySpaceForReview } from './review-stages.js'
import { buildAiLetterInput } from './ai-letter.js'
import { buildMemoryInputFromReview, sanitizeMemoryEdits } from './memory-space.js'
import { deriveParticipantsFromAttribution } from './free-review.mjs'
import { createLocalReviews } from './local-review.js'
import { SAFE_ID, createStore, resolveDataRoot, revealInFinder } from './store.js'
import { contextForReview, exportReviewHtml } from './report-actions.js'

export const name = 'agy-plugin-melete'
const PLUGIN_DIR = fileURLToPath(new URL('../', import.meta.url))
const updates = createPluginUpdates(fileURLToPath(new URL('../', import.meta.url)), 'github')
const VERSION = updates.version
const RELEASE = '2026.12.23 · Mneme Pro'
const EDITION = 'Mneme Pro'
const CHANGELOG_LANGS = ['en', 'zh', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt']

export function readChangelogs(rootDir = PLUGIN_DIR) {
  const map = {}
  try {
    const enFile = join(rootDir, 'CHANGELOG.md')
    if (existsSync(enFile)) map.en = readFileSync(enFile, 'utf8').trim()
  } catch {}
  for (const code of CHANGELOG_LANGS) {
    try {
      const file = join(rootDir, 'changelog', `${code}.md`)
      if (existsSync(file)) map[code] = readFileSync(file, 'utf8').trim()
    } catch {}
  }
  return map
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1'])
const LOOPBACK_HOSTNAME_RE = /^(127\.0\.0\.1|localhost|\[::1\])$/i

function isLoopbackBindHost(host) {
  return LOOPBACK_HOSTS.has(host)
}

function normalizeLoopbackOrigin(origin) {
  let u
  try {
    u = new URL(String(origin))
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return null
  return u.origin
}

function isValidHostHeader(hostHeader, boundPort) {
  if (typeof hostHeader !== 'string' || !hostHeader.trim()) return false
  const raw = hostHeader.trim()
  const bracketMatch = /^(\[::1\])(?::(\d+))?$/.exec(raw)
  let hostname = ''
  let port = ''
  if (bracketMatch) {
    hostname = bracketMatch[1]
    port = bracketMatch[2] || ''
  } else {
    const colonIdx = raw.lastIndexOf(':')
    if (colonIdx > -1) {
      hostname = raw.slice(0, colonIdx)
      port = raw.slice(colonIdx + 1)
      if (!/^\d+$/.test(port)) return false
    } else {
      hostname = raw
    }
  }
  if (!LOOPBACK_HOSTNAME_RE.test(hostname)) return false
  if (boundPort && port && port !== String(boundPort)) return false
  return true
}

function constantTimeTokenEquals(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || !expected) return false
  const a = Buffer.from(actual, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

function extractAuthToken(req) {
  const headerToken = req.headers['x-melete-token']
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim()
  }
  const auth = req.headers.authorization
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim()
  }
  return ''
}

function setBaseSecurityHeaders(res, allowedOrigin = '') {
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('vary', 'Origin')
  if (allowedOrigin) {
    res.setHeader('access-control-allow-origin', allowedOrigin)
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
    res.setHeader('access-control-allow-headers', 'authorization, content-type, x-melete-token')
  }
}

function sendJson(res, status, body, allowedOrigin = '') {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  setBaseSecurityHeaders(res, allowedOrigin)
  res.end(JSON.stringify(body))
}

async function readJson(req, limit = 8192) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw Object.assign(new Error('too-large'), { status: 413 })
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function createBridgeServer(options = {}) {
  const host = options.host ?? '127.0.0.1'
  if (!isLoopbackBindHost(host)) {
    throw new Error(`refusing non-loopback bind host: ${host}`)
  }

  const requestedPort = options.port ?? Number(process.env.MELETE_BRIDGE_PORT || 53160)
  const token = typeof options.token === 'string' && options.token.length >= 16
    ? options.token
    : randomBytes(32).toString('hex')

  const store = options.store ?? createStore(options.dataDir ?? resolveDataRoot(), {
    allowCustomDelete: Boolean(options.allowCustomDelete),
  })

  const nativeCloud = options.nativeCloud
  const hookToken = nativeCloud ? randomBytes(32).toString('hex') : ''
  const localReviews = createLocalReviews({ store, model: nativeCloud || options.localModel, digest: options.digest })
  const allowedOrigins = new Set()
  if (options.allowedOrigins) {
    for (const o of options.allowedOrigins) {
      const normalized = normalizeLoopbackOrigin(o)
      if (normalized) allowedOrigins.add(normalized)
    }
  }

  function allowOrigin(origin) {
    const normalized = normalizeLoopbackOrigin(origin)
    if (!normalized) {
      throw new Error(`refusing non-loopback or invalid origin: ${origin}`)
    }
    allowedOrigins.add(normalized)
    return normalized
  }

  function revokeOrigin(origin) {
    const normalized = normalizeLoopbackOrigin(origin)
    if (normalized) allowedOrigins.delete(normalized)
  }

  let boundPort = 0

  async function route(req, res) {
    if (!isValidHostHeader(req.headers.host, boundPort)) {
      return sendJson(res, 403, { error: 'forbidden-host' })
    }

    const rawOrigin = req.headers.origin
    let reflectedOrigin = ''
    if (rawOrigin !== undefined) {
      const normalized = normalizeLoopbackOrigin(rawOrigin)
      if (!normalized || !allowedOrigins.has(normalized)) {
        return sendJson(res, 403, { error: 'forbidden-origin' })
      }
      reflectedOrigin = normalized
    } else if (req.headers['sec-fetch-site'] === 'cross-site') {
      return sendJson(res, 403, { error: 'forbidden-origin' })
    }

    const method = (req.method || 'GET').toUpperCase()
    if (method === 'OPTIONS') {
      if (!reflectedOrigin) {
        return sendJson(res, 403, { error: 'forbidden-origin' })
      }
      res.statusCode = 204
      setBaseSecurityHeaders(res, reflectedOrigin)
      return res.end()
    }

    const presentedToken = extractAuthToken(req)
    if (req.url === '/melete/native-hook' && method === 'POST') {
      if (rawOrigin !== undefined || !nativeCloud || !constantTimeTokenEquals(presentedToken, hookToken)) {
        return sendJson(res, 403, { error: 'forbidden-hook' })
      }
      try {
        return sendJson(res, 200, await nativeCloud.onHook(await readJson(req)))
      } catch {
        return sendJson(res, 400, { error: 'invalid-hook' })
      }
    }
    if (!constantTimeTokenEquals(presentedToken, token)) {
      return sendJson(res, 401, { error: 'unauthorized' }, reflectedOrigin)
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${boundPort || 80}`)
    const path = url.pathname.replace(/^\/melete(?=\/|$)/, '') || '/'

    const actions = ['/review', '/review/statue', '/review/letter', '/review/memory', '/review/memory/generate', '/settings', '/cancel', '/cancel-dispatch', '/check-update', '/delete-review', '/delete-all', '/share/save', '/share/reveal', '/data/reveal', '/export/review']
    if (method === 'POST' && actions.some(action => url.pathname === '/melete' + action)) {
      if (!reflectedOrigin) return sendJson(res, 403, { error: 'forbidden-origin' })
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
        return sendJson(res, 415, { error: 'bad-content-type' }, reflectedOrigin)
      }
      let input
      try {
        input = await readJson(req, path === '/share/save' ? 12 * 1024 * 1024 : 8192)
      } catch (error) {
        return sendJson(res, error.status || 400, { error: error.status === 413 ? 'too-large' : 'invalid-json' }, reflectedOrigin)
      }
      if (path === '/cancel') {
        const result = localReviews.cancel()
        return sendJson(res, result.status, result.error ? { error: result.error } : { ok: true }, reflectedOrigin)
      }
      if (path === '/cancel-dispatch') {
        nativeCloud?.cancel(input?.ticket)
        return sendJson(res, 200, { ok: true }, reflectedOrigin)
      }
      if (path === '/check-update') {
        const mode = input?.mode
        if (mode !== 'manual' && mode !== 'auto') return sendJson(res, 400, { error: 'bad-update-mode' }, reflectedOrigin)
        if (mode === 'auto' && (await store.readSettings()).checkUpdatesOnOpen !== true) {
          return sendJson(res, 200, { status: 'disabled' }, reflectedOrigin)
        }
        return sendJson(res, 200, await updates.check(mode), reflectedOrigin)
      }
      if (path === '/settings') {
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            (input.language !== undefined && !['auto', 'zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt'].includes(input.language))) {
          return sendJson(res, 400, { error: 'bad-language' }, reflectedOrigin)
        }
        if (input.tempConversationPolicy !== undefined && !['delete', 'archive', 'keep'].includes(input.tempConversationPolicy)) {
          return sendJson(res, 400, { error: 'bad-temp-conversation-policy' }, reflectedOrigin)
        }
        try {
          return sendJson(res, 200, await store.saveSettings(input), reflectedOrigin)
        } catch {
          return sendJson(res, 500, { error: 'settings-save-failed' }, reflectedOrigin)
        }
      }
      if (path === '/delete-review' || path === '/delete-all') {
        if (input?.confirm !== 'delete') return sendJson(res, 400, { error: 'confirm-required' }, reflectedOrigin)
        if (['reading', 'writing', 'saving'].includes(localReviews.job().state)) return sendJson(res, 409, { error: 'busy' }, reflectedOrigin)
        if (path === '/delete-all') await store.deleteAll()
        else if (!await store.deleteReview(input.id)) return sendJson(res, 404, { error: 'not-found' }, reflectedOrigin)
        return sendJson(res, 200, { ok: true }, reflectedOrigin)
      }
      if (path === '/share/reveal') {
        const filename = typeof input?.filename === 'string' ? input.filename : ''
        if (!filename) {
          revealInFinder(await store.ensureShareDirectory())
          return sendJson(res, 200, { ok: true }, reflectedOrigin)
        }
        const file = await store.findShareFile(filename)
        if (!file) return sendJson(res, 404, { error: 'not-found' }, reflectedOrigin)
        revealInFinder(file)
        return sendJson(res, 200, { ok: true }, reflectedOrigin)
      }
      if (path === '/data/reveal') {
        await store.ensureShareDirectory()
        revealInFinder(store.ROOT)
        return sendJson(res, 200, { ok: true }, reflectedOrigin)
      }
      if (path === '/share/save') {
        const { filename, data, isBase64 } = input || {}
        if (typeof filename !== 'string' || typeof data !== 'string') return sendJson(res, 400, { error: 'bad-share' }, reflectedOrigin)
        const png = isBase64 === true && /\.png$/i.test(filename) && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(data)
        const html = isBase64 === false && /\.html$/i.test(filename) && /^<!doctype html>\s*<html[^>]*>\s*<head>/i.test(data)
        if (!png && !(html && isStaticHtml(data))) {
          return sendJson(res, 400, { error: 'bad-share' }, reflectedOrigin)
        }
        const offline = html ? data.replace(/<head>/i, `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`) : data
        const saved = await store.saveShareFile({ filename, data: offline, isBase64 })
        return sendJson(res, 200, { ok: true, filename, path: saved }, reflectedOrigin)
      }
      if (path === '/export/review') {
        const review = await store.readReview(input?.id)
        if (review?.format !== 'json') return sendJson(res, 404, { error: 'review-not-found' }, reflectedOrigin)
        const includeSelf = input?.includeSelf !== false
        const style = typeof input?.style === 'string' ? input.style : ''
        const rawPng = typeof input?.sculpturePng === 'string' ? input.sculpturePng : ''
        const sculpturePng = (rawPng.length <= 1600000 && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(rawPng)) ? rawPng : ''
        const filename = `Melete-Review-${input.id}.html`
        const saved = await store.saveShareFile({
          filename,
          data: exportReviewHtml(review, {
            hideProjects: Boolean(input?.hideProjects),
            showVerifiedSources: input?.showVerifiedSources === true,
            includeSelf,
            style,
            sculpturePng,
          }),
        })
        return sendJson(res, 200, { ok: true, filename, path: saved, includeSelf }, reflectedOrigin)
      }
      if (path === '/review/statue') {
        const manifestPath = join(PLUGIN_DIR, 'assets', 'sculptures', 'manifest.json')
        const ids = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')).items.map(item => item.id) : []
        if (!ids.includes(input?.statueId)) return sendJson(res, 400, { error: 'bad-statue' }, reflectedOrigin)
        const saved = await store.updateReviewStatue(input.id, input.statueId)
        return sendJson(res, saved ? 200 : 404, saved ? { ok: true, statueId: input.statueId } : { error: 'not-found' }, reflectedOrigin)
      }
      if (path === '/review/memory' && url.pathname !== '/melete/review/memory/generate') {
        const review = await store.readReview(input?.id)
        if (!review || review.format === 'markdown') return sendJson(res, 404, { error: 'not-found' }, reflectedOrigin)
        const cleanEdits = sanitizeMemoryEdits(input?.edits)
        const ok = await store.updateReviewMemoryEdits(review.meta.id, cleanEdits)
        return sendJson(res, ok ? 200 : 500, ok ? { ok: true, memoryEdits: cleanEdits } : { error: 'save-failed' }, reflectedOrigin)
      }
      if (path === '/review/letter' || path === '/review/memory/generate') {
        const review = await store.readReview(input?.id)
        if (!review || review.format === 'markdown' || review.meta?.generation?.stages !== 2) return sendJson(res, 404, { error: 'not-found' }, reflectedOrigin)
        const lang = typeof input?.lang === 'string' ? input.lang : (review.meta?.lang || 'en')
        try {
          if (path === '/review/letter') {
            const scope = input?.scope === 'public' ? 'public' : 'full'
            const rhythmStats = review.meta?.stats || review.meta?.shareStats || null
            const letterInput = buildAiLetterInput(review, { scope, rhythmStats })
            if (!letterInput.text) return sendJson(res, 400, { error: 'no-records' }, reflectedOrigin)
            const attribMap = {}
            for (const card of [...(review.ai_side?.mirrors || [])]) {
              for (const ev of (card?.evidence || [])) {
                if (ev?.identity?.model || ev?.identity?.agent) attribMap[String(ev.where || 'x')] = ev.identity
              }
            }
            const moodHint = scope === 'full'
              ? [
                ...(Array.isArray(review.self) ? review.self : []).filter(c => /^I[1-2]/i.test(String(c?.dimension || ''))).slice(0, 2).map(c => c.title || c.eventTitle || ''),
                ...(Array.isArray(review.portraitTraits) ? review.portraitTraits : []).slice(0, 2).map(t => t?.title || ''),
              ].filter(Boolean).join('；')
              : ''
            const { letter } = await generateAiLetterForReview({
              letterInput, lang, participants: deriveParticipantsFromAttribution(attribMap), rangeLabel: review.meta?.range || '',
              seed: review.meta.id, intention: review.meta?.intention || '', moodHint,
              writerIdentity: { displayName: 'Antigravity', host: 'Antigravity', basis: 'platform-only' },
              complete: prompt => localReviews.complete(prompt), parse: extractJson,
            })
            if (!letter) return sendJson(res, 502, { error: 'bad-output' }, reflectedOrigin)
            await store.updateReviewAiLetter(review.meta.id, letter)
            return sendJson(res, 200, { ok: true, aiLetter: letter }, reflectedOrigin)
          }
          const memoryInput = buildMemoryInputFromReview(review)
          if (!memoryInput.text) return sendJson(res, 400, { error: 'no-records' }, reflectedOrigin)
          const { memory } = await generateMemorySpaceForReview({
            memoryInput, lang, rangeLabel: review.meta?.range || '',
            complete: prompt => localReviews.complete(prompt), parse: (await import('./review.js')).extractJson,
          })
          if (!memory) return sendJson(res, 502, { error: 'bad-output' }, reflectedOrigin)
          await store.updateReviewMemory(review.meta.id, memory)
          return sendJson(res, 200, { ok: true, memory }, reflectedOrigin)
        } catch {
          return sendJson(res, 502, { error: 'bad-output' }, reflectedOrigin)
        }
      }
      const { status, error, ticket, runId } = await localReviews.start(input)
      return sendJson(res, status, error ? { error } : { ok: true, ticket, runId }, reflectedOrigin)
    }
    if (method !== 'GET') {
      res.setHeader('allow', 'GET, OPTIONS')
      return sendJson(res, 405, { error: 'method-not-allowed' }, reflectedOrigin)
    }

    try {
      if (path === '/state') {
        const changelogs = readChangelogs()
        let lensVersion = ''
        try { lensVersion = loadLens().version } catch {}
        return sendJson(res, 200, {
          version: VERSION,
          release: RELEASE,
          packageName: name,
          platform: process.platform,
          updateChannel: updates.channel,
          updateKey: updates.key,
          edition: EDITION,
          host: 'Antigravity',
          isolated: true,
          localModel: await localReviews.status(),
          job: localReviews.job(),
          lensVersion,
          framework: { id: 'melete-lens', name: { zh: '照见图谱', en: 'Lens', ko: '조견 도표' }, version: lensVersion },
          changelog: changelogs.en || '',
          changelogs,
          dataDir: store.ROOT,
          settings: await store.readSettings(),
          reviews: await store.listReviews(),
        }, reflectedOrigin)
      }

      if (path === '/sculptures') {
        const file = join(PLUGIN_DIR, 'assets', 'sculptures', 'manifest.json')
        if (!existsSync(file)) return sendJson(res, 200, { items: [] }, reflectedOrigin)
        return sendJson(res, 200, JSON.parse(readFileSync(file, 'utf8')), reflectedOrigin)
      }
      if (path.startsWith('/asset/sculptures/') && /^\/asset\/sculptures\/[a-z0-9-]{1,40}\.mesh\.gz$/.test(path)) {
        const file = join(PLUGIN_DIR, 'assets', path.slice('/asset/'.length))
        if (!existsSync(file)) return sendJson(res, 404, { error: 'not-found' }, reflectedOrigin)
        const buf = readFileSync(file)
        setBaseSecurityHeaders(res, reflectedOrigin)
        res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=86400' })
        return res.end(buf)
      }
      if (path === '/job') return sendJson(res, 200, localReviews.job(), reflectedOrigin)

      if (path === '/reviews') {
        return sendJson(res, 200, { reviews: await store.listReviews() }, reflectedOrigin)
      }
      if (path === '/context' && url.pathname === '/melete/context') {
        if (!reflectedOrigin) return sendJson(res, 403, { error: 'forbidden-origin' }, reflectedOrigin)
        const where = url.searchParams.get('where') || ''
        const report = await store.readReview(url.searchParams.get('id'))
        return sendJson(res, 200, report && where.length <= 1000 ? contextForReview(report, where) : { found: false }, reflectedOrigin)
      }

      if (path === '/review') {
        const id = url.searchParams.get('id') || ''
        if (!SAFE_ID.test(id) || id.includes('..') || id.includes('/') || id.includes('\\')) {
          return sendJson(res, 400, { error: 'bad-id' }, reflectedOrigin)
        }
        const review = await store.readReview(id)
        return review
          ? sendJson(res, 200, review, reflectedOrigin)
          : sendJson(res, 404, { error: 'not-found' }, reflectedOrigin)
      }

      return sendJson(res, 404, { error: 'not-found' }, reflectedOrigin)
    } catch (err) {
      if (err?.code === 'ESYMLINK') {
        return sendJson(res, 403, { error: 'symlink-not-allowed' }, reflectedOrigin)
      }
      throw err
    }
  }

  const server = createServer(async (req, res) => {
    try {
      await route(req, res)
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, err.status || 500, { error: err.message || 'internal-error' })
      }
    }
  })

  await new Promise((resolve, reject) => {
    const onError = err => {
      server.off('listening', onListening)
      reject(err)
    }
    const onListening = () => {
      server.off('error', onError)
      const addr = server.address()
      boundPort = typeof addr === 'object' && addr ? addr.port : requestedPort
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(requestedPort, host)
  })

  const url = `http://${host === '::1' ? '[::1]' : host}:${boundPort}`

  async function close() {
    await new Promise((resolve, reject) => {
      server.closeAllConnections?.()
      server.close(err => (err ? reject(err) : resolve()))
    })
  }

  return {
    server,
    port: boundPort,
    url,
    token,
    hookToken,
    allowedOrigins,
    allowOrigin,
    revokeOrigin,
    close,
  }
}

export async function startServer(port = 53160, options = {}) {
  return createBridgeServer({ ...options, port })
}
