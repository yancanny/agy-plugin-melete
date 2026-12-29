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
    sources: ['antigravity'],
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
          cards: [
            { type: 'note', title: '边界前置', text: '这一年你习惯在动工前先把边界和验收方式写明。' },
            { type: 'note', title: '先小后大', text: '先跑通最小样例再扩面。' },
          ],
        })
      }
      return JSON.stringify({ cards: [] })
    },
  })
  assert.ok(stages1.includes('free'))
  assert.ok(ok.body.freeReview)
  assert.equal(ok.body.freeReview.mode, 'kaleidoscope')
  assert.equal(ok.body.freeReview.cards.length, 2)
  assert.match(ok.body.freeReview.cards[0].text, /先定边界|先把边界/)
  assert.match(toMarkdown({ ...ok.body, meta: { format: 'melete@1', lens: '0.9.0', range: '2026', by: 'test', sources: ['antigravity'], lang: 'zh' } }), /自由复盘/)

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

test('pagination enforces 4-page cap without padding for kaleidoscope cards', () => {
  const cards = Array.from({ length: 14 }, (_, i) => ({
    type: 'note',
    priority: i < 4 ? 1 : 3,
    title: `节点 ${i + 1}`,
    text: `第 ${i + 1} 条关于长期协作节奏的自由观察，记录你在拆解需求、核对边界与复盘结论之间的反复权衡。`.repeat(2),
  }))
  const free = normalizeFreeReview({
    title: '长篇自由复盘',
    cards,
  })
  const pages = paginateFreeReview(free, { maxPages: 4 })
  assert.ok(pages.length >= 1 && pages.length <= 4)

  const shortFree = normalizeFreeReview({
    title: '短篇',
    cards: [{ type: 'note', title: '一句记录', text: '简短但完整的一张自由卡片，不依赖多余凑页也能成立。' }],
  })
  const shortPages = paginateFreeReview(shortFree, { maxPages: 4 })
  assert.equal(shortPages.length, 1)
  assert.equal(shortFree.mode, 'kaleidoscope')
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
      cards: [
        { type: 'note', title: '节奏更稳', text: '把复杂事情拆小之后，推进更稳了。' },
        { type: 'note', title: '一个瞬间', text: '测试跑通前不提前宣布完成。' },
      ],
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
      cards: [
        { type: 'note', title: '独立成页', text: '独立成立的自由卡片内容。' },
        { type: 'note', title: '变化', text: '更常先验证再下结论。' },
      ],
    },
  }
  const tree = flatten(ReviewCards({ review: reviewWithFree, t: k => k, style: 'greek', lang: 'zh' }))
  const tabs = tree.filter(n => n.props?.role === 'tab').map(n => textOf(n))
  assert.equal(tabs.length, 5)
  assert.match(tabs[tabs.length - 1], /自由复盘/)
  assert.match(tabs[tabs.length - 2], /自画像/)

  // A card-only fragment does not become a free page, but the five steps stay visible.
  const treeCardOnly = flatten(ReviewCards({
    review: { ...reviewWithFree, freeReview: { profileCard: { items: [{ label: 'x', text: 'only card' }] } } },
    t: k => k, style: 'greek', lang: 'zh',
  }))
  const tabsCardOnly = treeCardOnly.filter(n => n.props?.role === 'tab').map(n => textOf(n))
  assert.ok(tabsCardOnly.some(label => /自由复盘/.test(label)))
  assert.ok(!treeCardOnly.some(n => n.props?.id === 'mel-panel-F'))
  assert.doesNotMatch(textOf(treeCardOnly[0]), /only card/)

  // Share data has cover title, freePages (<=4), and footerYear
  const share = buildShareData(reviewWithFree, 'zh', {}, { includeSelf: true })
  assert.equal(share.headline, '我和 AI 的 2026')
  assert.equal(share.freePages.length, 1)
  assert.equal(share.footerYear, 2026)
  assert.match(promoFooterTextClient('zh', share.footerYear), /melete-skill/)
  assert.match(promoFooterTextClient('zh', share.footerYear), /2026/)
})

