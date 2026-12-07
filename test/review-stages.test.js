import test from 'node:test'
import assert from 'node:assert/strict'
import { loadLens, toMarkdown } from '../src/review.js'
import { runReviewStages } from '../src/review-stages.js'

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
    const quote = { id: 'sample', text: 'Synthetic maxim', from: 'Synthetic source' }
    const { body } = await runReviewStages({
      lens: loadLens().text, digest, lang: 'en', enabled, parse: JSON.parse, maximBank: [quote], parallel: true,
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
        assert.match(prompt.system, new RegExp('\\| \\*\\*' + stage + '1'))
        assert.doesNotMatch(prompt.system, /\{.*maxim|8\s*\/\s*4/)
        const card = makeCard(stage + '1.1')
        if (stage === 'I') card.body = 'PRIVATE'
        return JSON.stringify({ chapterQuestion: stage + ' follow-up?', cards: stage === 'H' ? Array.from({ length: 9 }, (_, index) => ({
          ...card, dimension: 'H' + (index % 5 + 1) + '.1',
        })) : [card], advice: [{ title: 'A check', body: 'Try one check.' }] })
      },
    })
    assert.deepEqual(calls, ['H', 'A', 'S', 'I', 'summary'])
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
