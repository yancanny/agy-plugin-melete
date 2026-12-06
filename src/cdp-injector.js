// 仅附加（Attach-Only）的本地 CDP 注入器。
// 不启动、不重启、不打补丁、不修改 Antigravity.app 或 Antigravity-Hans；
// 仅连接本地环回调试端口（默认 127.0.0.1:58321）以注入 Melete 侧边栏与复盘面板适配层。

import { lstat, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { installMeleteAdapter } from './renderer-adapter.js'
import { loadSharedUiSource } from './shared-ui.js'

const LOOPBACK_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

export function assertLoopbackCdpUrl(cdpUrl) {
  let u
  try {
    u = new URL(String(cdpUrl))
  } catch {
    throw new Error(`invalid CDP URL: ${cdpUrl}`)
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`refusing non-HTTP CDP protocol: ${u.protocol}`)
  }
  if (!LOOPBACK_NAMES.has(u.hostname)) {
    throw new Error(`refusing non-loopback CDP host: ${u.hostname}`)
  }
  if (!u.port) {
    throw new Error(`CDP URL must include explicit port: ${cdpUrl}`)
  }
  return u.origin
}

function assertLoopbackWsUrl(wsUrl) {
  let u
  try {
    u = new URL(String(wsUrl))
  } catch {
    throw new Error(`invalid CDP WebSocket URL: ${wsUrl}`)
  }
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') {
    throw new Error(`refusing non-WebSocket CDP protocol: ${u.protocol}`)
  }
  if (!LOOPBACK_NAMES.has(u.hostname)) {
    throw new Error(`refusing non-loopback CDP WebSocket host: ${u.hostname}`)
  }
  return u.toString()
}

const HUB_PATH_RE = /^\/(?:c\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|powertools|customizations|automations)(?:\/|$)/i

export function isDesktopRendererTarget(target) {
  if (!target || target.type !== 'page') return false
  if (typeof target.url !== 'string' || !target.url) return false

  let u
  try {
    u = new URL(target.url)
  } catch {
    return false
  }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return false
  if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return false

  const title = String(target.title || '').toLowerCase()
  const path = u.pathname.toLowerCase()
  if (title.includes('swarm') || title.includes('devtools')) return false
  if (path.includes('devtools') || path.includes('sidecar') || path.includes('swarm')) return false
  if (!title.includes('antigravity') && !HUB_PATH_RE.test(u.pathname)) return false

  return true
}

export async function discoverDesktopCdp(path = join(homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort')) {
  try {
    const file = await lstat(path)
    if (!file.isFile() || file.size > 512 || file.uid !== process.getuid()) return null
    const [port, browserPath] = (await readFile(path, 'utf8')).trim().split(/\r?\n/)
    if (!/^\d{1,5}$/.test(port) || Number(port) < 1024 || Number(port) > 65535 ||
        !/^\/devtools\/browser\/[\da-f-]+$/i.test(browserPath)) return null
    const url = `http://127.0.0.1:${port}`
    const res = await fetch(url + '/json/version', { signal: AbortSignal.timeout(1500), redirect: 'error' })
    if (!res.ok) return null
    const socket = new URL(assertLoopbackWsUrl((await res.json()).webSocketDebuggerUrl))
    if (socket.port !== port || socket.pathname !== browserPath) return null
    return url
  } catch {
    return null
  }
}

export function buildInjectionScript({ bridgeUrl, token, origin, version = '0.1.0', sharedUi = '' }) {
  const cfg = JSON.stringify({ bridgeUrl, token, version })
  const guard = JSON.stringify(origin ?? '')
  return `(() => {
    if (window !== window.top || location.origin !== ${guard}) return;
    const install = ${installMeleteAdapter.toString()};
    const mountShared = ${sharedUi || 'null'};
    const mount = () => install(window, document, { ...${cfg}, mountShared });
    if (document.body) return mount();
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  })();`
}

function openCdpSession(wsUrl, timeoutMs = 4000) {
  const safeUrl = assertLoopbackWsUrl(wsUrl)
  const WS = globalThis.WebSocket
  if (typeof WS !== 'function') {
    throw new Error('Node WebSocket API is required')
  }

  return new Promise((resolve, reject) => {
    const ws = new WS(safeUrl)
    let nextId = 1
    const pending = new Map()
    let settled = false

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        try { ws.close() } catch {}
        reject(new Error('CDP WebSocket connect timeout'))
      }
    }, timeoutMs)

    ws.addEventListener('open', () => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve({
          send(method, params = {}) {
            return new Promise((res, rej) => {
              if (ws.readyState !== WS.OPEN) {
                return rej(new Error('CDP WebSocket is not open'))
              }
              const id = nextId++
              const cmdTimer = setTimeout(() => {
                pending.delete(id)
                rej(new Error(`CDP command timeout: ${method}`))
              }, timeoutMs)
              pending.set(id, { res, rej, cmdTimer })
              ws.send(JSON.stringify({ id, method, params }))
            })
          },
          close() {
            for (const entry of pending.values()) {
              clearTimeout(entry.cmdTimer)
              entry.rej(new Error('CDP session closed'))
            }
            pending.clear()
            try { ws.close() } catch {}
          },
          isOpen() {
            return ws.readyState === WS.OPEN
          },
        })
      }
    })

    ws.addEventListener('message', event => {
      let msg
      try {
        msg = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data))
      } catch {
        return
      }
      if (!msg || typeof msg.id !== 'number') return
      const entry = pending.get(msg.id)
      if (!entry) return
      pending.delete(msg.id)
      clearTimeout(entry.cmdTimer)
      if (msg.error) {
        entry.rej(new Error(msg.error.message || 'CDP error'))
      } else {
        entry.res(msg.result)
      }
    })

    ws.addEventListener('error', () => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        reject(new Error('CDP WebSocket error'))
      }
    })

    ws.addEventListener('close', () => {
      for (const entry of pending.values()) {
        clearTimeout(entry.cmdTimer)
        entry.rej(new Error('CDP socket closed'))
      }
      pending.clear()
    })
  })
}

