import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { runReviewStages } from '../src/review-stages.js'
import { exportReviewHtml } from '../src/review-export.js'
import { isStaticHtml } from '../src/static-html.mjs'
import {
  aiAttributionText,
  buildCoverMeta,
  normalizeFreeReview,
  paginateFreeReview,
  promoFooterHtml,
  promoFooterText,
} from '../src/free-review.mjs'
import { DEFAULT_SETTINGS } from '../src/store.js'
import { loadLens, toMarkdown } from '../src/review.js'

const clientSource = readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8')

function loadClientExports() {
  let mod
  const React = {
    Component: class {},
    createElement: (type, props, ...children) => ({ type, props, children }),
    useEffect() {},
    useRef: value => ({ current: value }),
    useState: value => [typeof value === 'function' ? value() : value, () => {}],
  }
  const window = { __ModuleLoader__: { load: def => { mod = def } } }
  const marker = '    // ---------- 主面板 ----------'
  runInNewContext(
    clientSource.replace(
      marker,
      '    return { ReviewCards, buildShareData, normalizeFreeReviewClient, paginateFreeReviewClient, buildCoverMetaClient, promoFooterTextClient };\n' + marker,
    ),
    { window, navigator: { language: 'zh-CN' } },
  )
  return mod.factory(() => React)
}

function flatten(node) {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap(flatten)
  return [node, ...(node.children || []).flatMap(flatten)]
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') return (node.children || []).map(textOf).join('')
  return ''
}

test('DEFAULT_SETTINGS enables free review by default', () => {
  assert.equal(DEFAULT_SETTINGS.enableFreeReview, true)
})

test('runReviewStages generates standard report + freeReview in one run and stays resilient on failure or card-only', async () => {
  const baseArgs = {
    digest: { text: '- [用户 #1] 「先把测试写完再合并」 · 2026-02-09 · 会话 1234abcd #1\n- [用户 #2] 「跑通验证后再交付」 · 2026-02-09 · 会话 1234abcd #2' },
    range: '2026',
    lang: 'zh',
    sources: ['dsh'],
    lens: loadLens().text,
    lensVersion: loadLens().version,
    parse: JSON.parse,
  }

  const makeHCard = () => ({
    eventTitle: '先把测试写完再合并',
    title: '先立边界的协作者',
    dimension: 'H1.1',
    body: '合成观察正文，先定边界再推进。',
    judgment: '明确提出了验证要求。',
    counterHypothesis: '也可能是单次谨慎。',
    evidence: [
      { quote: '先把测试写完再合并', where: '2026-02-09 · 会话 1234abcd #1' },
      { quote: '跑通验证后再交付', where: '2026-02-09 · 会话 1234abcd #2' },
    ],
  })

  // 1. Enabled -> produces freeReview with prose + optional card in one run
  const stages1 = []
  const ok = await runReviewStages({
    ...baseArgs,
    includeFreeReview: true,
    complete: async (_p, stage) => {
      stages1.push(stage)
      if (stage === 'H') return JSON.stringify({ cards: [makeHCard()] })
      if (stage === 'summary') return JSON.stringify({ title: '2026 协作记录', summary: '这一年你更常先定验证边界再推进。', question: '下一步？' })
      if (stage === 'free') {
        return JSON.stringify({
          title: '一年里的来回',
          blocks: [
            { type: 'prose', text: '这一年你习惯在动工前先把边界和验收方式写明。' },
            { type: 'unknown-widget', body: '遇到未知块也会安全退化为正文，不会丢失内容。' },
          ],
          profileCard: {
            title: '顺手记下',
            items: [{ label: '偏好', text: '先跑通最小样例再扩面。' }],
          },
        })
      }
      return JSON.stringify({ cards: [] })
    },
  })
  assert.ok(stages1.includes('free'))
  assert.ok(ok.body.freeReview)
  assert.equal(ok.body.freeReview.blocks.length, 2)
  assert.equal(ok.body.freeReview.blocks[1].type, 'prose')
  assert.match(ok.body.freeReview.blocks[1].text, /安全退化为正文/)
  assert.equal(ok.body.freeReview.profileCard.items.length, 1)
  assert.match(toMarkdown({ ...ok.body, meta: { format: 'melete@1', lens: '0.9.0', range: '2026', by: 'test', sources: ['dsh'], lang: 'zh' } }), /自由复盘/)

  // 2. Disabled -> skips free stage and leaves no empty freeReview
  const stages2 = []
  const off = await runReviewStages({
    ...baseArgs,
    includeFreeReview: false,
    complete: async (_p, stage) => {
      stages2.push(stage)
      if (stage === 'H') return JSON.stringify({ cards: [makeHCard()] })
      if (stage === 'summary') return JSON.stringify({ title: '无自由页报告', summary: '常规报告总览，完整成立。', question: '' })
      return JSON.stringify({ cards: [] })
    },
  })
  assert.ok(!stages2.includes('free'))
  assert.equal(off.body.freeReview, undefined)

  // 3. Free stage throws -> never blocks standard report
  const resilient = await runReviewStages({
    ...baseArgs,
    includeFreeReview: true,
    complete: async (_p, stage) => {
      if (stage === 'H') return JSON.stringify({ cards: [makeHCard()] })
      if (stage === 'summary') return JSON.stringify({ title: '容错报告', summary: '常规报告总览，完整成立。', question: '' })
      if (stage === 'free') throw new Error('simulated free-review failure')
      return JSON.stringify({ cards: [] })
    },
  })
  assert.equal(resilient.body.title, '容错报告')
  assert.equal(resilient.body.mirrors.length, 1)
  assert.equal(resilient.body.freeReview, undefined)

  assert.equal(normalizeFreeReview({ profileCard: { items: [{ label: '品味', text: '只做卡片不算交付' }] } }), null)
})

