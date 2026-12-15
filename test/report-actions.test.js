import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { contextForReview, exportReviewHtml } from '../src/report-actions.js'
import { normalize, toMarkdown } from '../src/review.js'

test('citation lookup is limited to saved evidence, nearby messages and report dates', () => {
  const root = mkdtempSync(join(tmpdir(), 'melete-citations-'))
  const previous = process.env.ANTIGRAVITY_HOME
  process.env.ANTIGRAVITY_HOME = root
  const id = '1234abcd-1234-4abc-8abc-123456789abc'
  const where = '2026-02-12 · 会话 1234abcd #2'
  const cutoff = new Date(2026, 1, 12, 12).getTime()
  const report = { meta: { range: '2026-02-12 ~ 2026-02-12', rangeBounds: { since: new Date(2026, 1, 12).getTime(), until: cutoff } }, mirrors: [
    { dimension: 'H2.2', evidence: [{ where, quote: 'Check twice' }] },
  ] }
  try {
    const writeLog = (sessionId, rows) => {
      const dir = join(root, 'brain', sessionId)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'transcript.jsonl'), rows.map(([step_index, content, day = 12, hour = 12]) => JSON.stringify({
        type: 'USER_INPUT', source: 'USER_EXPLICIT', step_index, content, created_at: new Date(2026, 1, day, hour).toISOString(),
      })).join('\n'))
    }
    writeLog(id, [[0, 'Prior day', 11], [1, ['sample', 'example.test'].join('@')], [2, 'Check twice'], [3, 'Use the schedule'], [4, 'Far away'], [5, 'After report cutoff', 12, 13]])
    assert.equal(contextForReview(report, where + ' ').found, false)
    const result = contextForReview(report, where)
    assert.deepEqual(result.items.map(r => [r.seq, r.text]), [[1, '[邮箱]'], [2, 'Check twice'], [3, 'Use the schedule'], [4, 'Far away']])
    assert.equal(result.items[1].isTarget, true)
    writeLog(id, [[2, 'Check twice'], [3, 'After report cutoff', 12, 13]])
    assert.deepEqual(contextForReview(report, where).items.map(item => item.text), ['Check twice'])
    writeLog('1234abcd-9999-4abc-8abc-123456789abc', [[2, 'Check twice']])
    assert.deepEqual(contextForReview(report, where).items.map(item => item.text), ['Check twice'])
  } finally {
    if (previous === undefined) delete process.env.ANTIGRAVITY_HOME
    else process.env.ANTIGRAVITY_HOME = previous
    rmSync(root, { recursive: true, force: true })
  }
})

test('report export includes sealed self reflections by default and excludes them when includeSelf is false', () => {
  const review = {
    meta: { lang: 'en' },
    title: 'Unknown Project',
    mirrors: [
      { dimension: 'H2.2', body: ['<script>example</script>', ['sample', 'example.test'].join('@'), '1234abcd #2'].join(' '), evidence: [{ quote: 'quoted words' }] },
      { dimension: 'I1.1', body: 'self reflection' },
      { dimension: 'A1.1', domain: 'I', body: 'misfiled self reflection' },
    ],
    inner: [{ dimension: 'I1.2', body: 'inner reflection' }],
  }
  const html = exportReviewHtml(review)
  assert.match(html, /&lt;script&gt;example&lt;\/script&gt;/)
  assert.match(html, /<details class="envelope">/)
  assert.match(html, /self reflection/)
  assert.match(html, /quoted words/)
  assert.doesNotMatch(html, /<script>|example.test|1234abcd|#2\b|Unknown Project/)

  const publicOnly = exportReviewHtml(review, { includeSelf: false })
  assert.doesNotMatch(publicOnly, /<script>|example.test|1234abcd|#2\b|reflection|Unknown Project/)
})

test('new reports preserve article and postcard fields while omitting private or unsupported observations', () => {
  const report = normalize({
    title: 'A second pass',
    prelude: 'We set the schedule beside the poster.',
    coda: 'The second date stayed in the margin.',
    mirrors: [{ title: 'The private card', dimension: 'I2.1' }],
    share: { lines: ['I read the schedule', 'I checked the date', 'I made a note', 'Discard this fourth line'] },
    tooling: { ai: { title: 'Unsupported', dimension: 'A2.1', evidence: [{ quote: 'Once' }] } },
  }, { lang: 'en' })
  assert.deepEqual(report.mirrors, [])
  assert.equal(report.tooling.ai, null)
  assert.equal(report.share.lines.length, 3)
  const md = toMarkdown({ ...report, meta: { sources: ['antigravity'], lang: 'en' } })
  for (const text of [report.prelude, report.coda, ...report.share.lines]) assert.ok(md.includes(text))
  assert.doesNotMatch(md, /Discard|private card|Unsupported/)
})