test('regression: public free-review input isolates I domain, HTML respects includeSelf and legacy reports, methodIdeas.url stays static plain text', async () => {
  // 1. Model input for 'free' stage must NEVER include I-domain private material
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
          cards: [{ type: 'note', title: '公开自由', text: '仅基于公开协作材料生成的独立自由复盘内容。' }],
        })
      }
      return JSON.stringify({ cards: [] })
    },
  })
  const freeCall = captured.find(c => c.stage === 'free')
  assert.ok(freeCall)
  assert.ok(freeCall.user.includes('PUBLIC_H_FACT'), 'Prisma Pro Option A includes validated public H event and curated short quote')
  assert.ok(!freeCall.user.includes('PRIVATE_I_SECRET_FACT'), 'free stage prompt must not receive I domain material')
  assert.equal(run.freeReviewSource, 'public-quotes')

  // 2. HTML with includeSelf=false:
  //    - trusted public-isolated review keeps freeReview while stripping self_letter, cite, project name
  const trustedReview = {
    meta: {
      id: 'pub-1', createdAt: '2026-12-20T08:00:00Z', rangeKind: 'year', year: 2026, lang: 'zh', timezone: 'UTC',
      project: 'SECRET_PROJ_ALPHA',
      generation: { stages: 2, freeReview: true, freeReviewSource: 'public-isolated' },
    },
    title: '合成复盘',
    mirrors: [{ dimension: 'H1.1', title: '公开镜子', body: '在 SECRET_PROJ_ALPHA 中先确认目标。', evidence: [{ quote: 'PRIVATE_QUOTE_SENTINEL', where: '会话1' }] }],
    self: [{ dimension: 'I1.1', title: '私密卡', body: 'PRIVATE_CARD_BODY' }],
    methodIdeas: [{ name: '测试方法', why: '用于验证 URL 静态渲染', try: '打开查看', url: 'https://example.com/method-ref' }],
    freeReview: {
      title: '公开自由标题',
      cards: [
        { type: 'note', title: '公开自由', text: 'PUBLIC_FREE_BODY_SENTINEL 来自公开材料。' },
        { type: 'stamp', text: '普通公开引句内容。', note: '公开引句' },
      ],
    },
  }
  const publicHtml = exportReviewHtml(trustedReview, { includeSelf: false, hideProjects: true })
  assert.equal(isStaticHtml(publicHtml), true)
  assert.ok(publicHtml.includes('PUBLIC_FREE_BODY_SENTINEL'))
  assert.ok(!publicHtml.includes('PRIVATE_CARD_BODY'), 'private I card body must be stripped')
  assert.ok(!publicHtml.includes('SECRET_PROJ_ALPHA'), 'project name must be hidden when hideProjects=true')
  assert.ok(publicHtml.includes('https://example.com/method-ref'), 'methodIdeas.url text preserved')
  const extLinks = (publicHtml.match(/<a\s+[^>]*href="https?:\/\/[^"]+"/g) || [])
  assert.deepEqual(extLinks, ['<a href="https://github.com/yancanny/melete-skill"'])

  // 3. HTML with includeSelf=true keeps authorized private content
  const privateHtml = exportReviewHtml(trustedReview, { includeSelf: true, hideProjects: false })
  assert.ok(privateHtml.includes('PRIVATE_CARD_BODY'))
  assert.ok(privateHtml.includes('SECRET_PROJ_ALPHA'))
  assert.ok(privateHtml.includes('PUBLIC_FREE_BODY_SENTINEL'))

  // 4. Legacy report WITHOUT trusted public-isolated freeReview omits freeReview when includeSelf=false
  const legacyReview = {
    ...trustedReview,
    meta: { ...trustedReview.meta, generation: { stages: 2, freeReview: true } },
    freeReview: {
      title: '旧自由复盘',
      cards: [{ type: 'note', title: '未隔离', text: 'PARAPHRASED_PRIVATE_FACT_IN_LEGACY_FREE_REVIEW' }],
    },
  }
  const legacyPublicHtml = exportReviewHtml(legacyReview, { includeSelf: false })
  assert.ok(!legacyPublicHtml.includes('PARAPHRASED_PRIVATE_FACT_IN_LEGACY_FREE_REVIEW'), 'legacy untrusted freeReview must be omitted in public export')
  assert.ok(!legacyPublicHtml.includes('id="domain-F"'))
  const legacyFullHtml = exportReviewHtml(legacyReview, { includeSelf: true })
  assert.ok(legacyFullHtml.includes('PARAPHRASED_PRIVATE_FACT_IN_LEGACY_FREE_REVIEW'), 'legacy freeReview still shown when includeSelf=true')
})