export function createCdpInjector(options = {}) {
  const cdpPort = Number(options.cdpPort ?? process.env.MELETE_CDP_PORT ?? 58321)
  const rawCdpUrl = options.cdpUrl || `http://127.0.0.1:${cdpPort}`
  const baseUrl = assertLoopbackCdpUrl(rawCdpUrl)
  const autoDiscover = process.platform === 'darwin' && !options.cdpUrl && cdpPort === 58321
  const bridge = options.bridge
  const pollIntervalMs = Number(options.pollIntervalMs ?? 2000)
  const logger = options.logger || (() => {})

  if (!bridge || typeof bridge.allowOrigin !== 'function' || !bridge.url || !bridge.token) {
    throw new Error('bridge instance with url, token, and allowOrigin is required')
  }

  const sessions = new Map() // targetId -> { targetKey, origin, session }
  let timer = null
  let running = false
  let scanning = false
  let sharedUi = ''

  async function injectTarget(target, debuggerUrl) {
    const origin = new URL(target.url).origin
    bridge.allowOrigin(origin)

    const wsUrl = target.webSocketDebuggerUrl
    if (!wsUrl || new URL(assertLoopbackWsUrl(wsUrl)).port !== new URL(debuggerUrl).port) return

    const source = buildInjectionScript({
      bridgeUrl: bridge.url,
      token: bridge.token,
      origin,
      sharedUi,
    })

    const session = await openCdpSession(wsUrl)
    if (!running) {
      session.close()
      return
    }
    try {
      await session.send('Page.enable', {})
      await session.send('Page.addScriptToEvaluateOnNewDocument', { source })
      const result = await session.send('Runtime.evaluate', { expression: source, awaitPromise: false })
      if (result.exceptionDetails) throw new Error('Melete renderer could not initialize')
      sessions.set(target.id, {
        targetKey: `${debuggerUrl}:${target.id}:${origin}`,
        origin,
        session,
      })
      logger(`[agy-plugin-melete] injected renderer adapter into target ${target.id} (${origin})`)
    } catch (err) {
      session.close()
      throw err
    }
  }

  async function scanOnce() {
    if (!running || scanning) return
    scanning = true
    try {
      const debuggerUrl = (autoDiscover && await discoverDesktopCdp()) || baseUrl
      const res = await fetch(`${debuggerUrl}/json/list`, { signal: AbortSignal.timeout(2500), redirect: 'error' })
      if (!res.ok) return
      const targets = await res.json()
      if (!Array.isArray(targets)) return

      const liveIds = new Set()
      for (const target of targets) {
        if (!isDesktopRendererTarget(target)) continue
        liveIds.add(target.id)
        const existing = sessions.get(target.id)
        const nextKey = `${debuggerUrl}:${target.id}:${new URL(target.url).origin}`
        if (existing && existing.targetKey === nextKey && existing.session.isOpen()) {
          continue
        }
        if (existing) {
          existing.session.close()
          sessions.delete(target.id)
        }
        try {
          await injectTarget(target, debuggerUrl)
        } catch (err) {
          logger(`[agy-plugin-melete] inject warning for ${target.id}: ${err.message}`)
        }
      }

      for (const [id, entry] of sessions.entries()) {
        if (!liveIds.has(id)) {
          entry.session.close()
          sessions.delete(id)
        }
      }
    } catch {
      // CDP 端口尚未开启或应用未运行时保持静默等待
    } finally {
      scanning = false
    }
  }

  async function start() {
    if (running) return
    running = true
    try { sharedUi = await loadSharedUiSource() } catch (error) {
      logger(`[agy-plugin-melete] shared panel unavailable: ${error.message}`)
    }
    await scanOnce()
    timer = setInterval(() => {
      scanOnce()
    }, pollIntervalMs)
    if (typeof timer.unref === 'function') timer.unref()
  }

  async function stop() {
    running = false
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    for (const [id, entry] of sessions.entries()) {
      if (entry.session.isOpen()) {
        try {
          await Promise.race([
            entry.session.send('Runtime.evaluate', {
              expression: 'window.__meleteAgyAdapter?.teardown?.()',
              awaitPromise: false,
            }),
            new Promise(r => setTimeout(r, 400)),
          ])
        } catch {}
      }
      entry.session.close()
      sessions.delete(id)
    }
  }

  return {
    baseUrl,
    start,
    stop,
    scanOnce,
    getActiveTargets: () => [...sessions.keys()],
  }
}
