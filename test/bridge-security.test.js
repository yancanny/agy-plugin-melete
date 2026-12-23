import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { createBridgeServer } from '../src/host.js'
import { createStore, resolveDataRoot } from '../src/store.js'

test('resolveDataRoot isolates Antigravity data under ~/.melete/antigravity by default', () => {
  const prev = process.env.MELETE_DATA_DIR
  delete process.env.MELETE_DATA_DIR
  try {
    const root = resolveDataRoot()
    assert.ok(root.endsWith(`${sep}.melete${sep}antigravity`))
  } finally {
    if (prev !== undefined) process.env.MELETE_DATA_DIR = prev
  }
})

test('createBridgeServer refuses non-loopback bind host', async () => {
  await assert.rejects(
    () => createBridgeServer({ host: '0.0.0.0', port: 0 }),
    /refusing non-loopback bind host/i,
  )
})

test('bridge enforces token, host, origin, scoped review and settings requests, and blocks transcript routes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melete-bridge-sec-'))
  const store = createStore(dir, { allowCustomDelete: true })
  await store.saveReview({
    meta: { id: '2026-11-30-sample', createdAt: '2026-11-30T12:00:00Z', range: '最近 7 天', lens: '0.4.0' },
    title: '合成测试复盘',
    scope: '合成测试范围',
    who: 'Synthetic test',
    mirrors: [],
    ai_side: { mirrors: [], note_to_ai: '' },
    society: [],
  })

  const appOrigin = 'http://127.0.0.1:58565'
  const bridge = await createBridgeServer({
    port: 0,
    store,
    allowedOrigins: [appOrigin],
  })

  try {
    // 1. Missing / wrong token -> 401
    const noToken = await fetch(`${bridge.url}/melete/state`, {
      headers: { Origin: appOrigin },
    })
    assert.equal(noToken.status, 401)
    assert.equal(noToken.headers.get('cache-control'), 'no-store')

    const badToken = await fetch(`${bridge.url}/melete/state`, {
      headers: { Origin: appOrigin, 'X-Melete-Token': 'wrong-token' },
    })
    assert.equal(badToken.status, 401)

    // 2. Disallowed cross-origin GET & OPTIONS -> 403 without ACAO
    const evilGet = await fetch(`${bridge.url}/melete/state`, {
      headers: { Origin: 'https://evil.example', 'X-Melete-Token': bridge.token },
    })
    assert.equal(evilGet.status, 403)
    assert.equal(evilGet.headers.get('access-control-allow-origin'), null)

    const evilOpt = await fetch(`${bridge.url}/melete/state`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    })
    assert.equal(evilOpt.status, 403)
    assert.equal(evilOpt.headers.get('access-control-allow-origin'), null)

    // 3. Allowed origin + valid token -> 200 with exact origin and local-only capability
    const okOpt = await fetch(`${bridge.url}/melete/state`, {
      method: 'OPTIONS',
      headers: { Origin: appOrigin },
    })
    assert.equal(okOpt.status, 204)
    assert.equal(okOpt.headers.get('access-control-allow-origin'), appOrigin)
    assert.equal(okOpt.headers.get('access-control-allow-methods'), 'GET, POST, OPTIONS')

    const okState = await fetch(`${bridge.url}/melete/state`, {
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token },
    })
    assert.equal(okState.status, 200)
    assert.equal(okState.headers.get('access-control-allow-origin'), appOrigin)
    assert.equal(okState.headers.get('vary'), 'Origin')
    const stateJson = await okState.json()
    assert.equal(stateJson.isolated, true)
    assert.equal(stateJson.localModel.available, false)
    assert.equal(stateJson.reviews.length, 1)

    // 4. Settings return the complete merged state.
    const postSettings = await fetch(`${bridge.url}/melete/settings`, {
      method: 'POST',
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: 'ja', style: 'maya', defaultDays: 7, freeReviewMode: 'flagship' }),
    })
    assert.equal(postSettings.status, 200)
    assert.deepEqual(await postSettings.json(), {
      format: 2, language: 'ja', style: 'maya', defaultDays: 7, occasionalSwitch: true, highlightsAndMaxims: true, enableFreeReview: true, enableAiLetter: true, enableMemorySpace: true, freeReviewMode: 'flagship',
      lastFreeForms: [],
      tempConversationPolicy: 'delete', shareIncludeSelf: true, shareHideProjects: false,
      shareShowMoments: true, shareShowVerifiedSources: true, savedMethods: [],
    })
    const badPolicy = await fetch(`${bridge.url}/melete/settings`, {
      method: 'POST',
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tempConversationPolicy: 'wipe' }),
    })
    assert.equal(badPolicy.status, 400)
    assert.equal((await badPolicy.json()).error, 'bad-temp-conversation-policy')
    const archivePolicy = await fetch(`${bridge.url}/melete/settings`, {
      method: 'POST',
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tempConversationPolicy: 'archive' }),
    })
    assert.equal(archivePolicy.status, 200)
    assert.equal((await archivePolicy.json()).tempConversationPolicy, 'archive')

    const postDelete = await fetch(`${bridge.url}/melete/delete-review`, {
      method: 'POST',
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: '2026-11-30-sample' }),
    })
    assert.equal(postDelete.status, 400)

    // 5. Context cannot be queried by session ID or without a saved citation.
    const transcriptRoute = await fetch(`${bridge.url}/melete/context?session=abc`, {
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token },
    })
    assert.deepEqual(await transcriptRoute.json(), { found: false })

    // 6. Path traversal ID -> 400
    const badId = await fetch(`${bridge.url}/melete/review?id=..%2Fsettings`, {
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token },
    })
    assert.equal(badId.status, 400)

    // 7. Confirmed cleanup leaves the installed bridge and its credentials in place.
    const locator = join(dir, 'cloud-hook-node')
    writeFileSync(locator, 'synthetic')
    const deleteAll = await fetch(`${bridge.url}/melete/delete-all`, {
      method: 'POST',
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'delete' }),
    })
    assert.equal(deleteAll.status, 200)
    assert.equal(existsSync(locator), true)
    assert.deepEqual(await store.listReviews(), [])
  } finally {
    await bridge.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('store and bridge block symlinked report files and symlinked reviews directory from escaping dataDir', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'melete-sym-data-'))
  const outsideDir = mkdtempSync(join(tmpdir(), 'melete-sym-outside-'))
  const secretFile = join(outsideDir, 'secret.json')
  writeFileSync(secretFile, JSON.stringify({
    meta: { id: 'secret-escape', createdAt: '2026-11-30T10:00:00Z' },
    title: 'SECRET OUTSIDE DATA',
  }))

  const reviewsDir = join(dataDir, 'reviews')
  mkdirSync(reviewsDir, { recursive: true })
  writeFileSync(join(reviewsDir, 'legit-report.md'), '---\nrange: 最近 7 天\n---\n# 正常报告\n\n安全内容。')
  writeFileSync(join(reviewsDir, 'legit-report.json'), '{"broken JSON"')
  symlinkSync(secretFile, join(reviewsDir, 'escape-file.json'))

  const store = createStore(dataDir, { allowCustomDelete: true })
  const appOrigin = 'http://127.0.0.1:58565'
  const bridge = await createBridgeServer({ port: 0, store, allowedOrigins: [appOrigin] })

  try {
    // listReviews skips symlinked report file, only returns legit report
    const listRes = await fetch(`${bridge.url}/melete/reviews`, {
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token },
    })
    assert.equal(listRes.status, 200)
    const listed = await listRes.json()
    assert.deepEqual(listed.reviews.map(r => r.id), ['legit-report'])

    // Direct read of symlinked report fails closed with 403
    const symFileRes = await fetch(`${bridge.url}/melete/review?id=escape-file`, {
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token },
    })
    assert.equal(symFileRes.status, 403)
    assert.equal((await symFileRes.json()).error, 'symlink-not-allowed')

    // Standalone markdown legit report still reads cleanly
    const mdRes = await fetch(`${bridge.url}/melete/review?id=legit-report`, {
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token },
    })
    assert.equal(mdRes.status, 200)
    const mdJson = await mdRes.json()
    assert.equal(mdJson.format, 'markdown')
    assert.equal(mdJson.title, '正常报告')

    // Now replace reviews/ directory itself with a symlink pointing outside
    rmSync(reviewsDir, { recursive: true, force: true })
    symlinkSync(outsideDir, reviewsDir)

    const symDirListRes = await fetch(`${bridge.url}/melete/reviews`, {
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token },
    })
    assert.equal(symDirListRes.status, 403)
    assert.equal((await symDirListRes.json()).error, 'symlink-not-allowed')

    const symDirReadRes = await fetch(`${bridge.url}/melete/review?id=secret`, {
      headers: { Origin: appOrigin, 'X-Melete-Token': bridge.token },
    })
    assert.equal(symDirReadRes.status, 403)
  } finally {
    await bridge.close()
    rmSync(dataDir, { recursive: true, force: true })
    rmSync(outsideDir, { recursive: true, force: true })
  }
})


test('deleting one report validates both files before removing either', async t => {
  const dataDir = mkdtempSync(join(tmpdir(), 'melete-single-delete-'))
  t.after(() => rmSync(dataDir, { recursive: true, force: true }))
  const store = createStore(dataDir)
  await store.saveReview({ meta: { id: 'selected-report' }, title: 'Selected review' }, '# Selected')
  await store.saveReview({ meta: { id: 'sibling-report' }, title: 'Sibling review' }, '# Sibling')
  const markdownPath = join(dataDir, 'reviews', 'selected-report.md')
  rmSync(markdownPath)
  symlinkSync(join(dataDir, 'reviews', 'sibling-report.md'), markdownPath)
  await assert.rejects(() => store.deleteReview('selected-report'), /symlink-not-allowed/)
  assert.equal((await store.readReview('selected-report')).title, 'Selected review')
  rmSync(markdownPath)
  writeFileSync(markdownPath, '# Selected')
  assert.equal(await store.deleteReview('selected-report'), true)
  assert.equal(await store.readReview('selected-report'), null)
  assert.equal((await store.readReview('sibling-report')).title, 'Sibling review')
})
