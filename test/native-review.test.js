import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNativeCloudModel } from '../src/native-review.js'

test('native model binds the prompt and result to one dedicated conversation', async () => {
  const conversationId = '12345678-1234-1234-1234-123456789abc'
  const other = '02345678-1234-1234-1234-123456789abc'
  const reply = JSON.stringify({ title: 'Synthetic', mirrors: [{ title: 'Synthetic evidence' }] })
  const model = createNativeCloudModel({
    reply: async id => { assert.equal(id, conversationId); return reply },
  })
  const ticket = model.dispatch()
  const prompt = { system: 'Use only these examples.', user: 'redacted fixture' }
  const result = model.complete(prompt, ticket)
  assert.deepEqual(await model.onHook({ event: 'pre', ticket: 'wrong', conversationId }), { ok: false })
  assert.deepEqual(await model.onHook({ event: 'pre', ticket, conversationId, modelName: 'native-selected' }), { ok: true, prompt })
  assert.deepEqual(await model.onHook({ event: 'pre', ticket, conversationId }), { ok: true })
  assert.deepEqual(await model.onHook({ event: 'pre', ticket, conversationId: other }), { ok: false })
  assert.deepEqual(await model.onHook({ event: 'stop', ticket, conversationId: other }), { ok: false })
  assert.deepEqual(await model.onHook({ event: 'stop', ticket, conversationId, terminationReason: 'NO_TOOL_CALL' }), { ok: true })
  assert.deepEqual(await result, { text: reply, model: 'native-selected', modelId: 'native-selected', displayName: 'native-selected', host: 'Antigravity', modelBasis: 'host-selected', conversationId })
})

test('a review without a native hook fails before any prompt can be taken', async () => {
  const model = createNativeCloudModel({ handshakeMs: 5 })
  const ticket = model.dispatch()
  const keepAlive = setInterval(() => {}, 1000)
  try {
    await assert.rejects(model.complete({ system: '', user: 'synthetic' }, ticket), /cloud-hook-unavailable/)
  } finally {
    clearInterval(keepAlive)
  }
  assert.deepEqual(await model.onHook({ event: 'pre', ticket, conversationId: '12345678-1234-1234-1234-123456789abc' }), { ok: false })
})

test('the native transcript supplies measured final-call tokens for an AI-only review', async () => {
  const root = mkdtempSync(join(tmpdir(), 'melete-native-usage-'))
  const previous = process.env.ANTIGRAVITY_HOME
  process.env.ANTIGRAVITY_HOME = root
  try {
    const conversationId = '12345678-1234-1234-1234-123456789abc'
    const dir = join(root, 'brain', conversationId, '.system_generated', 'logs')
    mkdirSync(dir, { recursive: true })
    const model = createNativeCloudModel()
    const ticket = model.dispatch()
    const text = JSON.stringify({ ai_side: { mirrors: [{ title: 'Synthetic AI observation' }] } })
    writeFileSync(join(dir, 'transcript_full.jsonl'), [
      { type: 'USER_INPUT', content: 'MELETE_REVIEW_REQUEST ' + ticket },
      { type: 'PLANNER_RESPONSE', input_tokens: 1024, output_tokens: 64, cache_read_tokens: 32, content: text },
    ].map(row => JSON.stringify(row)).join('\n'))
    const result = model.complete({ system: '', user: 'Synthetic' }, ticket)
    await model.onHook({ event: 'pre', ticket, conversationId, modelName: 'native-selected' })
    await model.onHook({ event: 'stop', ticket, conversationId, terminationReason: 'NO_TOOL_CALL' })
    assert.deepEqual(await result, { text, model: 'native-selected', modelId: 'native-selected', displayName: 'native-selected', host: 'Antigravity', modelBasis: 'host-selected', conversationId, usage: { input: 1024, output: 64, cached: 32 } })
  } finally {
    if (previous === undefined) delete process.env.ANTIGRAVITY_HOME
    else process.env.ANTIGRAVITY_HOME = previous
    rmSync(root, { recursive: true, force: true })
  }
})