test('cover title, timezone stability, cross-year handling, and old report re-export immutability', () => {
  const yearCover = buildCoverMeta({ meta: { rangeKind: 'year', year: 2025, createdAt: '2026-01-01T01:30:00Z', timezone: 'America/Los_Angeles' } }, 'zh')
  assert.equal(yearCover.title, '我和 AI 的 2025')
  assert.equal(yearCover.subtitleDate, '2025.12.31')
  assert.equal(yearCover.footerYear, 2025)

  const monthCover = buildCoverMeta({ meta: { rangeKind: 'month', month: 7, createdAt: '2026-07-18T10:00:00Z', timezone: 'Asia/Shanghai' } }, 'zh')
  assert.equal(monthCover.title, '我和 AI 的 7 月')
  assert.equal(monthCover.subtitleDate, '2026.07.18')
  assert.equal(monthCover.footerYear, 2026)

  const daysCover = buildCoverMeta({ meta: { rangeKind: 'days', days: 30, createdAt: '2026-01-01T02:00:00Z', timezone: 'America/New_York' } }, 'zh')
  assert.equal(daysCover.title, '我和 AI 的这 30 天')
  assert.equal(daysCover.subtitleDate, '2025.12.31')
  assert.equal(daysCover.footerYear, 2025)

  // Re-exporting an old report with saved coverDate / createdYearLocal keeps original date & year even years later
  const oldReview = {
    meta: {
      rangeKind: 'days',
      days: 30,
      createdAt: '2025-11-15T08:00:00Z',
      coverDate: '2025.11.15',
      createdYearLocal: 2025,
      timezone: 'Asia/Shanghai',
    },
  }
  const reexport = buildCoverMeta(oldReview, 'zh')
  assert.equal(reexport.subtitleDate, '2025.11.15')
  assert.equal(reexport.footerYear, 2025)
  assert.equal(buildCoverMeta({ meta: { rangeKind: 'custom', createdAt: '2026-08-01T00:00:00Z', timezone: 'UTC' } }, 'zh').title, '我和 AI 的这段时间')
  assert.equal(buildCoverMeta({ meta: { rangeKind: 'all', createdAt: '2026-08-01T00:00:00Z', timezone: 'UTC' } }, 'zh').title, '我和 AI 的这些日子')
})

