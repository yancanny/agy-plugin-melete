import assert from 'node:assert/strict'
import test from 'node:test'
import { exportReviewHtml } from '../src/review-export.js'

test('HTML retains public observations, keeps project names by default, and replaces them smoothly when requested', () => {
  const sampleReview = {
    meta: { lang: null, range: '2026-02-09 ~ 2026-02-10', projects: ['SampleWorkspace', '明光项目'] },
    title: 'Unreviewed title',
    prelude: 'Legacy private synopsis',
    question: 'Legacy private question',
    coda: 'Legacy private conclusion',
    mirrors: [
      null, { dimension: 'H2.2', title: 'Public card', body: '<script>example</script> 在「SampleWorkspace」和明光项目中核对了输入，也对照了 SampleWorkspaceDocs 和项目节奏 repeated source phrase',
        evidence: [{ quote: 'repeated source phrase' }], glossary: [null] },
      { dimension: 'H1.1', domain: 'self', body: 'Misfiled material' },
      { dimension: 'H1.1', title: '自我观察', body: 'Mislabeled material' },
      { dimension: 'Something ambiguous', body: 'Unverified domain' },
    ],
    tooling: { self: { dimension: 'H1.1', body: 'Private tooling' } },
    self: [{ dimension: 'I1.1', body: 'Private sole observation' }],
    advice: { H: [null, { title: 'Public advice', body: 'Check the schedule' }], I: [{ body: 'Private advice' }] },
  }
  const html = exportReviewHtml(sampleReview)
  assert.match(html, /Public card/)
  assert.match(html, /SampleWorkspace/)
  assert.match(html, /明光项目/)
  assert.match(html, /Public advice/)
  assert.match(html, /2026-02-09 ~ 2026-02-10/)
  assert.match(html, /&lt;script&gt;example&lt;\/script&gt;/)
  assert.match(html, /Content-Security-Policy/)
  assert.doesNotMatch(html, /<script>|Unreviewed title|repeated source phrase|Legacy private|Misfiled|Mislabeled|Private tooling|Private sole|Private advice|Unverified domain/)

  const hiddenHtml = exportReviewHtml(sampleReview, { hideProjects: true })
  assert.match(hiddenHtml, /在某项目和某项目中核对了输入，也对照了 SampleWorkspaceDocs 和项目节奏/)
  assert.doesNotMatch(hiddenHtml, /SampleWorkspace(?!Docs)|明光项目|在「」/)
})

test('HTML tolerates malformed optional fields and keeps the separate public summary', () => {
  const html = exportReviewHtml({
    meta: { lang: 'en', generation: { stages: 2 } }, mirrors: {}, society: false,
    ai_side: { mirrors: [{ dimension: 'A1.2', body: 'Public AI observation', glossary: {} }] },
    self: [{ dimension: 'I1.1', body: 'Private marker' }], prelude: 'Public summary', question: 'An example question',
  })
  assert.match(html, /Public AI observation/)
  assert.match(html, /Public summary/)
  assert.match(html, /An example question/)
  assert.doesNotMatch(html, /Private marker/)
})
