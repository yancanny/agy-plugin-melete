import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { join, win32 } from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import { exportReviewHtml } from '../src/review-export.js'
import { revealCommand } from '../src/store.js'

test('HTML includes sealed self-observation by default, excludes it when includeSelf is false, and replaces project names on request', () => {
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
  assert.match(html, /<details class="envelope">/)
  assert.match(html, /Private sole observation/)
  assert.match(html, /repeated source phrase/)
  assert.match(html, /popovertarget="ev-pop-/)
  assert.doesNotMatch(html, /<script>|Unreviewed title|Private tooling|Unverified domain/)

  const publicOnlyHtml = exportReviewHtml(sampleReview, { includeSelf: false })
  assert.doesNotMatch(publicOnlyHtml, /<script>|Unreviewed title|Legacy private|Misfiled|Mislabeled|Private tooling|Private sole|Private advice|Unverified domain/)

  const hiddenHtml = exportReviewHtml(sampleReview, { hideProjects: true })
  assert.match(hiddenHtml, /在某项目和某项目中核对了输入，也对照了 SampleWorkspaceDocs 和项目节奏/)
  assert.doesNotMatch(hiddenHtml, /SampleWorkspace(?!Docs)|明光项目|在「」/)
})

test('HTML tolerates malformed optional fields and keeps the separate public summary', () => {
  const review = {
    meta: { lang: 'en', generation: { stages: 2 } }, mirrors: {}, society: false,
    ai_side: { mirrors: [{ dimension: 'A1.2', body: 'Public AI observation', glossary: {} }] },
    self: [{ dimension: 'I1.1', body: 'Private marker' }], prelude: 'Public summary', question: 'An example question',
  }
  const html = exportReviewHtml(review)
  assert.match(html, /Public AI observation/)
  assert.match(html, /Public summary/)
  assert.match(html, /An example question/)
  assert.match(html, /Private marker/)
  assert.doesNotMatch(exportReviewHtml(review, { includeSelf: false }), /Private marker/)
})

test('named exports opt in at the observation and exclude unconfirmed identities and private questions when includeSelf is false', () => {
  const review = {
    meta: { lang: 'en', generation: { stages: 2 } },
    ai_side: { mirrors: [{
      dimension: 'A1.1', title: 'Checked the result', body: 'FixtureAlpha and FixtureUncertain reported progress.',
      evidence: [
        { identity: { host: 'DSH', model: 'FixtureAlpha', basis: 'event', role: 'assistant' } },
        { identity: { model: 'FixtureUncertain' } },
      ],
    }] },
    chapterQuestions: { I: 'Synthetic private chapter question' },
  }
  assert.doesNotMatch(exportReviewHtml(review, { includeSelf: false }), /FixtureAlpha|FixtureUncertain|Synthetic private chapter/)
  const named = exportReviewHtml(review, { showVerifiedSources: true, includeSelf: false })
  assert.match(named, /DSH · FixtureAlpha/)
  assert.match(named, /without review or endorsement/)
  assert.doesNotMatch(named, /FixtureUncertain|Synthetic private chapter/)
})

test('revealCommand builds cross-platform file reveal commands for macOS and Windows', () => {
  assert.deepEqual(revealCommand('/tmp/shares/report.html', 'darwin', true), { cmd: 'open', args: ['-R', '/tmp/shares/report.html'] })
  assert.deepEqual(revealCommand('C:/Users/me/.melete/shares/report.html', 'win32', true), {
    cmd: 'explorer.exe',
    args: ['/select,C:\\Users\\me\\.melete\\shares\\report.html'],
  })
})

test('directory reveal opens the directory on each desktop platform', t => {
  const dir = mkdtempSync(join(tmpdir(), 'melete-reveal-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.deepEqual(revealCommand(dir, 'darwin'), { cmd: 'open', args: [dir] })
  assert.deepEqual(revealCommand(dir, 'win32'), { cmd: 'explorer.exe', args: [win32.normalize(dir)] })
  assert.deepEqual(revealCommand(dir, 'linux'), { cmd: 'xdg-open', args: [dir] })
})

test('detailed HTML preserves dual-title paragraph breaks and localizes H/A/S domains in 9 languages', () => {
  const review = {
    meta: { lang: 'ko', range: '2026-01-01 ~ 2026-12-20', generation: { stages: 2 } },
    mirrors: [{
      dimension: 'H1.1',
      title: '판단 제목',
      eventTitle: '사건 요약 한 문장.',
      body: '사건 요약 한 문장.\n\n여기가 둘째 문단 분석입니다.',
    }],
    ai_side: { mirrors: [{ dimension: 'A1.1', title: 'AI 판단', body: 'AI 쪽 상세.' }] },
    society: [{ dimension: 'S1.1', title: '사회 판단', body: '외부 접점.' }],
  }
  const html = exportReviewHtml(review)
  assert.match(html, /사건 요약 한 문장\.\n\n여기가 둘째 문단 분석입니다\./)
  assert.match(html, /당신의 사용법/)
  assert.match(html, /AI의 모습/)
  assert.match(html, /사회적 상호작용/)
  assert.doesNotMatch(html, />How you use AI</)
})