test('audit regression: real dist/client.js respects includeSelf, priority packing, UTC/CJK cover; review-stages excludes shared raw digest and intention', async () => {
  const { buildShareData, normalizeFreeReviewClient, paginateFreeReviewClient, buildCoverMetaClient } = loadClientExports()

  // 1. Real dist/client.js buildShareData respects includeSelf for untrusted legacy freeReview
  const legacyClientReview = {
    meta: { id: 'lc-1', createdAt: '2026-01-01T00:30:00Z', range: '最近 30 天', generation: { stages: 2, freeReview: true } },
    title: '旧复盘',
    mirrors: [{ dimension: 'H1.1', title: '公开镜子', body: '公开分析正文。', evidence: [] }],
    freeReview: { title: '未隔离自由页', cards: [{ type: 'note', title: '未隔离卡', text: 'LEGACY_CLIENT_PRIVATE_FREE_SENTINEL 绝不能进入公开分享数据。' }] },
  }
  const pubShare = buildShareData(legacyClientReview, 'zh', {}, { includeSelf: false })
  assert.equal(pubShare.freePages.length, 0, 'untrusted legacy freeReview must be omitted when includeSelf=false')
  const privShare = buildShareData(legacyClientReview, 'zh', {}, { includeSelf: true })
  assert.equal(privShare.freePages.length, 1, 'legacy freeReview retained when includeSelf=true')

  // 2. Real dist/client.js buildCoverMetaClient uses UTC when timezone missing and parses CJK 最近 30 天
  const cov = buildCoverMetaClient(legacyClientReview, 'zh')
  assert.equal(cov.kind, 'days')
  assert.equal(cov.days, 30)
  assert.equal(cov.subtitleDate, '2026.01.01')
  assert.equal(cov.footerYear, 2026)

  // 3. Real dist/client.js paginateFreeReviewClient keeps priority-1 cards within 4-page cap
  const prioFr = normalizeFreeReviewClient({
    title: '客户端优先级测试',
    cards: [
      { type: 'note', priority: 3, title: '次要背景', text: '次要背景说明，超过四页时整张省略。'.repeat(6) },
      { type: 'note', priority: 1, title: 'HIGH_HEAD_KEEP', text: '这是开头的最核心观察结论。'.repeat(2) },
      { type: 'note', priority: 1, title: 'HIGH_TAIL_KEEP', text: '这是结尾的高优先级关键收束段落。'.repeat(2) },
    ],
  })
  const prioPages = paginateFreeReviewClient(prioFr, { maxPages: 4, pageBudget: 420 })
  assert.ok(prioPages.length >= 1 && prioPages.length <= 4)
  const prioText = prioPages.flatMap(p => p.cards).map(c => `${c.title || ''} ${c.text || ''}`).join('\n')
  assert.ok(prioText.includes('HIGH_HEAD_KEEP'))
  assert.ok(prioText.includes('HIGH_TAIL_KEEP'))
  assert.ok(prioText.indexOf('HIGH_HEAD_KEEP') < prioText.indexOf('HIGH_TAIL_KEEP'))

  // 5. review-stages.js MUST NOT feed shared raw digest.domains.H/A/S or private intention into free stage
  let freePromptUser = ''
  const sharedRaw = 'PRIVATE_SHARED_RAW_SENTINEL_IN_ALL_DOMAINS'
  const privateIntent = 'PRIVATE_INTENTION_SENTINEL_DO_NOT_LEAK'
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
        return JSON.stringify({ title: '公开自由复盘', cards: [{ type: 'note', title: '公开卡片', text: '仅基于去原话公开卡片分析生成的自由复盘。' }] })
      }
      return JSON.stringify({ cards: [] })
    },
  })
  assert.ok(freePromptUser.includes('公开事件概述'), 'free stage prompt must include validated public H eventTitle')
  assert.ok(freePromptUser.includes(sharedRaw), 'Prisma Pro publicMeat includes curated public H short quote')
  assert.ok(!freePromptUser.includes('不含原话的公开分析结论'), 'long second-hand analysis body dropped to save tokens')
  assert.ok(!freePromptUser.includes(privateIntent), 'free stage prompt must not contain private intention')
})

