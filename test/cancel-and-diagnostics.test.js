// License notice: Author-owned code from v0.4.0 is MITNC-1.0 (see LICENSE); prior contributions co-authored by Clever530 (c74b7a5) remain Apache-2.0 (see LICENSE-APACHE-2.0 & NOTICE) with subsequent modifications noted per Apache-2.0 §4(b).
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createBridgeServer } from '../src/host.js'
import { createNativeCloudModel } from '../src/native-review.js'
import { createStore } from '../src/store.js'

const waitFor = async (fn, ms = 8000) => {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const value = await fn()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error('condition timeout')
}

const WHERE1 = '2026-12-10 · 会话 1234abcd #1'
const WHERE2 = '2026-12-10 · 会话 1234abcd #3'
const RAW1 = '我们今天把复盘插件的中断功能做完。'
const RAW2 = '接下来把失败诊断和回归测试都补齐。'
const DIGEST_TEXT = `- [用户 #1] 「${RAW1}」 · ${WHERE1}\n  ↳ [AI #2] 「好的，我先补上测试再收尾。」 · 2026-12-10 · 会话 1234abcd #2\n- [用户 #3] 「${RAW2}」 · ${WHERE2}`
const SYNTHETIC_DIGEST = () => ({
  text: DIGEST_TEXT,
  domains: {
    H: DIGEST_TEXT,
    A: DIGEST_TEXT,
    S: DIGEST_TEXT,
    I: `- [用户 #1] 「${RAW1}」 · ${WHERE1}\n- [用户 #3] 「${RAW2}」 · ${WHERE2}`,
  },
  stats: { sessions: 1, withUserInput: 1, sampledSessions: 1, userMessages: 2, earliest: '2026-12-10', latest: '2026-12-10' },
})

const VALID_DOMAIN_JSON = JSON.stringify({
  cards: [{
    dimension: 'H1.1',
    eventTitle: '先对齐验收标准再执行',
    title: '高审慎的目标校准者',
    body: '先对齐验收标准再执行。',
    mechanism: '前置验收约束',
    judgment: '清晰稳健',
    counterHypothesis: '也可能是需求明确',
    evidence: [{ quote: RAW1, where: WHERE1 }, { quote: RAW2, where: WHERE2 }],
  }],
  question: '下次如何继续保持？',
  advice: '先定范围再动手。',
})
const VALID_SUMMARY_JSON = JSON.stringify({
  title: '清晰的一轮协作',
  summary: '目标与验证配合紧密。',
  shareCoverNote: '从需求到测试一路收束得很干净。',
  question: '最想延续哪一步？',
})

