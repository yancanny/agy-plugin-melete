import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const makeHome = async (t, count = 6) => {
  const home = await mkdtemp(join(tmpdir(), 'melete-agy-progress-'))
  const previous = process.env.ANTIGRAVITY_HOME
  process.env.ANTIGRAVITY_HOME = home
  t.after(async () => {
    if (previous === undefined) delete process.env.ANTIGRAVITY_HOME
    else process.env.ANTIGRAVITY_HOME = previous
    await rm(home, { recursive: true, force: true })
  })
  for (let i = 0; i < count; i++) {
    const dir = join(home, 'brain', '00000000-0000-4000-8000-00000000000' + i)
    await mkdir(dir, { recursive: true })
    const time = new Date(Date.now() - 120000 + i * 1000).toISOString()
    await writeFile(join(dir, 'transcript.jsonl'), [
      JSON.stringify({ source: 'USER_EXPLICIT', created_at: time, content: 'Synthetic Antigravity reading line ' + i }),
      JSON.stringify({ source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: time, content: 'Synthetic Antigravity answer ' + i }),
    ].join('\n'), 'utf8')
  }
  return home
}

test('async AGY digest reports every session and matches the synchronous digest', async t => {
  await makeHome(t, 5)
  const { buildDigest, buildDigestAsync } = await import('../src/agy-digest-core.js')
  const sync = buildDigest({})
  const seen = []
  const result = await buildDigestAsync({ onProgress: value => seen.push(value) })
  assert.deepEqual(seen[0], { phase: 'scanning', done: 0, total: 0 })
  const reading = seen.filter(value => value.phase === 'reading')
  assert.deepEqual(reading[0], { phase: 'reading', done: 0, total: 5 })
  assert.deepEqual(reading.at(-1), { phase: 'reading', done: 5, total: 5 })
  assert.equal(reading.length, 6)
  assert.deepEqual(seen.at(-1), { phase: 'digesting', done: 5, total: 5 })
  assert.equal(result.text, sync.text)
  assert.deepEqual(result.stats, sync.stats)
})

test('async AGY digest can be aborted during reading', async t => {
  await makeHome(t, 5)
  const { buildDigestAsync } = await import('../src/agy-digest-core.js')
  const controller = new AbortController()
  const seen = []
  await assert.rejects(
    buildDigestAsync({ signal: controller.signal, onProgress: value => {
      seen.push(value)
      if (value.done === 1) controller.abort()
    } }),
    error => error?.name === 'AbortError',
  )
  assert.equal(seen.at(-1).done, 1)
})

test('AGY local review job exposes live reading progress without extra model calls', async t => {
  await makeHome(t, 6)
  const { createLocalReviews } = await import('../src/local-review.js')
  let completeCalls = 0
  const task = createLocalReviews({
    store: {
      readSettings: async () => ({ highlightsAndMaxims: false }),
      saveReview: async () => {},
    },
    model: {
      available: async () => true, label: 'synthetic', kind: 'local',
      complete: async () => { completeCalls++; throw new Error('stop-after-reading') },
    },
  })
  const started = await task.start({ range: { kind: 'all' }, lang: 'zh' })
  assert.equal(started.status, 202)
  const snapshots = []
  for (let i = 0; i < 100; i++) {
    const job = task.job()
    snapshots.push({ state: job.state, reading: job.reading })
    if (job.state !== 'reading') break
    assert.equal(completeCalls, 0, 'progress is produced before any model call')
    await new Promise(resolve => setImmediate(resolve))
  }
  const reading = snapshots.filter(item => item.state === 'reading' && item.reading)
  assert.ok(reading.length > 0)
  const counting = reading.filter(item => item.reading.phase === 'reading')
  assert.ok(counting.length > 0)
  assert.ok(counting.every(item => item.reading.total === 6 && item.reading.done <= 6))
  assert.ok(counting.some(item => item.reading.done > 0 && item.reading.done < 6))
  assert.ok(reading.some(item => item.reading.phase === 'scanning' || item.reading.phase === 'digesting'), 'substage labels are exposed')
  assert.equal(snapshots.at(-1).reading, null)
  for (let i = 0; i < 100 && !['error', 'done'].includes(task.job().state); i++) {
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.ok(['error', 'done'].includes(task.job().state))
})
