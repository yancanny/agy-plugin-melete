import test from 'node:test'
import assert from 'node:assert/strict'
import { redact, extractUserRequest, readSession, buildDigest } from '../src/agy-digest-core.js'
import { writeFileSync, unlinkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test('redact removes sensitive info', () => {
  const email = ['sample', 'example.test'].join('@')
  const phone = ['138', '0013', '8000'].join('')
  const key = ['sk', 'synthetic'.repeat(3)].join('-')
  const file = ['', 'Users', 'sample', 'private.js'].join('/')
  const raw = [email, phone, key, file, 'https://example.test/key', 'password="synthetic secret"'].join(' ')
  const out = redact(raw)
  assert.ok(out.includes('[邮箱]'))
  assert.ok(out.includes('[电话]'))
  assert.ok(out.includes('[密钥]'))
  assert.ok(!out.includes(email))
  assert.ok(!out.includes(phone))
  assert.doesNotMatch(out, /private\.js|example\.test|synthetic secret/)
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


test('digest includes only turns in the selected range and paths in Antigravity brain', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'melete-digest-range-'))
  const previous = process.env.ANTIGRAVITY_HOME
  process.env.ANTIGRAVITY_HOME = tmp
  const folder = join(tmp, 'brain', '54ae6b6e-cc9d-4500-aff1-de17b1cbfee1')
  const outside = join(tmp, 'outside.jsonl')
  mkdirSync(folder, { recursive: true })
  const turn = (created_at, content) => JSON.stringify({ source: 'USER_EXPLICIT', created_at, content })
  try {
    writeFileSync(join(folder, 'transcript.jsonl'), [
      turn('2026-11-29T23:55:00Z', 'before range'),
      turn('2026-11-30T12:00:00Z', 'inside range'),
      JSON.stringify({ source: 'MODEL', type: 'THINKING', created_at: '2026-11-30T12:01:00Z', content: 'private thinking' }),
      turn('2026-12-01T00:05:00Z', 'after range'),
    ].join('\n'))
    writeFileSync(outside, turn('2026-11-30T12:00:00Z', 'outside Antigravity'))
    const fake = join(tmp, 'brain', 'linked-session')
    mkdirSync(fake)
    symlinkSync(outside, join(fake, 'transcript.jsonl'))
    const result = buildDigest({
      since: Date.parse('2026-11-30T00:00:00Z'),
      until: Date.parse('2026-11-30T23:59:59Z'),
    })
    assert.equal(result.stats.totalTurns, 1)
    assert.match(result.text, /inside range/)
    assert.doesNotMatch(result.text, /before range|after range|outside Antigravity/)
    const cloudResult = buildDigest({
      since: Date.parse('2026-11-30T00:00:00Z'),
      until: Date.parse('2026-11-30T23:59:59Z'),
      cloud: true,
    })
    assert.match(cloudResult.text, /inside range/)
    assert.doesNotMatch(cloudResult.text, /before range|after range|outside Antigravity|private thinking/)
  } finally {
    if (previous === undefined) delete process.env.ANTIGRAVITY_HOME
    else process.env.ANTIGRAVITY_HOME = previous
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('a fixed cloud budget draws evidence across the selected dates', () => {
  const root = mkdtempSync(join(tmpdir(), 'melete-coverage-'))
  const previous = process.env.ANTIGRAVITY_HOME
  process.env.ANTIGRAVITY_HOME = root
  try {
    for (let i = 0; i < 27; i++) {
      const dir = join(root, 'brain', `${10000000 + i}-abcd-4abc-abcd-123456789abc`)
      const date = new Date(Date.UTC(2026, i < 12 ? 0 : i < 15 ? 5 : 10, i % 12 + 1))
      const label = i < 12 ? 'EARLY_PROJECT' : i < 15 ? 'MIDDLE_WORKSPACE' : 'RECENT_PROJECT'
      const file = join(dir, 'transcript.jsonl')
      mkdirSync(dir, { recursive: true })
      writeFileSync(file, Array.from({ length: 3 }, (_, step_index) => JSON.stringify({
        type: 'USER_INPUT', source: 'USER_EXPLICIT', step_index, created_at: date.toISOString(),
        content: label + ' ' + 'synthetic review detail '.repeat(7),
      })).join('\n'))
      utimesSync(file, date, date)
    }
    const { text, stats } = buildDigest({
      since: Date.UTC(2026, 0, 1), until: Date.UTC(2026, 11, 1), maxChars: 6000, cloud: true,
    })
    assert.equal(stats.withUserInput, 27)
    assert.ok(stats.sampledSessions > 10 && stats.sampledSessions <= 27)
    assert.equal(text.match(/^### 会话 /gm).length, stats.sampledSessions)
    assert.ok(text.length <= 6000)
    for (const marker of ['EARLY_PROJECT', 'MIDDLE_WORKSPACE', 'RECENT_PROJECT']) assert.ok(text.includes(marker))
    const compact = buildDigest({
      since: Date.UTC(2026, 0, 1), until: Date.UTC(2026, 11, 1), maxChars: 2200, cloud: true,
    })
    assert.ok(compact.stats.sampledSessions < stats.sampledSessions)
    for (const marker of ['EARLY_PROJECT', 'MIDDLE_WORKSPACE', 'RECENT_PROJECT']) assert.ok(compact.text.includes(marker))
  } finally {
    if (previous === undefined) delete process.env.ANTIGRAVITY_HOME
    else process.env.ANTIGRAVITY_HOME = previous
    rmSync(root, { recursive: true, force: true })
  }
})

test('evidence uses each turn’s local date and keeps replies within that turn', () => {
  const root = mkdtempSync(join(tmpdir(), 'melete-evidence-dates-'))
  const previous = process.env.ANTIGRAVITY_HOME
  process.env.ANTIGRAVITY_HOME = root
  try {
    const dir = join(root, 'brain', 'abcdef12-abcd-4abc-abcd-123456789abc')
    mkdirSync(dir, { recursive: true })
    const rows = [
      [0, 'First prompt', new Date(2026, 10, 29, 23, 58), false],
      [1, 'Second prompt', new Date(2026, 10, 30, 0, 2), false],
      [2, 'Reply to second prompt', new Date(2026, 10, 30, 0, 4), true],
      [3, 'Third prompt', new Date(2026, 10, 30, 8), false],
      [4, 'Fourth prompt', new Date(2026, 10, 30, 9), false],
      [5, 'Last prompt', new Date(2026, 10, 30, 10), false],
      [6, 'Reply to last prompt', new Date(2026, 10, 30, 11), true],
    ]
    writeFileSync(join(dir, 'transcript.jsonl'), rows.map(([step_index, content, time, ai]) => JSON.stringify({
      step_index, content, created_at: time.toISOString(),
      type: ai ? 'PLANNER_RESPONSE' : 'USER_INPUT', source: ai ? 'MODEL' : 'USER_EXPLICIT',
      ...(ai ? { model: step_index === 2 ? 'synthetic-a' : 'synthetic-b' } : {}),
    })).join('\n'))
    const { text, stats } = buildDigest({ until: new Date(2026, 10, 30, 23).getTime(), cloud: true })
    assert.match(text, /First prompt[^\n]*2026-11-29/)
    assert.match(text, /Last prompt[^\n]*2026-11-30/)
    assert.match(text, /Reply to last prompt[^\n]*2026-11-30 · 会话 abcdef12 #6/)
    assert.doesNotMatch(text, /Reply to second prompt/)
    assert.equal(stats.latest, '2026-11-30')
    assert.equal(stats.shareStats.daysCount, 2)
    assert.equal(stats.shareStats.modelsCount, 2)
    assert.equal(stats.rhythmDetail.hours_24.length, 24)
    assert.equal(stats.rhythmDetail.monthly_intensity.length, 12)
    assert.equal(stats.rhythmDetail.shichen_12.length, 12)
    assert.equal(stats.shareStats.activeDays, 2)
    assert.equal(stats.shareStats.longestStreak, 2)
    assert.ok(stats.rhythmDetail.peak_window)
  } finally {
    if (previous === undefined) delete process.env.ANTIGRAVITY_HOME
    else process.env.ANTIGRAVITY_HOME = previous
    rmSync(root, { recursive: true, force: true })
  }
})

test('local digest classifies Antigravity tools into capability buckets and records unknown tools', () => {
  const root = mkdtempSync(join(tmpdir(), 'melete-agy-toolbox-'))
  const previous = process.env.ANTIGRAVITY_HOME
  process.env.ANTIGRAVITY_HOME = root
  try {
    const dir = join(root, 'brain', 'fedcba98-abcd-4abc-abcd-123456789abc')
    mkdirSync(dir, { recursive: true })
    const rows = [
      { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-11-30T21:10:00Z', content: '<USER_REQUEST>检查并运行测试</USER_REQUEST>' },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-11-30T21:10:05Z', tool_calls: [{ name: 'read_file' }, { name: 'edit_file' }, { name: 'run_command' }, { name: 'custom_probe_tool' }] },
      { step_index: 2, source: 'MODEL', type: 'TOOL_RESULT', status: 'ERROR', error: 'boom', tool_name: 'run_command', created_at: '2026-11-30T21:10:06Z' },
      { step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2026-11-30T21:10:12Z', content: '已修复并重新运行测试。' },
    ]
    writeFileSync(join(dir, 'transcript.jsonl'), rows.map(r => JSON.stringify(r)).join('\n'))
    const { text, stats } = buildDigest({ cloud: false })
    assert.equal(stats.toolbox.caps.look.calls, 1)
    assert.equal(stats.toolbox.caps.change.calls, 1)
    assert.equal(stats.toolbox.caps.run.calls, 1)
    assert.equal(stats.toolbox.caps.run.errors, 1)
    assert.equal(stats.toolbox.unknown[0].name, 'custom_probe_tool')
    assert.match(text, /查看：1 次/)
    assert.match(text, /改动：1 次/)
    assert.match(text, /执行：1 次/)
    assert.match(text, /未归类：custom_probe_tool×1/)
  } finally {
    if (previous === undefined) delete process.env.ANTIGRAVITY_HOME
    else process.env.ANTIGRAVITY_HOME = previous
    rmSync(root, { recursive: true, force: true })
  }
})