test('pagination enforces 4-page cap without padding and keeps prose intact without profileCard', () => {
  const longBlocks = Array.from({ length: 18 }, (_, i) => ({
    type: 'prose',
    text: `第 ${i + 1} 段关于长期协作节奏的自由观察，记录你在拆解需求、核对边界与复盘结论之间的反复权衡。`.repeat(3),
  }))
  const free = normalizeFreeReview({
    title: '长文自由复盘',
    blocks: longBlocks,
    profileCard: { title: '印象', items: [{ label: '习惯', text: '先看真实产物再下结论。' }] },
  })
  const pages = paginateFreeReview(free, { maxPages: 4 })
  assert.ok(pages.length >= 1 && pages.length <= 4)

  const shortFree = normalizeFreeReview({
    title: '短篇',
    blocks: [{ type: 'prose', text: '简短但完整的一段自由正文，不依赖固定卡也能成立。' }],
  })
  const shortPages = paginateFreeReview(shortFree, { maxPages: 4 })
  assert.equal(shortPages.length, 1)
  assert.equal(shortFree.profileCard, undefined)
})

test('all 9 languages have promo footer preserving melete-skill and HTML export stays static with single link', () => {
  const langs = ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt']
  for (const lang of langs) {
    const plain = promoFooterText(lang, 2026)
    const html = promoFooterHtml(lang, 2026)
    assert.ok(plain.includes('melete-skill'), `${lang} plain footer should keep melete-skill`)
    assert.ok(plain.includes('2026'), `${lang} plain footer should include year`)
    assert.ok(html.includes('https://github.com/yancanny/melete-skill'), `${lang} html footer should link melete-skill`)
    assert.ok(aiAttributionText(lang).length > 4)
  }

  const review = {
    meta: { id: '2026-demo', createdAt: '2026-12-20T08:00:00Z', rangeKind: 'year', year: 2026, lang: 'zh', timezone: 'Asia/Shanghai', generation: { stages: 2, freeReview: true, freeReviewSource: 'public-isolated' } },
    title: '合成年度复盘',
    mirrors: [{ dimension: 'H1.1', title: '先立边界', body: '公开观察正文。', evidence: [] }],
    self: [{ dimension: 'I1.1', title: '私密记录', body: '不应泄露的内容。' }],
    self_letter: '私密信件不应出现在公开导出中。',
    freeReview: {
      title: '这一年的节奏',
      blocks: [
        { type: 'prose', text: '把复杂事情拆小之后，推进更稳了。' },
        { type: 'callout', title: '一个瞬间', text: '测试跑通前不提前宣布完成。' },
      ],
      profileCard: { title: '几点印象', items: [{ label: '偏好', text: '直接看差异和结果。' }] },
    },
  }
  const exported = exportReviewHtml(review, { includeSelf: false })
  assert.equal(isStaticHtml(exported), true)
  assert.match(exported, /id="domain-F"/)
  assert.match(exported, /这一年的节奏/)
  assert.match(exported, /由你选用的 AI 生成/)
  assert.doesNotMatch(exported, /私密信件不应出现/)
  const linkMatches = exported.match(/https:\/\/github\.com\/yancanny\/melete-skill/g) || []
  assert.equal(linkMatches.length, 1, 'HTML export should contain melete-skill link exactly once')
})

