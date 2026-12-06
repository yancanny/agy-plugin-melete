import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertLoopbackCdpUrl, buildInjectionScript, discoverDesktopCdp, isDesktopRendererTarget } from '../src/cdp-injector.js'

test('assertLoopbackCdpUrl accepts loopback ports and rejects remote hosts', () => {
  assert.equal(assertLoopbackCdpUrl('http://127.0.0.1:58321'), 'http://127.0.0.1:58321')
  assert.equal(assertLoopbackCdpUrl('http://localhost:58321/json'), 'http://localhost:58321')
  assert.throws(() => assertLoopbackCdpUrl('http://192.168.1.20:58321'), /non-loopback/i)
  assert.throws(() => assertLoopbackCdpUrl('https://evil.example:58321'), /non-loopback/i)
  assert.throws(() => assertLoopbackCdpUrl('file:///tmp/test'), /non-HTTP/i)
})

test('isDesktopRendererTarget accepts desktop page and skips splash/devtools/swarm/remote', () => {
  assert.equal(isDesktopRendererTarget({
    id: 'A1',
    type: 'page',
    title: 'Antigravity',
    url: 'http://127.0.0.1:58565/#t=abc123',
  }), true)

  assert.equal(isDesktopRendererTarget({
    id: 'A2',
    type: 'page',
    title: 'Swarm 面板',
    url: 'http://127.0.0.1:58565/swarm',
  }), false)

  assert.equal(isDesktopRendererTarget({
    id: 'A3',
    type: 'page',
    title: 'Splash',
    url: 'data:text/html,<!doctype html>',
  }), false)

  assert.equal(isDesktopRendererTarget({
    id: 'A4',
    type: 'iframe',
    title: 'Subframe',
    url: 'http://127.0.0.1:58565/',
  }), false)

  assert.equal(isDesktopRendererTarget({
    id: 'A5',
    type: 'page',
    title: 'Remote',
    url: 'https://example.com/',
  }), false)

  assert.equal(isDesktopRendererTarget({
    id: 'A6',
    type: 'page',
    title: '会话标题',
    url: 'https://127.0.0.1:58565/c/conv-123',
  }), true)

  assert.equal(isDesktopRendererTarget({
    id: 'A7',
    type: 'page',
    title: 'Customizations',
    url: 'https://127.0.0.1:58565/customizations',
  }), true)

  assert.equal(isDesktopRendererTarget({
    id: 'A8',
    type: 'page',
    title: 'Customizations',
    url: 'https://127.0.0.1:58565/other',
  }), false)

  assert.equal(isDesktopRendererTarget({
    id: 'A9',
    type: 'page',
    title: 'Swarm',
    url: 'https://127.0.0.1:58565/swarm',
  }), false)
})

test('buildInjectionScript generates valid self-contained JS with loopback config', () => {
  const script = buildInjectionScript({
    bridgeUrl: 'http://127.0.0.1:53160',
    origin: 'https://127.0.0.1:58565',
    token: 'synthetic-token-1234',
  })
  assert.ok(script.includes('http://127.0.0.1:53160'))
  assert.ok(script.includes('melete-agy-sidebar-entry'))
  assert.ok(script.includes('location.origin !== "https://127.0.0.1:58565"'))
  // Syntax check via Function constructor (does not execute the IIFE)
  assert.doesNotThrow(() => new Function(script))
  const origin = 'https://127.0.0.1:58565'
  let onReady
  const window = {}
  window.top = window
  const document = {
    body: null,
    addEventListener(event, handler, options) {
      assert.equal(event, 'DOMContentLoaded')
      assert.equal(options.once, true)
      onReady = handler
    },
  }
  new Function('window', 'document', 'location', script)(window, document, { origin })
  assert.equal(typeof onReady, 'function')
})

test('desktop discovery rejects a stale browser identity and follows a rotated port', { skip: !process.getuid }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'melete-cdp-'))
  const path = join(dir, 'DevToolsActivePort')
  const servers = []
  const start = async id => {
    const socketPath = '/devtools/browser/' + id
    const server = createServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ webSocketDebuggerUrl: `ws://127.0.0.1:${server.address().port}${socketPath}` }))
    })
    servers.push(server)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    return { port: server.address().port, socketPath }
  }
  try {
    const first = await start('aaaa')
    await writeFile(path, `${first.port}\n${first.socketPath}\n`)
    assert.equal(await discoverDesktopCdp(path), 'http://127.0.0.1:' + first.port)
    const next = await start('bbbb')
    await writeFile(path, `${next.port}\n${first.socketPath}\n`)
    assert.equal(await discoverDesktopCdp(path), null)
    await writeFile(path, `${next.port}\n${next.socketPath}\n`)
    assert.equal(await discoverDesktopCdp(path), 'http://127.0.0.1:' + next.port)
  } finally {
    await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))))
    await rm(dir, { recursive: true, force: true })
  }
})
