import test from 'node:test'
import assert from 'node:assert/strict'
import { redact, extractUserRequest, readSession } from '../src/agy-digest-core.js'
import { writeFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test('redact removes sensitive info', () => {
  const raw = '我的邮箱是 alice@example.com，电话是 13800138000，密钥是 sk-1234567890abcdefghijklmn'
  const out = redact(raw)
  assert.ok(out.includes('[邮箱]'))
  assert.ok(out.includes('[电话]'))
  assert.ok(out.includes('[密钥]'))
  assert.ok(!out.includes('alice@example.com'))
  assert.ok(!out.includes('13800138000'))
})

test('extractUserRequest strips xml tags and metadata', () => {
  const content = `<USER_REQUEST>
请帮我检查这段代码的逻辑问题
</USER_REQUEST>
<ADDITIONAL_METADATA>
The current local time is: 2026-11-30T23:00:00Z.
</ADDITIONAL_METADATA>`
  const clean = extractUserRequest(content)
  assert.equal(clean, '请帮我检查这段代码的逻辑问题')
})

test('readSession parses synthetic Antigravity transcript', () => {
  const tmpFile = join(tmpdir(), `test-transcript-${Date.now()}.jsonl`)
  const lines = [
    JSON.stringify({
      step_index: 0,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      status: 'DONE',
      created_at: '2026-11-30T10:00:00Z',
      content: '<USER_REQUEST>帮我重构这个模块</USER_REQUEST>',
    }),
    JSON.stringify({
      step_index: 1,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: '2026-11-30T10:00:05Z',
      tool_calls: [{ name: 'search_files', args: { query: 'test' } }],
    }),
    JSON.stringify({
      step_index: 2,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      created_at: '2026-11-30T10:00:10Z',
      content: '我已经梳理好了重构方案。',
    }),
  ]

  writeFileSync(tmpFile, lines.join('\n'), 'utf8')
  try {
    const s = readSession(tmpFile, 'test-session-123')
    assert.ok(s)
    assert.equal(s.turns, 1)
    assert.equal(s.user.length, 1)
    assert.equal(s.user[0].text, '帮我重构这个模块')
    assert.equal(s.ai.length, 1)
    assert.equal(s.ai[0].text, '我已经梳理好了重构方案。')
    assert.equal(s.toolCalls, 1)
    assert.equal(s.tools['search_files'], 1)
  } finally {
    unlinkSync(tmpFile)
  }
})