test('client UI places Free Review tab F after I, omits when absent/card-only, and orders share cards properly', () => {
  const { ReviewCards, buildShareData, promoFooterTextClient } = loadClientExports()
  const reviewWithFree = {
    meta: { id: 'ui-1', generation: { stages: 2 }, createdAt: '2026-12-20T08:00:00Z', rangeKind: 'year', year: 2026, timezone: 'Asia/Shanghai' },
    title: '合成复盘',
    mirrors: [{ dimension: 'H1.1', title: '公开镜子', body: '正文。', evidence: [] }],
    self: [{ dimension: 'I1.1', title: '给自己的信' }],
    freeReview: {
      title: '自由一页',
      blocks: [
        { type: 'prose', text: '独立成立的自由正文。' },
        { type: 'future-experimental-card', text: '未知组件也能退化为安全正文。' },
      ],
      profileCard: { title: '印象', items: [{ label: '变化', text: '更常先验证再下结论。' }] },
    },
  }
  const tree = flatten(ReviewCards({ review: reviewWithFree, t: k => k, style: 'greek', lang: 'zh' }))
  const tabs = tree.filter(n => n.props?.role === 'tab').map(n => textOf(n))
  assert.match(tabs[tabs.length - 1], /自由复盘/)
  assert.match(tabs[tabs.length - 2], /自画像|展签|档案/)

  // The five steps stay visible. A card-only free review does not invent a free page.
  const treeCardOnly = flatten(ReviewCards({
    review: { ...reviewWithFree, freeReview: { profileCard: { items: [{ label: 'x', text: 'only card' }] } } },
    t: k => k, style: 'greek', lang: 'zh',
  }))
  const tabsCardOnly = treeCardOnly.filter(n => n.props?.role === 'tab').map(n => textOf(n))
  assert.equal(tabsCardOnly.length, 5)
  assert.ok(!treeCardOnly.some(n => n.props?.id === 'mel-panel-F'))
  assert.ok(!textOf(treeCardOnly[0]).includes('only card'))

  // Share data has cover title, freePages (<=4), and footerYear
  const share = buildShareData(reviewWithFree, 'zh', {}, { includeSelf: true })
  assert.equal(share.headline, '我和 AI 的 2026')
  assert.equal(share.freePages.length, 1)
  assert.equal(share.footerYear, 2026)
  assert.match(promoFooterTextClient('zh', share.footerYear), /melete-skill/)
  assert.match(promoFooterTextClient('zh', share.footerYear), /2026/)
})