test('Antigravity bridge cancel handles abort, late replies, save races, restart, and safe diagnostics', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-cancel-diag-'))
  const baseStore = createStore(dir)
  let saveGate = null
  let saveEntered = null
  const store = {
    ...baseStore,
    saveReview: async (review, md) => {
      await baseStore.saveReview(review, md)
      if (saveGate) {
        saveEntered?.()
        await saveGate
      }
    },
  }

  let mode = 'abortable'
  let abortedCount = 0
  let startedCount = 0
  let releaseLate = null
  const localModel = {
    label: 'synthetic-litert',
    kind: 'local',
    available: async () => true,
    complete: async (prompt, options = {}) => {
      startedCount++
      if (mode === 'abortable') {
        await new Promise((resolve, reject) => {
          if (options.signal?.aborted) {
            abortedCount++
            return reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          }
          options.signal?.addEventListener('abort', () => {
            abortedCount++
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          }, { once: true })
        })
      }
      if (mode === 'late') {
        await new Promise(resolve => { releaseLate = resolve })
        return prompt.system.includes('shareCoverNote') ? VALID_SUMMARY_JSON : VALID_DOMAIN_JSON
      }
      if (mode === 'fail-secret') {
        throw Object.assign(new Error('secret sk-agy-999 at /Users/bob/key.pem'), { httpStatus: 503, diagCode: 'UPSTREAM_UNAVAILABLE' })
      }
      return prompt.system.includes('shareCoverNote') ? VALID_SUMMARY_JSON : VALID_DOMAIN_JSON
    },
  }

  const origin = 'http://127.0.0.1:4123'
  const bridge = await createBridgeServer({ port: 0, store, localModel, digest: SYNTHETIC_DIGEST, allowedOrigins: [origin] })
  const api = async (method, path, body) => {
    const res = await fetch(`${bridge.url}${path}`, {
      method,
      headers: {
        origin,
        'x-melete-token': bridge.token,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    return { status: res.status, body: await res.json() }
  }

  try {
    // 1. 进行中取消 → 中止 signal，不保存半成品，idle 再次取消返回 409
    assert.equal((await api('POST', '/melete/review', { range: { kind: 'days', days: 7 }, lang: 'zh' })).status, 202)
    await waitFor(() => startedCount > 0)
    assert.equal((await api('POST', '/melete/cancel', {})).status, 200)
    assert.equal((await api('GET', '/melete/job')).body.state, 'cancelled')
    await waitFor(() => abortedCount > 0)
    assert.equal((await baseStore.listReviews()).length, 0)
    assert.equal((await api('POST', '/melete/cancel', {})).status, 409)

    // 2. 迟到模型回复 → 取消后仍不落盘、不篡改状态
    mode = 'late'
    assert.equal((await api('POST', '/melete/review', { range: { kind: 'days', days: 7 }, lang: 'zh' })).status, 202)
    await waitFor(() => Boolean(releaseLate))
    assert.equal((await api('POST', '/melete/cancel', {})).status, 200)
    releaseLate()
    await new Promise(resolve => setTimeout(resolve, 60))
    assert.equal((await api('GET', '/melete/job')).body.state, 'cancelled')
    assert.equal((await baseStore.listReviews()).length, 0)

    // 3. 取消与保存并发竞态 → 删除竞态文件并保持 cancelled
    mode = 'valid'
    let releaseSave = null
    saveGate = new Promise(resolve => { releaseSave = resolve })
    let entered = false
    saveEntered = () => { entered = true }
    assert.equal((await api('POST', '/melete/review', { range: { kind: 'days', days: 7 }, lang: 'zh' })).status, 202)
    await waitFor(() => entered)
    assert.equal((await api('POST', '/melete/cancel', {})).status, 200)
    releaseSave()
    await new Promise(resolve => setTimeout(resolve, 80))
    const raced = (await api('GET', '/melete/job')).body
    assert.equal(raced.state, 'cancelled')
    assert.equal(raced.reviewId, '')
    assert.equal((await baseStore.listReviews()).length, 0)

    // 4. 失败诊断 → 公开阶段/状态码/错误码，严禁泄漏原始路径和密钥
    saveGate = null
    saveEntered = null
    mode = 'fail-secret'
    assert.equal((await api('POST', '/melete/review', { range: { kind: 'days', days: 7 }, lang: 'zh' })).status, 202)
    await waitFor(async () => (await api('GET', '/melete/job')).body.state === 'error')
    const failed = (await api('GET', '/melete/job')).body
    assert.equal(failed.error, 'review-failed')
    assert.match(failed.detail, /stage: domain H/)
    assert.match(failed.detail, /HTTP 503/)
    assert.match(failed.detail, /UPSTREAM_UNAVAILABLE/)
    assert.doesNotMatch(failed.detail, /sk-agy-999/)
    assert.doesNotMatch(failed.detail, /\/Users\/bob/)

    // 5. 中断/失败后重新开始可正常完成
    mode = 'valid'
    assert.equal((await api('POST', '/melete/review', { range: { kind: 'days', days: 7 }, lang: 'zh' })).status, 202)
    await waitFor(async () => (await api('GET', '/melete/job')).body.state === 'done')
    assert.equal((await baseStore.listReviews()).length, 1)
  } finally {
    await bridge.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test('Antigravity native cloud cancel discards late stop hooks and exposes safe terminationReason diagnostics', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-cloud-cancel-'))
  const store = createStore(dir)
  const nativeCloud = createNativeCloudModel({
    reply: async () => ({ text: VALID_DOMAIN_JSON }),
    handshakeMs: 5000,
    timeoutMs: 5000,
  })
  const origin = 'http://127.0.0.1:4124'
  const bridge = await createBridgeServer({ port: 0, store, nativeCloud, digest: SYNTHETIC_DIGEST, allowedOrigins: [origin] })

  const api = async (method, path, body) => {
    const res = await fetch(`${bridge.url}${path}`, {
      method,
      headers: {
        origin,
        'x-melete-token': bridge.token,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    return { status: res.status, body: await res.json() }
  }
  const hook = async payload => {
    const res = await fetch(`${bridge.url}/melete/native-hook`, {
      method: 'POST',
      headers: { 'x-melete-token': bridge.hookToken, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    return { status: res.status, body: await res.json() }
  }

  try {
    // 启动原生云复盘并完成 pre 握手后取消；迟到的 stop hook 应被忽略且不落盘
    const started = await api('POST', '/melete/review', { range: { kind: 'days', days: 7 }, lang: 'zh' })
    assert.equal(started.status, 202)
    const ticket1 = started.body.ticket
    await waitFor(async () => (await api('GET', '/melete/job')).body.ticket === ticket1)
    const convId = '11111111-2222-3333-4444-555555555555'
    assert.equal((await hook({ event: 'pre', ticket: ticket1, conversationId: convId, modelName: 'Gemini' })).body.ok, true)

    assert.equal((await api('POST', '/melete/cancel', {})).status, 200)
    assert.equal((await api('GET', '/melete/job')).body.state, 'cancelled')

    const lateStop = await hook({ event: 'stop', ticket: ticket1, conversationId: convId, terminationReason: 'NO_TOOL_CALL' })
    assert.equal(lateStop.body.ok, false, '取消后迟到的 stop hook 应被拒绝')
    assert.equal((await api('GET', '/melete/job')).body.state, 'cancelled')
    assert.equal((await store.listReviews()).length, 0)

    // 取消后可立即重启，并验证非正常 terminationReason 产生安全公开诊断
    const restarted = await api('POST', '/melete/review', { range: { kind: 'days', days: 7 }, lang: 'zh' })
    assert.equal(restarted.status, 202)
    const ticket2 = restarted.body.ticket
    await waitFor(async () => (await api('GET', '/melete/job')).body.ticket === ticket2)
    const convId2 = '22222222-3333-4444-5555-666666666666'
    assert.equal((await hook({ event: 'pre', ticket: ticket2, conversationId: convId2, modelName: 'Gemini' })).body.ok, true)
    assert.equal((await hook({ event: 'stop', ticket: ticket2, conversationId: convId2, terminationReason: 'MAX_TOKENS' })).body.ok, true)

    await waitFor(async () => (await api('GET', '/melete/job')).body.state === 'error')
    const errJob = (await api('GET', '/melete/job')).body
    assert.equal(errJob.error, 'cloud-model-failed')
    assert.match(errJob.detail, /stage: domain H/)
    assert.match(errJob.detail, /MAX_TOKENS/)
  } finally {
    await bridge.close()
    await rm(dir, { recursive: true, force: true })
  }
})
