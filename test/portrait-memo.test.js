import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNativeCloudModel } from '../src/native-review.js'
import { createStore } from '../src/store.js'
import { exportReviewHtml } from '../src/review-export.js'

test('AGY native review prefers transcript responseModel over hook modelName and degrades to platform-only when absent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'melete-agy-model-'))
  const prev = process.env.ANTIGRAVITY_HOME
  process.env.ANTIGRAVITY_HOME = root
  try {
    const cid = '12345678-1234-1234-1234-123456789abc'
    const dir = join(root, 'brain', cid, '.system_generated', 'logs')
    mkdirSync(dir, { recursive: true })
    const model = createNativeCloudModel()
    const t1 = model.dispatch()
    const text = JSON.stringify({ mirrors: [{ title: 'Synthetic observation' }] })
    writeFileSync(join(dir, 'transcript_full.jsonl'), [
      { type: 'USER_INPUT', content: 'MELETE_REVIEW_REQUEST ' + t1 },
      { type: 'PLANNER_RESPONSE', model: 'gemini-3-pro-preview', content: text },
    ].map(r => JSON.stringify(r)).join('\n'))
    const p1 = model.complete({ system: '', user: 'x' }, t1)
    await model.onHook({ event: 'pre', ticket: t1, conversationId: cid, modelName: 'hook-label' })
    await model.onHook({ event: 'stop', ticket: t1, conversationId: cid, terminationReason: 'NO_TOOL_CALL' })
    const r1 = await p1
    assert.equal(r1.model, 'gemini-3-pro-preview')
    assert.equal(r1.modelBasis, 'response')

    const t2 = model.dispatch()
    writeFileSync(join(dir, 'transcript_full.jsonl'), [
      { type: 'USER_INPUT', content: 'MELETE_REVIEW_REQUEST ' + t2 },
      { type: 'PLANNER_RESPONSE', content: text },
    ].map(r => JSON.stringify(r)).join('\n'))
    const p2 = model.complete({ system: '', user: 'y' }, t2)
    await model.onHook({ event: 'pre', ticket: t2, conversationId: cid })
    await model.onHook({ event: 'stop', ticket: t2, conversationId: cid, terminationReason: 'NO_TOOL_CALL' })
    const r2 = await p2
    assert.equal(r2.model, 'Antigravity')
    assert.equal(r2.modelId, '')
    assert.equal(r2.modelBasis, 'platform-only')
  } finally {
    if (prev === undefined) delete process.env.ANTIGRAVITY_HOME
    else process.env.ANTIGRAVITY_HOME = prev
    rmSync(root, { recursive: true, force: true })
  }
})

test('AGY store allowlists lastFreeForms, clears on deleteAll, and exportReviewHtml honors showVerifiedSources', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'melete-agy-store-'))
  try {
    const store = createStore(dir, { allowCustomDelete: true })
    const saved = await store.saveSettings({ lastFreeForms: ['diary', '../bad', 'bio', 'resume', 'qa', 'extra'] })
    assert.deepEqual(saved.lastFreeForms, ['diary', 'bio', 'resume', 'qa'])
    const review = {
      meta: { lang: 'zh', range: '2026-12-01 ~ 2026-12-21', generation: { stages: 2, freeReview: true, freeReviewSource: 'public-quotes' } },
      title: '测试',
      mirrors: [],
      freeReview: {
        title: '自画像测试',
        selfPortrait: {
          form: 'diary',
          body: '这是一个验证导出隐私开关的自画像正文。',
          modelIdentity: { displayName: 'Gemini Local', modelId: 'gemma4-26b', provider: 'litert-local', host: 'Antigravity', generatedAt: '2026-12-21', basis: 'host-selected', writerRole: 'reviewer-only' },
        },
        cards: [{ type: 'note', title: '普通卡', text: '保持独立席位。', priority: 1 }],
        memo: { title: '末尾便笺', body: '这是一条独立的末尾便笺。', sign: '搭档' },
      },
    }
    const named = exportReviewHtml(review, { showVerifiedSources: true, includeSelf: false })
    assert.ok(named.includes('gemma4-26b'))
    assert.ok(named.includes('末尾便笺'))
    const hidden = exportReviewHtml(review, { showVerifiedSources: false, includeSelf: false })
    assert.ok(!hidden.includes('gemma4-26b'))
    assert.ok(!hidden.includes('litert-local'))
    assert.ok(hidden.includes('已按当前分享设置隐藏模型身份'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