test('regression: public free-review input isolates I domain, HTML respects includeSelf and legacy reports, methodIdeas.url stays static plain text', async () => {
  const captured = []
  const run = await runReviewStages({
    digest: {
      domains: {
        H: '- [用户 #1] 「PUBLIC_H_FACT」 · 2026-03-01 · 会话 1111abcd #1',
        A: '- [AI #1] 「PUBLIC_A_FACT」 · 2026-03-01 · 会话 1111abcd #2',
        S: '- [用户 #2] 「PUBLIC_S_FACT」 · 2026-03-01 · 会话 1111abcd #3',
        I: '- [用户 #3] 「PRIVATE_I_SECRET_FACT」 · 2026-03-01 · 会话 1111abcd #4',
      },
      text: 'PRIVATE_I_SECRET_FACT',
    },
    range: '2026',
    lang: 'zh',
    sources: ['antigravity'],
    lens: loadLens().text,
    lensVersion: loadLens().version,
    parse: JSON.parse,
    includeFreeReview: true,
    complete: async (prompt, stage) => {
      captured.push({ stage, user: prompt.user || '' })
      if (stage === 'H') {
        return JSON.stringify({
          cards: [{
            eventTitle: 'PUBLIC_H_FACT',
            title: '先核对目标的协作者',
            dimension: 'H1.1',
            body: '合成观察正文。',
            judgment: '明确先核对目标。',
            counterHypothesis: '也可能是单次习惯。',
            evidence: [{ quote: 'PUBLIC_H_FACT', where: '2026-03-01 · 会话 1111abcd #1' }],
          }],
        })
      }
      if (stage === 'summary') return JSON.stringify({ title: '隔离测试', summary: '公开总结。', question: '' })
      if (stage === 'free') {
        return JSON.stringify({
          title: '公开自由复盘',
          blocks: [{ type: 'prose', text: '仅基于公开协作材料生成的独立自由复盘正文内容。' }],
        })
      }
      return JSON.stringify({ cards: [] })
    },
  })
  const freeCall = captured.find(c => c.stage === 'free')
  assert.ok(freeCall)
  assert.ok(freeCall.user.includes('PUBLIC_H_FACT'))
  assert.ok(!freeCall.user.includes('PRIVATE_I_SECRET_FACT'))
  assert.equal(run.freeReviewSource, 'public-quotes')

  const trustedReview = {
    meta: {
      id: 'pub-1', createdAt: '2026-12-20T08:00:00Z', rangeKind: 'year', year: 2026, lang: 'zh', timezone: 'UTC',
      project: 'SECRET_PROJ_ALPHA',
      generation: { stages: 2, freeReview: true, freeReviewSource: 'public-isolated' },
    },
    title: '合成复盘',
    mirrors: [{ dimension: 'H1.1', title: '公开镜子', body: '在 SECRET_PROJ_ALPHA 中先确认目标。', evidence: [{ quote: 'PRIVATE_QUOTE_SENTINEL', where: '会话1' }] }],
    self: [{ dimension: 'I1.1', title: '私密卡', body: 'PRIVATE_CARD_BODY' }],
    self_letter: 'SELF_LETTER_SENTINEL_ALPHA',
    methodIdeas: [{ name: '测试方法', why: '用于验证 URL 静态渲染', try: '打开查看', url: 'https://example.com/method-ref' }],
    freeReview: {
      title: '公开自由标题',
      blocks: [
        { type: 'prose', text: 'PUBLIC_FREE_BODY_SENTINEL 来自公开材料。' },
        { type: 'quote', text: '普通公开引句内容。', cite: 'SELF_LETTER_SENTINEL_ALPHA' },
      ],
    },
  }
  const publicHtml = exportReviewHtml(trustedReview, { includeSelf: false, hideProjects: true })
  assert.equal(isStaticHtml(publicHtml), true)
  assert.ok(publicHtml.includes('PUBLIC_FREE_BODY_SENTINEL'))
  assert.ok(!publicHtml.includes('SELF_LETTER_SENTINEL_ALPHA'))
  assert.ok(!publicHtml.includes('SECRET_PROJ_ALPHA'))
  assert.ok(publicHtml.includes('https://example.com/method-ref'))
  assert.deepEqual(publicHtml.match(/<a\s+[^>]*href="https?:\/\/[^"]+"/g) || [], ['<a href="https://github.com/yancanny/melete-skill"'])

  const privateHtml = exportReviewHtml(trustedReview, { includeSelf: true, hideProjects: false })
  assert.ok(privateHtml.includes('SELF_LETTER_SENTINEL_ALPHA'))
  assert.ok(privateHtml.includes('SECRET_PROJ_ALPHA'))

  const legacyReview = {
    ...trustedReview,
    meta: { ...trustedReview.meta, generation: { stages: 2, freeReview: true } },
    freeReview: { title: '旧自由复盘', blocks: [{ type: 'prose', text: 'PARAPHRASED_PRIVATE_FACT_IN_LEGACY_FREE_REVIEW' }] },
  }
  const legacyPublicHtml = exportReviewHtml(legacyReview, { includeSelf: false })
  assert.ok(!legacyPublicHtml.includes('PARAPHRASED_PRIVATE_FACT_IN_LEGACY_FREE_REVIEW'))
  assert.ok(!legacyPublicHtml.includes('id="domain-F"'))
  const legacyFullHtml = exportReviewHtml(legacyReview, { includeSelf: true })
  assert.ok(legacyFullHtml.includes('PARAPHRASED_PRIVATE_FACT_IN_LEGACY_FREE_REVIEW'))
})

test('audit regression: real dist/client.js respects includeSelf, shareBlocks, priority tail, UTC/CJK cover; review-stages excludes shared raw digest and intention', async () => {
  const { buildShareData, normalizeFreeReviewClient, paginateFreeReviewClient, buildCoverMetaClient } = loadClientExports()
  const legacyClientReview = {
    meta: { id: 'lc-1', createdAt: '2026-01-01T00:30:00Z', range: '最近 30 天', generation: { stages: 2, freeReview: true } },
    title: '旧复盘',
    mirrors: [{ dimension: 'H1.1', title: '公开镜子', body: '公开分析正文。', evidence: [] }],
    freeReview: { title: '未隔离自由页', blocks: [{ type: 'prose', text: 'LEGACY_CLIENT_PRIVATE_FREE_SENTINEL 绝不能进入公开分享数据。' }] },
  }
  assert.equal(buildShareData(legacyClientReview, 'zh', {}, { includeSelf: false }).freePages.length, 0)
  assert.equal(buildShareData(legacyClientReview, 'zh', {}, { includeSelf: true }).freePages.length, 1)
  const cov = buildCoverMetaClient(legacyClientReview, 'zh')
  assert.equal(cov.kind, 'days')
  assert.equal(cov.days, 30)
  assert.equal(cov.subtitleDate, '2026.01.01')
  assert.equal(cov.footerYear, 2026)

  const prioFr = normalizeFreeReviewClient({
    title: '优先级测试',
    blocks: [
      { type: 'prose', priority: 3, text: 'LOW_DROP_1 ' + '次要背景说明。'.repeat(28) },
      { type: 'prose', priority: 1, text: 'HIGH_HEAD_KEEP 这是开头的核心观察结论。'.repeat(4) },
      { type: 'prose', priority: 1, text: 'HIGH_TAIL_KEEP 这是结尾的高优先级收束段落。'.repeat(5) },
    ],
  })
  const prioText = paginateFreeReviewClient(prioFr, { maxPages: 4, pageBudget: 420 }).flatMap(p => p.blocks).map(b => b.text || '').join('\n')
  assert.ok(prioText.includes('HIGH_HEAD_KEEP') && prioText.includes('HIGH_TAIL_KEEP'))
  assert.ok(!prioText.includes('…'))

  let freePromptUser = ''
  const sharedRaw = 'PRIVATE_SHARED_RAW_SENTINEL_AGY'
  const privateIntent = 'PRIVATE_INTENTION_SENTINEL_AGY'
  await runReviewStages({
    digest: {
      domains: {
        H: `- [用户 #1] 「${sharedRaw}」 · 2026-03-01 · 会话 1111abcd #1`,
        A: `- [用户 #1] 「${sharedRaw}」 · 2026-03-01 · 会话 1111abcd #1`,
        S: `- [用户 #1] 「${sharedRaw}」 · 2026-03-01 · 会话 1111abcd #1`,
        I: `- [用户 #1] 「${sharedRaw}」 · 2026-03-01 · 会话 1111abcd #1`,
      },
      text: sharedRaw,
    },
    intention: privateIntent,
    range: '2026',
    lang: 'zh',
    sources: ['antigravity'],
    lens: loadLens().text,
    lensVersion: loadLens().version,
    parse: JSON.parse,
    includeFreeReview: true,
    complete: async (prompt, stage) => {
      if (stage === 'H') {
        return JSON.stringify({
          cards: [{
            eventTitle: '公开事件概述',
            title: '先核对的协作者',
            dimension: 'H1.1',
            body: '不含原话的公开分析结论。',
            judgment: '明确先核对。',
            counterHypothesis: '也可能是单次习惯。',
            evidence: [{ quote: sharedRaw, where: '2026-03-01 · 会话 1111abcd #1' }],
          }],
        })
      }
      if (stage === 'summary') return JSON.stringify({ title: '测试', summary: '公开总结。', question: '' })
      if (stage === 'free') {
        freePromptUser = prompt.user || ''
        return JSON.stringify({ title: '公开自由复盘', blocks: [{ type: 'prose', text: '仅基于去原话公开卡片分析生成的自由复盘。' }] })
      }
      return JSON.stringify({ cards: [] })
    },
  })
  assert.ok(freePromptUser.includes('公开事件概述'))
  assert.ok(freePromptUser.includes(sharedRaw))
  assert.ok(!freePromptUser.includes('不含原话的公开分析结论'))
  assert.ok(!freePromptUser.includes(privateIntent))
})

test('free review mode sets target and distinct menu size without changing domain counts', async () => {
  const { freeReviewPrompt } = await import('../src/review-stages.js')
  for (const [freeReviewMode, target, count] of [['balanced', '6–9', 12], ['flagship', '8–12', 16]]) {
    const { system } = freeReviewPrompt({ digest: 'sample', lang: 'zh', menuSeed: 'fixed', freeReviewMode })
    assert.ok(system.includes(target + ' 张'))
    assert.equal(new Set([...system.matchAll(/^- (\w+)/gm)].map(m => m[1])).size, count)
  }
})
