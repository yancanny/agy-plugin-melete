import test from 'node:test'
import assert from 'node:assert/strict'
import { loadLens, toMarkdown } from '../src/review.js'
import { domainPrompt, runReviewStages } from '../src/review-stages.js'
import { composeCardBody, titleIssue } from '../src/card-contract.js'

const where1 = '2026-02-09 · 会话 1234abcd #1'
const where2 = '2026-02-09 · 会话 1234abcd #2'
const raw1 = 'Synthetic original prompt for the first request'
const raw2 = 'Synthetic original prompt for the second request'
const digest = { text: `- [用户 #1] 「${raw1}」 · ${where1}\n- [用户 #2] 「${raw2}」 · ${where2}` }
const makeCard = dimension => ({
  dimension, eventTitle: 'Synthetic event', title: 'High-agency systems observer', body: 'Clear checks reduced rework.\n\n' + raw1, mechanism: 'Task framing helped.',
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
    assert.equal(body.mirrors[0].eventTitle, 'Synthetic event')
    assert.equal(body.mirrors[0].body, 'Synthetic event\n\nClear checks reduced rework.\n\n' + raw1)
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

test('invalid JSON retries only the affected stage and counts both model calls', async () => {
  const calls = []
  let firstRequest
  const result = await runReviewStages({
    lens: loadLens().text, digest, lang: 'en', enabled: false, parse: JSON.parse, parallel: true,
    complete: async (prompt, stage) => {
      calls.push(stage)
      if (stage === 'A') {
        if (!firstRequest) {
          firstRequest = prompt
          return '{broken json'
        }
        assert.equal(prompt.user, firstRequest.user)
        assert.match(prompt.system, /完整、语法有效的 JSON 对象/)
        assert.match(prompt.system, /最多写六张/)
        return JSON.stringify({ cards: [makeCard('A1.1')] })
      }
      if (stage === 'summary') return '{"summary":"Summary","question":""}'
      return '{"cards":[]}'
    },
  })
  assert.deepEqual(calls, ['H', 'A', 'S', 'I', 'A', 'summary'])
  assert.equal(result.completions.length, 6)
  assert.equal(result.body.ai_side.mirrors.length, 1)
})

test('persistent invalid JSON still fails after two calls to the affected stage', async () => {
  let calls = 0
  await assert.rejects(runReviewStages({
    lens: loadLens().text, digest, lang: 'zh', enabled: false, parse: JSON.parse,
    complete: async () => { calls++; return '{broken json' },
  }), { stage: 'H', diagCode: 'invalid-json' })
  assert.equal(calls, 2)
})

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
              dimension: 'A1.1', eventTitle: 'Event one', title: 'High-agency systems observer', body: 'Valid body.', mechanism: 'Mech.',
              judgment: 'J', counterHypothesis: 'C',
              evidence: [
                { id: 'E02', hint: 'verifi' },
                { id: 'E03', hint: 'paused' },
              ],
            },
            {
              dimension: 'A1.2', eventTitle: 'Event two', title: 'High-agency systems observer', body: 'Bad body.', mechanism: 'Mech.',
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

test('summary uses only short attested scenes from public cards, with private records sealed',async()=>{
  const {body}=await runReviewStages({lens:loadLens().text,digest,lang:'zh',enabled:true,parse:JSON.parse,
    complete:async(prompt,stage)=>{
      if(stage==='summary'){
        const cards=JSON.parse(prompt.user).cards
        assert.equal(cards.length,2)
        assert.equal(cards[0].excerpt,'first request')
        assert.equal(cards[0].moment,'检查了四份答辩稿')
        assert.ok(!cards[1].excerpt)
        assert.doesNotMatch(prompt.user,/made-up|PRIVATE|1234abcd|Synthetic original/)
        return JSON.stringify({summary:'翻到「first request」时，你回去检查了四份稿。',question:'',shareCoverNote:'first request'})
      }
      assert.match(prompt.system,/反差、变化、坚持、交锋、代价、意外、回响、留念/)
      return JSON.stringify({cards:stage==='S'?[]:[{...makeCard(stage+'1.1'),body:stage==='H'?'你说「first request」':'你说「made-up」',shareMoment:stage==='I'?'PRIVATE':'检查了四份答辩稿'}]})
    }})
  assert.match(body.prelude,/first request/)
  assert.equal(body.shareCoverNote,'')
})

test('two matching pieces of evidence never create a unique short quotation in the summary',async()=>{
 await runReviewStages({lens:loadLens().text,digest,lang:'en',enabled:true,parse:JSON.parse,
  complete:async(prompt,stage)=>{
   if(stage==='summary'){
    const [card]=JSON.parse(prompt.user).cards
    assert.equal(card.excerpt,undefined)
    assert.doesNotMatch(prompt.user,/original prompt/)
    return JSON.stringify({summary:'Two entries.',question:''})
   }
   return JSON.stringify({cards:stage==='A'?[{...makeCard('A1.1'),body:'The two lines say “original prompt”.'}]:[]})
  }})
})

test('new cards keep eventTitle, flexible judgment title, plain-language prompt, and strip academic citations', () => {
  const lens = loadLens().text
  const promptH = domainPrompt({ domain: 'H', lens, digest, intention: '', lang: 'zh' })
  assert.match(promptH.user, /"eventTitle"/)
  assert.match(promptH.user, /两端：你带着方向来/)
  assert.match(promptH.system, /4–16 个汉字/)
  assert.doesNotMatch(promptH.system, /资深心理咨询师|高版本治理意识|名词性类型判断/)
  const promptA = domainPrompt({ domain: 'A', lens, digest, intention: '', lang: 'zh' })
  assert.match(promptA.user, /"polarity"/)
  assert.doesNotMatch(promptA.user, /KarenBench|XSTest|Turns to Respect|sycophancy|paternalism|intent judging|calibrated|non-deceptive|- 依据：/)
})

test('title contract allows varied punchy or caring titles while rejecting stiff, event, question and advice shapes', () => {
  const event = '把编码、翻译、制图这类可验证的活大批量交出去，但选题和风格留给自己'
  assert.equal(titleIssue(event, '放手不放闸'), '')
  assert.equal(titleIssue(event, '你嘴上说“再看看”，其实已经累了'), '')
  assert.equal(titleIssue(event, '你喊一句“不对”，AI 立刻挪回去了'), '')
  assert.equal(titleIssue(event, '先把边界画死，才肯放心放手'), '')
  assert.equal(titleIssue(event, event), 'title-equals-event')
  assert.equal(titleIssue(event, '你更倾向先厘清结构再动手，介入点选在动词上'), 'title-behavior-sentence')
  assert.equal(titleIssue(event, '你经常会把事情做完吗？'), 'title-question')
  assert.equal(titleIssue(event, '建议下次先写清验收标准'), 'title-advice')
  assert.equal(composeCardBody('  Event line  ', '\nAnalysis\n'), 'Event line\n\nAnalysis')
})

test('domain A preserves optional polarity and strips invalid values', async () => {
  const result = await runReviewStages({
    lens: loadLens().text, digest, lang: 'zh', enabled: false, parse: JSON.parse,
    complete: async (_prompt, stage) => {
      if (stage === 'A') {
        return JSON.stringify({
          cards: [
            { ...makeCard('A1.1'), title: '材料空着也硬写完', polarity: 'critical' },
            { ...makeCard('A2.2'), title: '先核了表再开口', polarity: 'positive' },
            { ...makeCard('A1.2'), title: '看情况收口', polarity: 'weird' },
          ],
        })
      }
      if (stage === 'summary') return JSON.stringify({ summary: '摘要', question: '' })
      return '{"cards":[]}'
    },
  })
  assert.deepEqual(result.body.ai_side.mirrors.map(c => c.polarity), ['critical', 'positive', undefined])
})

test('a bad title pair is repaired once for only that card and never silently reused', async () => {
  const calls = []
  let repairRows
  const result = await runReviewStages({
    lens: loadLens().text, digest, lang: 'en', enabled: false, parse: JSON.parse,
    complete: async (prompt, stage) => {
      calls.push(stage)
      if (stage === 'H') {
        const card = makeCard('H1.1')
        card.eventTitle = 'The same event line'
        card.title = 'The same event line'
        card.body = 'Analysis text.'
        return JSON.stringify({ cards: [card] })
      }
      if (stage === 'title-repair') {
        const payload = JSON.parse(prompt.user)
        repairRows = payload.cards
        assert.equal(payload.cards.length, 1)
        assert.match(payload.cards[0].issue, /相同|title/)
        assert.equal(payload.cards[0].analysis, 'Analysis text.')
        return JSON.stringify({ cards: [{ index: 0, eventTitle: 'The same event line', title: 'High-agency systems observer' }] })
      }
      if (stage === 'summary') return JSON.stringify({ summary: 'Summary.', question: '' })
      return '{"cards":[]}'
    },
  })
  assert.deepEqual(calls, ['H', 'title-repair', 'A', 'S', 'I', 'summary'])
  assert.equal(repairRows?.length, 1)
  assert.equal(calls.filter(stage => stage === 'H').length, 1)
  assert.equal(calls.filter(stage => stage === 'title-repair').length, 1)
  const card = result.body.mirrors[0]
  assert.equal(card.eventTitle, 'The same event line')
  assert.equal(card.title, 'High-agency systems observer')
  assert.equal(card.body, 'The same event line\n\nAnalysis text.')
})

test('one verified quotation is enough for an event-level card', async () => {
  const result = await runReviewStages({
    lens: loadLens().text, digest, lang: 'zh', enabled: false, parse: JSON.parse,
    complete: async (prompt, stage) => {
      if (stage === 'H') {
        const card = makeCard('H1.1')
        card.evidence = [{ quote: raw1, where: where1 }]
        return JSON.stringify({ cards: [card] })
      }
      if (stage === 'summary') return JSON.stringify({ summary: '摘要', question: '' })
      return '{"cards":[]}'
    },
  })
  assert.equal(result.body.mirrors.length, 1)
  assert.equal(result.body.mirrors[0].evidence.length, 1)
})
