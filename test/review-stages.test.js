import test from 'node:test'
import assert from 'node:assert/strict'
import { loadLens, toMarkdown } from '../src/review.js'
import { domainPrompt, runReviewStages } from '../src/review-stages.js'

const where1 = '2026-02-09 · 会话 1234abcd #1'
const where2 = '2026-02-09 · 会话 1234abcd #2'
const raw1 = 'Synthetic original prompt for the first request'
const raw2 = 'Synthetic original prompt for the second request'
const digest = { text: `- [用户 #1] 「${raw1}」 · ${where1}\n- [用户 #2] 「${raw2}」 · ${where2}` }
const makeCard = dimension => ({
  dimension, title: 'Synthetic observation', body: 'Clear checks reduced rework. ' + raw1, mechanism: 'Task framing helped.',
  glossary: [{ term: 'Task framing', definition: 'State the goal clearly.' }, { term: 'Unused', definition: 'Skip' }],
  judgment: 'The request gave the model a clear goal.', counterHypothesis: 'It may have inferred the goal.',
  evidence: [{ quote: raw1, where: where1 }, { quote: raw2, where: where2 }, { quote: raw2, where: where1 }],
})
for (const enabled of [false, true]) {
  test(`four domains and summary, annotations ${enabled ? 'enabled' : 'disabled'}`, async () => {
    const calls = []
    const stageEvents = []
    const quote = { id: 'sample', text: 'Synthetic maxim', from: 'Synthetic source' }
    const { body } = await runReviewStages({
      lens: loadLens().text, digest, lang: 'en', enabled, parse: JSON.parse, maximBank: [quote], parallel: true,
      onStage: (stage, state) => stageEvents.push([stage, state]),
      complete: async (prompt, stage) => {
        calls.push(stage)
        if (stage === 'summary') {
          assert.equal(prompt.user.includes(raw1), false)
          assert.equal(prompt.user.includes(raw2), false)
          assert.equal(prompt.user.includes(where1), false)
          assert.equal(prompt.user.includes('PRIVATE'), false)
          assert.equal(prompt.user.includes('Synthetic maxim'), enabled)
          return JSON.stringify({ title: 'Synthetic report', summary: 'The requests were specific.', question: 'Which check saved time?',
            annotations: [{ id: 'H1', highlight: 'Clear checks reduced rework.', maximId: 'sample' },
              { id: 'A1', highlight: 'Made up.', maximId: 'missing' }] })
        }
        assert.match(prompt.user, new RegExp('\\| \\*\\*' + stage + '1'))
        assert.doesNotMatch(prompt.system, /\{.*maxim|8\s*\/\s*4/)
        const card = makeCard(stage + '1.1')
        if (stage === 'I') card.body = 'PRIVATE'
        return JSON.stringify({ chapterQuestion: stage + ' follow-up?', cards: stage === 'H' ? Array.from({ length: 9 }, (_, index) => ({
          ...card, dimension: 'H' + (index % 5 + 1) + '.1',
        })) : [card], advice: [{ title: 'A check', body: 'Try one check.' }] })
      },
    })
    assert.deepEqual(calls, ['H', 'A', 'S', 'I', 'summary'])
    assert.deepEqual(stageEvents.filter(([, state]) => state === 'running').map(([stage]) => stage), ['H', 'A', 'S', 'I', 'summary'])
    assert.deepEqual(stageEvents.filter(([, state]) => state === 'done').map(([stage]) => stage).sort(), ['A', 'H', 'I', 'S', 'summary'])
    for (const stage of ['H', 'A', 'S', 'I', 'summary']) {
      const runningAt = stageEvents.findIndex(event => event[0] === stage && event[1] === 'running')
      const doneAt = stageEvents.findIndex(event => event[0] === stage && event[1] === 'done')
      assert.ok(runningAt >= 0 && doneAt > runningAt)
    }
    assert.equal(body.mirrors.length, 9)
    assert.equal(body.mirrors[0].highlight, enabled ? 'Clear checks reduced rework.' : undefined)
    assert.equal(body.mirrors[0].maxim?.text, enabled ? quote.text : undefined)
    assert.equal(body.ai_side.mirrors[0].highlight, undefined)
    assert.equal(body.ai_side.mirrors[0].maxim, undefined)
    assert.equal(body.mirrors[0].glossary.length, 1)
    assert.equal(body.mirrors[0].evidence.length, 2)
    assert.equal(body.self.length, 1)
    assert.equal(body.advice.I.length, 1)
    assert.deepEqual(body.chapterQuestions, { H: 'H follow-up?', A: 'A follow-up?', S: 'S follow-up?', I: 'I follow-up?' })
    assert.match(toMarkdown({ ...body, meta: { sources: [], lang: 'en' } }), /Task framing/)
  })
}


test('ordinary paired replies can support an AI finding but cannot support a self observation', async () => {
  const first = 'The assistant checked the synthetic date.'
  const second = 'The assistant listed the synthetic changes.'
  const text = [
    `- [用户 #1] 「${raw1}」 · ${where1}`,
    `  ↳ [AI #2] 「${first}」 · ${where2}`,
    `  ↳ [AI #3] 「${second}」 · ${where2.replace('#2', '#3')}`,
  ].join('\n')
  const { body } = await runReviewStages({
    lens: loadLens().text, digest: { text, attribution: {
      '1234abcd#2': { host: 'DSH', role: 'assistant', model: 'TestModel Alpha', basis: 'request' },
    } }, lang: 'en', enabled: false, parse: JSON.parse,
    complete: async (prompt, stage) => {
      if (stage === 'summary') {
        assert.doesNotMatch(prompt.user, /assistant checked/)
        return JSON.stringify({ summary: first + ' The comparison was brief.', question: '' })
      }
      if (stage !== 'A' && stage !== 'I') return '{"cards":[]}'
      const card = makeCard(stage + '1.1')
      card.evidence = [{ quote: first, where: where2 }, { quote: second, where: where2.replace('#2', '#3') }]
      if (stage === 'A') assert.match(prompt.user, /TestModel Alpha/)
      return JSON.stringify({ cards: [card] })
    },
  })
  assert.equal(body.ai_side.mirrors.length, 1)
  assert.equal(body.self.length, 0)
  assert.equal(body.ai_side.mirrors[0].evidence[0].identity.model, 'TestModel Alpha')
  assert.equal(body.ai_side.mirrors[0].evidence[1].identity, undefined)
  assert.equal(body.prelude, 'The comparison was brief.')
})

test('a self-only report skips the public summary call', async () => {
  const calls = []
  const { body, completions } = await runReviewStages({
    lens: loadLens().text, digest, lang: 'en', enabled: true, parse: JSON.parse,
    complete: async (prompt, stage) => {
      calls.push(stage)
      return JSON.stringify({ cards: stage === 'I' ? [makeCard('I1.1')] : [] })
    },
  })
  assert.deepEqual(calls, ['H', 'A', 'S', 'I'])
  assert.equal(completions.length, 4)
  assert.equal(body.self.length, 1)
  assert.equal(body.prelude, '')
  assert.equal(body.question, '')
})


test('short evidence references [E01] + anchor hint restore full citations, reject cross-refs, and never persist short IDs', async () => {
  const first = 'The assistant verified the build log carefully.'
  const second = 'The assistant paused before modifying config files.'
  const mixed = [
    `- [用户 #1] 「${raw1}」 · ${where1}`,
    `  ↳ [AI #2] 「${first}」 · ${where2}`,
    `  ↳ [AI #3] 「${second}」 · ${where2.replace('#2', '#3')}`,
  ].join('\n')
  const { body } = await runReviewStages({
    lens: loadLens().text,
    digest: {
      text: mixed,
      attribution: { '1234abcd#2': { host: 'DSH', role: 'assistant', model: 'SynthModel', basis: 'event' } },
    },
    lang: 'ko',
    enabled: false,
    parse: JSON.parse,
    complete: async (prompt, stage) => {
      if (stage === 'summary') return JSON.stringify({ title: 'Short Ref Report', summary: 'Summary.', question: 'Q?' })
      if (stage === 'A') {
        assert.match(prompt.system, /한국어/)
        assert.match(prompt.user, /\[E02\]/)
        return JSON.stringify({
          cards: [
            {
              dimension: 'A1.1', title: 'Valid short refs', body: 'Valid body.', mechanism: 'Mech.',
              judgment: 'J', counterHypothesis: 'C',
              evidence: [
                { id: 'E02', hint: 'verifi' },
                { id: 'E03', hint: 'paused' },
              ],
            },
            {
              dimension: 'A1.2', title: 'Cross-referenced hint must fail', body: 'Bad body.', mechanism: 'Mech.',
              judgment: 'J', counterHypothesis: 'C',
              evidence: [
                { id: 'E02', hint: 'paused' }, // E02 paired with E03's hint -> must be rejected!
                { id: 'E99', hint: 'verifi' },  // non-existent ID -> must be rejected!
              ],
            },
          ],
        })
      }
      return '{"cards":[]}'
    },
  })
  assert.equal(body.ai_side.mirrors.length, 1)
  const ev = body.ai_side.mirrors[0].evidence
  assert.equal(ev.length, 2)
  assert.equal(ev[0].quote, first)
  assert.equal(ev[0].where, where2)
  assert.equal(ev[0].identity?.model, 'SynthModel')
  assert.equal('id' in ev[0], false)
  assert.equal('hint' in ev[0], false)
  assert.equal(ev[1].quote, second)
})

test('public domains H/A/S share byte-identical prompt prefixes for Prefix Cache while domain I strictly excludes AI replies', () => {
  const lens = loadLens().text
  const mixed = [
    `- [用户 #1] 「${raw1}」 · ${where1}`,
    'Unstructured assistant continuation and private metadata',
    `  ↳ [AI #2] 「Assistant reply that must never enter domain I」 · ${where2}`,
    `- [用户 #3] 「${raw2}」 · ${where2.replace('#2', '#3')}`,
  ].join('\n')
  const pH = domainPrompt({ domain: 'H', lens, digest: mixed, intention: 'Ship cleanly', lang: 'zh' })
  const pA = domainPrompt({ domain: 'A', lens, digest: mixed, intention: 'Ship cleanly', lang: 'zh' })
  const pS = domainPrompt({ domain: 'S', lens, digest: mixed, intention: 'Ship cleanly', lang: 'zh' })
  const pI = domainPrompt({ domain: 'I', lens, digest: mixed, intention: 'Ship cleanly', lang: 'zh' })

  const prefix = prompt => Buffer.from(prompt.system + '\n' + prompt.user.split('【本域任务】')[0])
  assert.deepEqual(prefix(pH), prefix(pA))
  assert.deepEqual(prefix(pA), prefix(pS))
  assert.notEqual(pH.user, pS.user)

  // Domain I strictly isolates user-only lines and excludes AI replies & intention
  assert.doesNotMatch(pI.user, /Assistant reply that must never enter domain I/)
  assert.doesNotMatch(pI.user, /Ship cleanly|Unstructured assistant continuation/)
  assert.match(pI.user, /Synthetic original prompt for the first request/)
  assert.match(pI.user, /Synthetic original prompt for the second request/)
})