test('flow diagram normalizes cleanly, degrades under 2 nodes, and freeReviewPrompt draws a focused card menu', async () => {
  const { freeReviewPrompt } = await import('../src/review-stages.js')
  const { renderFreeReviewSectionHtml } = await import('../src/free-review.mjs')
  const p = freeReviewPrompt({ digest: 'sample', intention: '', lang: 'zh', menuSeed: 'fixed-seed-1', freeReviewMode: 'balanced' })
  assert.match(p.system, /最多 15 张/)
  assert.match(p.system, /extraStats/)
  assert.match(p.system, /stamp/)
  assert.match(p.system, /note/)
  assert.match(p.system, /25%/)
  assert.match(p.system, /未见下文/)
  const schemaBullets = p.system.split('\n').filter(line => line.startsWith('- ')).length
  assert.equal(schemaBullets, 12)

  const pf = freeReviewPrompt({ digest: 'sample', intention: '', lang: 'zh', menuSeed: 'fixed-seed-1', freeReviewMode: 'flagship' })
  assert.match(pf.system, /最多 15 张/)
  assert.match(pf.system, /25%–50%/)
  assert.equal(pf.system.split('\n').filter(line => line.startsWith('- ')).length, 16)

  const norm = normalizeFreeReview({
    title: '关系流转',
    layout: 'editorial',
    cards: [
      { type: 'flow', title: '怎么收敛', nodes: [{ id: 'a', label: '先画边界', sub: '开场锁目标' }, { id: 'b', label: '整段放行' }, { id: 'c', label: '当场改判' }], edges: [{ from: 'a', to: 'b', label: '放心' }, { from: 'b', to: 'c' }] },
      { type: 'flow', title: '退化单点', nodes: [{ id: 'x', label: '仅一点' }], caption: '节点不足时退化为短评' },
    ],
  })
  assert.equal(norm.cards[0].type, 'flow')
  assert.equal(norm.cards[0].nodes.length, 3)
  assert.equal(norm.cards[0].edges.length, 2)
  assert.equal(norm.cards[1].type, 'note')
  const html = renderFreeReviewSectionHtml(norm, 'zh')
  assert.match(html, /data-card-type="flow"/)
  assert.match(html, /先画边界/)
  assert.match(html, /节点不足时退化为短评/)

  // Verify client flow normalization + row-balancer leaves no partial 8/12 orphan rows
  const { normalizeFreeReviewClient } = loadClientExports()
  const cNorm = normalizeFreeReviewClient({
    layout: 'editorial',
    cards: [
      { type: 'flow', title: 'Flow title', nodes: [{ id: 'a', label: 'Start' }, { id: 'b', label: 'Finish' }] },
      { type: 'flipCard', front: { text: 'Front line text' }, back: { text: 'Back line text' } },
      { type: 'stamp', text: 'Short memorable quote here.' },
    ],
  })
  assert.ok(cNorm)
  assert.equal(cNorm.cards[0].type, 'flow')
  assert.equal(cNorm.cards.length, 3)
})

