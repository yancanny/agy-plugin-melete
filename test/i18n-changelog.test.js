import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../src/store.js'
import { readChangelogs } from '../src/host.js'
import { readSession, sessionCacheDir } from '../src/agy-digest-core.js'
import { renderMeleteReviewHtml } from '../src/review-html-renderer.mjs'

test('Antigravity persists Korean language setting, loads 9-language changelogs, and renders Korean HTML', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melete-agy-ko-'))
  try {
    const store = createStore(dir, { allowCustomDelete: true })
    const saved = await store.saveSettings({ language: 'ko' })
    assert.equal(saved.language, 'ko')
    const loaded = await store.readSettings()
    assert.equal(loaded.language, 'ko')

    const logs = readChangelogs()
    for (const code of ['en', 'zh', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt']) {
      assert.equal(typeof logs[code], 'string', `missing AGY changelog for ${code}`)
      assert.match(logs[code], /0\.3\.1/)
    }

    const html = renderMeleteReviewHtml({
      lang: 'ko',
      title: 'Melete 복기 테스트',
      domains: [{ id: 'H', name: 'AI 사용법', cards: [{ dimension: 'H1.1', title: '테스트', body: '본문' }] }],
      selfDomain: { cards: [{ dimension: 'I1.1', title: '자기 관찰', body: '직접 쓴 말' }] },
    })
    assert.match(html, /자기 관찰/)
    assert.match(html, /id="domain-I"/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Antigravity incremental session cache redacts secrets, invalidates on edit, and is cleared by deleteAll()', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melete-agy-cache-'))
  const prevData = process.env.MELETE_DATA_DIR
  const prevCache = process.env.MELETE_CACHE_DIR
  process.env.MELETE_DATA_DIR = dir
  delete process.env.MELETE_CACHE_DIR
  try {
    const file = join(dir, 'transcript.jsonl')
    const now = '2026-06-10T10:00:00Z'
    const rows = [
      { source: 'USER_EXPLICIT', step_index: 1, created_at: now, content: '<USER_REQUEST>Check alice@example.com</USER_REQUEST>' },
      { source: 'MODEL', type: 'PLANNER_RESPONSE', step_index: 2, created_at: now, content: 'Done with sk-1234567890abcdef1234' },
    ]
    writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n'))

    const range = { since: 0, until: Date.parse(now) }
    const s1 = readSession(file, 'sess-1', {}, range)
    assert.equal(s1.user.length, 1)
    const cDir = sessionCacheDir()
    const files = readdirSync(cDir)
    assert.equal(files.length, 1)
    const cacheFile = join(cDir, files[0])
    const cacheTime = statSync(cacheFile).mtimeMs
    if (process.platform !== 'win32') assert.equal(statSync(cacheFile).mode & 0o777, 0o600)
    assert.deepEqual(readSession(file, 'sess-1', {}, { ...range, until: range.until + 1000 }), s1)
    assert.equal(statSync(cacheFile).mtimeMs, cacheTime)
    const rawCache = readFileSync(cacheFile, 'utf8')
    assert.doesNotMatch(rawCache, /alice@example\.com/)
    assert.doesNotMatch(rawCache, /sk-1234567890abcdef1234/)

    // Edit invalidates cache
    rows.push({ source: 'USER_EXPLICIT', step_index: 3, created_at: now, content: '<USER_REQUEST>Second turn</USER_REQUEST>' })
    writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n'))
    const s2 = readSession(file, 'sess-1', {}, range)
    assert.equal(s2.user.length, 2)
    rows[2].content = '<USER_REQUEST>Third  turn</USER_REQUEST>'
    const oldSize = statSync(file).size
    writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n'))
    assert.equal(statSync(file).size, oldSize)
    utimesSync(file, new Date(), new Date(Date.now() + 5000))
    const s3 = readSession(file, 'sess-1', {}, range)
    assert.match(s3.user[1].text, /Third turn/)
    assert.equal(readSession(file, 'sess-1', {}, { ...range, until: range.until - 1 }), null)

    // deleteAll clears cache directory
    const store = createStore(dir, { allowCustomDelete: true })
    await store.deleteAll()
    assert.throws(() => readdirSync(cDir))
  } finally {
    if (prevData === undefined) delete process.env.MELETE_DATA_DIR
    else process.env.MELETE_DATA_DIR = prevData
    if (prevCache === undefined) delete process.env.MELETE_CACHE_DIR
    else process.env.MELETE_CACHE_DIR = prevCache
    rmSync(dir, { recursive: true, force: true })
  }
})