test('the tool hook denies the dedicated review and leaves ordinary chat alone', () => {
  const hook = fileURLToPath(new URL('../src/cloud-hook.js', import.meta.url))
  const check = lastUserInput => {
    const result = spawnSync(process.execPath, [hook, 'tool'], {
      input: JSON.stringify({ lastUserInput, toolName: 'run_command' }), encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  assert.equal(check('MELETE_REVIEW_REQUEST ' + 'b'.repeat(32)).decision, 'deny')
  assert.deepEqual(check('Review the code sample below.\nMELETE_REVIEW_REQUEST ' + 'b'.repeat(32)), { decision: 'allow' })
})

test('the native job exposes one usable ticket at a time for four domains and the summary', async () => {
  const { createLocalReviews } = await import('../src/local-review.js')
  const { setTimeout: delay } = await import('node:timers/promises')
  const where = index => '2026-02-09 · 会话 1234abcd #' + index
  const quote = index => 'Synthetic line ' + index
  const digest = {
    stats: { withUserInput: 1, sampledSessions: 1 },
    text: [1, 2].map(index => `- [用户 #${index}] 「${quote(index)}」 · ${where(index)}`).join('\n'),
  }
  const replies = new Map()
  const model = createNativeCloudModel({ reply: async id => replies.get(id), handshakeMs: 1000 })
  let saved
  const task = createLocalReviews({
    model, digest: () => digest,
    store: { readSettings: async () => ({ highlightsAndMaxims: false, enableMemorySpace: false, enableAiLetter: false, enableFreeReview: true }), saveReview: async value => { saved = value } },
  })
  const start = await task.start({ range: { kind: 'all' }, lang: 'en' })
  assert.equal(start.status, 202)
  const waitFor = async get => {
    for (let i = 0; i < 60; i++) {
      const value = get()
      if (value) return value
      await delay(5)
    }
    assert.fail('Stage did not advance')
  }
  const tickets = new Set()
  for (const [index, marker] of ['你的用法', 'AI 的表现', '社会互动', '自我观察', '精悍总评', '万花筒自由复盘'].entries()) {
    const ticket = await waitFor(() => {
      const value = task.job().ticket
      return value && !tickets.has(value) ? value : null
    })
    if (!index) assert.equal(ticket, start.ticket)
    tickets.add(ticket)
    const id = '12345678-1234-1234-1234-123456789ab' + index
    const pre = await model.onHook({ event: 'pre', ticket, conversationId: id, modelName: 'synthetic' })
    assert.ok(pre.ok)
    assert.ok((index >= 4 ? pre.prompt.system : pre.prompt.user).includes(marker))
    if (index === 4) {
      assert.ok(!pre.prompt.user.includes(quote(1)))
      assert.ok(!pre.prompt.system.includes('maximId'))
    }
    const firstCard = { dimension: 'H1', eventTitle: 'Two checks saved time', title: 'Verification-minded collaborator', body: 'The checks saved time.', judgment: 'The two requests list checks.',
      counterHypothesis: 'It may have followed a familiar process.', evidence: [1, 2].map(i => ({ where: where(i), quote: quote(i) })) }
    replies.set(id, { text: JSON.stringify(index === 5
      ? { title: 'Free notes', blocks: [{ type: 'prose', text: 'Two calm checks shaped the whole session cleanly.' }], profileCard: { heading: 'Snapshot', items: [{ label: 'Habit', text: 'Checks first' }] } }
      : index === 4
      ? { title: 'Synthetic', summary: 'A summary.', question: 'What changed?' }
      : { cards: index === 0 ? [firstCard] : [] }), usage: { input: 20, output: 10 } })
    await model.onHook({ event: 'stop', ticket, conversationId: id, terminationReason: 'NO_TOOL_CALL' })
  }
  await waitFor(() => task.job().state === 'done')
  assert.deepEqual(saved.meta.nativeUsage, { input: 120, output: 60, cached: 0, calls: 6, totalCalls: 6 })
  assert.equal(saved.meta.generation.highlightsAndMaxims, false)
  assert.equal(saved.meta.generation.freeReview, true)
  assert.ok(saved.freeReview?.blocks?.length)
  assert.equal(task.job().ticket, undefined)
  assert.deepEqual(task.job().conversationIds, [0, 1, 2, 3, 4, 5].map(index => '12345678-1234-1234-1234-123456789ab' + index))
})