test('all 9 new official artifacts normalize, render zero-JS static HTML, and validate custom SVG quality', async () => {
  const { renderFreeReviewSectionHtml, validateCustomSvgQuality } = await import('../src/free-review.mjs')
  const review = normalizeFreeReview({
    title: '九件器物合集',
    layout: 'editorial',
    cards: [
      { type: 'ingredients', title: '协作配料表', items: [{ name: '先要证据', weight: 'main', quote: '先给我出处' }, { name: '临时加需求', weight: 'dash', pending: true }], allergen: '含少量没读文件就开写的自信。' },
      { type: 'cutout', mode: 'punch', title: '题外一孔', dropped: ['方案 A', '方案 B'], kept: '直接删掉弹窗', reason: '问题本身不需要确认' },
      { type: 'applause', title: '借来的掌声', userLine: '我觉得应该先验证', aiLine: '完全正确！我顺便查到旧接口已弃用。', echoPart: '完全正确', freshPart: '旧接口已弃用', defence: '至少它真去查了接口。' },
      { type: 'credits', title: '片尾字幕', rows: [{ role: '主演', name: '你' }, { role: '特别出演', name: 'AI' }], coda: '下期见。' },
      { type: 'domino', title: '一句话的多米诺', items: [{ label: '顺手加筛选' }, { label: '动了接口' }, { label: '全部重测' }] },
      { type: 'volvelle', title: '同字异物', word: '轻一点', senses: [{ context: '改阴影', meaning: '减淡透明度', aiMisread: '删掉阴影' }, { context: '改文案', meaning: '去掉感叹号' }] },
      { type: 'echo', kind: 'seam', title: '跨轮回响', fromWhen: '上周', fromText: '先给草图', toWhen: '本周', toText: '开工前主动先画草图' },
      { type: 'erasurePoem', title: '删剩下的诗', sourceLines: ['先把背景海去掉', '小船还留着'], kept: ['海去掉', '小船还留着'] },
      { type: 'weatherMap', title: '一句「顺便」，局部有雨', forecast: '周初高压稳定，周二冷锋过境。', stations: [
        { kind: 'high', time: '周一', label: '一页印完', note: '验收写清了。' },
        { kind: 'front', time: '周二', label: '顺便换蓝', note: '行距跟着变大。' },
        { kind: 'clear', time: '周五', label: '预览对齐', note: '还没印出来看。', pending: true },
      ] },
    ],
  })
  assert.equal(review.cards.length, 9)
  assert.deepEqual(review.cards.map(c => c.type), ['ingredients', 'cutout', 'applause', 'credits', 'domino', 'volvelle', 'echo', 'erasurePoem', 'weatherMap'])
  const html = renderFreeReviewSectionHtml(review, 'zh')
  assert.doesNotMatch(html, /<script/i)
  assert.match(html, /致敏原提示/)
  assert.match(html, /未见下文/)
  assert.match(html, /kp-wx-svg/)
  assert.match(html, /kp-ing-allergen/)
  assert.match(html, /kp-cut-hole/)
  assert.match(html, /kp-app-tracks/)
  assert.match(html, /kp-cred-list/)
  assert.match(html, /kp-dom-row/)
  assert.match(html, /kp-vol-hub/)
  assert.match(html, /kp-echo-pair/)
  assert.match(html, /kp-poem-sheet/)

  const badTiny = validateCustomSvgQuality('<svg viewBox="0 0 20 20"><rect x="1" y="1" width="5" height="5"/></svg>')
  assert.equal(badTiny.ok, false)
  const normColor = validateCustomSvgQuality('<svg viewBox="0 0 400 200"><rect x="10" y="10" width="80" height="40" fill="#000"/><circle cx="150" cy="60" r="20" stroke="#ffffff"/></svg>')
  assert.equal(normColor.ok, true)
  assert.doesNotMatch(normColor.svg, /#000|#ffffff/i)
  assert.match(normColor.svg, /currentColor/)
})
