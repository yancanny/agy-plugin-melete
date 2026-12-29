import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { assembleBody, inspectReview } from './review-contract.mjs';
import { renderMeleteReviewHtml } from './review-html-renderer.mjs';
import {
  MELETE_SKILL_URL,
  aiAttributionText,
  buildCoverMeta,
  normalizeFreeReview,
  paginateFreeReview,
  promoFooterHtml,
  promoFooterText,
  pickFreeLayout,
  renderFreeReviewSectionHtml,
  sanitizeCustomSvg,
  selectFreeReviewForExport,
  COVER_KINDS,
  FREE_LAYOUTS,
  NEW_ARTIFACT_TYPES,
  artifactLabels,
  computeTextDiffParts,
  renderPrismaCardStaticHtml,
  SELF_PORTRAIT_FORMS,
  drawSelfPortraitDirections,
  deriveParticipantsFromAttribution,
  resolveWriterRole,
  normalizeModelIdentity,
  freeReviewLabels,
  freeReviewPlainText,
  renderSelfPortraitStaticHtml,
  renderMemoStaticHtml,
} from './free-review.mjs';
import { renderDeckHtml } from './render-share.mjs';
import { checkShare, isStaticHtml } from './check-share.mjs';

const cards = {
  usage: ['H1', '你逐项核对版本差异后才放行', '高自主、高审慎、高版本治理意识的控制型 AI 协作者'],
  aiCards: ['A1', 'AI 看到测试失败后重新对照验收条件', '审慎且以可核验结果为先的交付型助手'],
  society: ['S1', '你先请外部协作者试读再完善材料', '重视受众反馈与实际可读性的协调者'],
  self: ['I1', '你写下自己对进度与质量的两难', '对完成质量敏感而自我要求偏高的行动者'],
};
const draft = () => Object.fromEntries(Object.entries(cards).map(([key, [dimension, eventTitle, title]]) =>
  [key, [{ dimension, eventTitle, title, analysis: '  分析解释了情境与代价。\n', shareLine: '简短观察保留了判断边界。' }]]));
const report = () => {
  const review = draft();
  assert.deepEqual(inspectReview(review, { assemble: true }), { count: 4, errors: [], legacy: false });
  return review;
};

function run(script, ...args) {
  return spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], {
    encoding: 'utf8',
    timeout: 55000,
  });
}

function assertSuccess(result) {
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

function withTemp(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'melete-contract-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('组装和严格校验覆盖 H、A、S、I，保留字段并移除分析草稿字段', () => {
  const review = report();
  for (const [key, [, eventTitle, title]] of Object.entries(cards)) {
    const [card] = review[key];
    assert.equal(card.eventTitle, eventTitle);
    assert.equal(card.title, title);
    assert.equal(card.body, `${eventTitle}\n\n分析解释了情境与代价。`);
    assert.equal(Object.hasOwn(card, 'analysis'), false);
  }
  assert.equal(inspectReview(review, { strict: true }).errors.length, 0);
});

test('拒绝空字段、同义排版的同标题、事件句、建议、祈使、问句与半句', () => {
  const invalid = [
    { eventTitle: '' }, { eventTitle: '开头\n后续' }, { title: '' }, { title: ' \t ' },
    { title: cards.usage[1] }, { title: cards.usage[1] + '。' }, { title: '你后来重新检查了版本' },
    { title: '建议下次逐项核对' }, { title: '把任务交给更审慎的协作者' },
    { title: '为什么要核对版本？' }, { title: '高自主，也很' },
    { title: 'You reviewed the release diff' }, { title: 'Please check the diff' },
  ];
  for (const fields of invalid) {
    const review = report();
    Object.assign(review.usage[0], fields);
    assert.ok(inspectReview(review, { strict: true }).errors.length > 0, JSON.stringify(fields));
  }
  for (const title of ['证据不足，尚不足以判断', '证据不足，暂不下结论', '放手不放闸', '材料空着也硬写完', 'Verification-minded AI collaborator', 'Review-focused collaborator']) {
    const review = report();
    review.usage[0].title = title;
    assert.deepEqual(inspectReview(review, { strict: true }).errors, [], title);
  }
});

test('正文要求逐字匹配和正好一个空行，忽略整体首尾空白', () => {
  const review = report();
  const card = review.usage[0];
  const event = card.eventTitle;
  for (const body of ['分析开头', `${event}\n分析`, `${event}\n\n\n分析`, `${event}\n \n分析`, `${event}\r\n\r\n分析`, `${event}。\n\n分析`, `${event}\n\n`]) {
    card.body = body;
    assert.match(inspectReview(review).errors.join('\n'), /usage\[0\]\.body/);
  }
  card.body = ' \n' + assembleBody(event, '  分析。  ') + '\n ';
  assert.deepEqual(inspectReview(review).errors, []);
});

test('CLI 只在草稿通过后写出 0600 报告，支持单卡修正，旧记录兼容', () => withTemp(dir => {
  const input = join(dir, 'draft.json');
  const out = join(dir, 'review.json');
  const review = draft();
  const validTitle = review.society[0].title;
  review.society[0].title = '建议先试读';
  writeFileSync(input, JSON.stringify(review));
  const bad = run('./validate-review.mjs', input, '--assemble', out);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /society\[0\]\.title/);
  assert.equal(existsSync(out), false);
  review.society[0].title = validTitle;
  writeFileSync(input, JSON.stringify(review));
  assertSuccess(run('./validate-review.mjs', input, '--assemble', out));
  assert.equal(statSync(out).mode & 0o777, 0o600);
  assertSuccess(run('./validate-review.mjs', out, '--strict'));
  const legacy = { mirrors: [{ title: '你让 AI 初拟再决定', line: '旧版短评' }] };
  writeFileSync(input, JSON.stringify(legacy));
  assertSuccess(run('./validate-review.mjs', input));
  assert.equal(run('./validate-review.mjs', input, '--strict').status, 1);
}));

function assertCard(html, tag, card, prose) {
  assert.ok(html.includes(`<${tag}>${card.title}</${tag}>`), card.title);
  assert.ok(html.includes(`${card.eventTitle}\n\n${prose}</p>`), card.eventTitle);
}

test('共享详细渲染器展示判断标题和完整正文，并保留旧卡格式', () => {
  const review = report();
  const legacy = { title: '早期复盘标题', line: '早期复盘正文。' };
  const html = renderMeleteReviewHtml({
    domains: [{ id: 'H', cards: [...review.usage, legacy] }],
  });
  assertCard(html, 'h3', review.usage[0], '分析解释了情境与代价。');
  assert.ok(html.includes('<h3>早期复盘标题</h3>'));
  assert.ok(html.includes('<p class="body">早期复盘正文。</p>'));
});

test('详细 HTML、多页分享和单张分享入口均保留新旧标题与正确正文', () => withTemp(dir => {
  const review = report();
  const input = join(dir, 'input.json');
  writeFileSync(input, JSON.stringify(review));
  assertSuccess(run('./render-review-html.mjs', input, '--out', dir, '--name', 'detail', '--style', 'greek'));
  assertSuccess(run('./render-share.mjs', input, '--out', dir, '--name', 'deck', '--style', 'greek', '--html'));
  const detail = readFileSync(join(dir, 'detail.html'), 'utf8');
  const deck = readFileSync(join(dir, 'deck.html'), 'utf8');
  assert.ok(!deck.includes('Melete · Melete'), 'deck footer must not repeat Melete prefix');
  for (const [card] of Object.values(review)) {
    assertCard(detail, 'h3', card, '分析解释了情境与代价。');
    assertCard(deck, 'h2', card, card.shareLine);
  }
  const inputDe = join(dir, 'input-de.json');
  writeFileSync(inputDe, JSON.stringify({ ...review, lang: 'de' }));
  assertSuccess(run('./render-review-html.mjs', inputDe, '--out', dir, '--name', 'detail-de', '--style', 'greek'));
  const detailDe = readFileSync(join(dir, 'detail-de.html'), 'utf8');
  assert.ok(detailDe.includes('Deine KI-Nutzung'));
  assert.ok(detailDe.includes('Verhalten der KI'));
  assert.ok(detailDe.includes('Gesellschaftliche Wirkung'));
  assert.ok(!detailDe.includes('>How you use AI<'));
  const [card] = review.usage;
  writeFileSync(input, JSON.stringify({ mirrors: [card] }));
  assertSuccess(run('./render-share.mjs', input, '--out', dir, '--name', 'single', '--html'));
  const single = readFileSync(join(dir, 'single.html'), 'utf8');
  assert.ok(single.includes(`<p class="t">${card.title}</p>`));
  assert.ok(single.includes(`<p class="r dual-title-body">${card.eventTitle}\n\n${card.shareLine}</p>`));
  writeFileSync(input, JSON.stringify({ mirrors: [{ title: '旧标题', line: '旧正文' }] }));
  assertSuccess(run('./render-review-html.mjs', input, '--out', dir, '--name', 'old-detail'));
  assertSuccess(run('./render-share.mjs', input, '--out', dir, '--name', 'old-single', '--html'));
  assert.ok(readFileSync(join(dir, 'old-detail.html'), 'utf8').includes('<h3>旧标题</h3>'));
  assert.ok(readFileSync(join(dir, 'old-single.html'), 'utf8').includes('<p class="r">旧正文</p>'));
  writeFileSync(input, JSON.stringify({ ...review, self: [{ ...review.self[0], title: '' }] }));
  assert.equal(run('./render-share.mjs', input, '--out', dir, '--name', 'bad').status, 1);
  assert.equal(run('./render-review-html.mjs', input, '--out', dir, '--name', 'bad').status, 1);
}));

test('可选本机 Chrome 实际导出多页 PNG', { skip: !process.env.MELETE_TEST_BROWSER }, () => withTemp(dir => {
  const input = join(dir, 'input.json');
  writeFileSync(input, JSON.stringify(report()));
  assertSuccess(run('./render-share.mjs', input, '--out', dir, '--name', 'deck', '--style', 'greek', '--png', '--browser', process.env.MELETE_TEST_BROWSER));
  const files = readdirSync(dir).filter(file => /^deck-\d+\.png$/.test(file));
  assert.ok(files.length >= 5, files.join(', '));
  for (const file of files) {
    const png = readFileSync(join(dir, file));
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.ok(png.readUInt32BE(20) > 1000);
  }
}));

test('自由复盘：万花筒卡片为主、纯味觉卡不构成交付、未知卡片安全降级且不执行代码', () => {
  // 1. 只给 tasteProfile 不算交付
  const cardOnly = normalizeFreeReview({
    tasteProfile: { heading: '这一段里的你', items: [{ label: '习惯', text: '晚上改代码' }] },
  });
  assert.equal(cardOnly, null);

  // 2. 万花筒卡片独立成立，未知类型安全降级为 note 且不执行代码
  const kp = normalizeFreeReview({
    title: '一次不按套路的回顾',
    cards: [
      { type: 'note', title: '先写再拆', text: '这一年你和 AI 讨论了无数细节，最明显的节奏是先写草稿再拆掉重写。' },
      { type: 'miniMock', title: '草稿前后', before: { label: '年初', note: '整段让 AI 直接交稿' }, after: { label: '年末', note: '先写边界再逐条核对' } },
      { type: 'timeline', title: '几个转折', items: [{ when: '4 月', text: '开始手写验收清单' }, { when: '10 月', text: '把大任务拆成独立小段' }] },
      { type: 'unknown_future_chart', title: '节奏分布', caption: '周中高频、周末沉淀，安全降级无脚本。', html: '<script>alert(1)</script>' },
    ],
  });
  assert.ok(kp);
  assert.equal(kp.mode, 'kaleidoscope');
  assert.equal(kp.cards.length, 4);
  assert.equal(kp.cards[3].type, 'note');
  assert.ok(kp.cards[3].text.includes('周中高频'));
  assert.ok(!kp.cards[3].text.includes('<script>'));

  // 3. 短稿不凑页（1 张），超长稿收束在最多 4 张
  const shortKp = normalizeFreeReview({ title: '短篇', cards: [{ type: 'note', title: '单卡', text: '简短但完整的一张卡片，不依赖多余凑页。' }] });
  const shortPages = paginateFreeReview(shortKp);
  assert.equal(shortPages.length, 1);

  const hugeCards = Array.from({ length: 14 }, (_, i) => ({
    type: 'note',
    title: `节点 ${i + 1}`,
    text: `第 ${i + 1} 段回顾记录了你在跨月协作中的一次具体取舍。你没有直接采纳第一版方案，而是先核对了实际边界，再让 AI 围绕真实约束重写一版。`,
  }));
  const longPages = paginateFreeReview({
    title: '漫长的一年',
    cards: hugeCards,
    tasteProfile: {
      heading: '这一段里的你',
      items: Array.from({ length: 6 }, (_, i) => ({ label: `线索${i + 1}`, text: `有依据的习惯与品味记录第 ${i + 1} 条。` })),
    },
  });
  assert.ok(longPages.length >= 2 && longPages.length <= 4, `expected 2..4 pages, got ${longPages.length}`);
});

test('封面标题、跨年时区、旧报告重导不改日期、页序与九语单次页脚链接', () => {
  // 封面 5 种范围（中文）
  assert.equal(buildCoverMeta({ meta: { rangeKind: 'year', year: 2026, range: '2026-01-01 ~ 2026-12-20' } }, 'zh').title, '我和 AI 的 2026');
  assert.equal(buildCoverMeta({ meta: { rangeKind: 'custom', range: '2026-07-01 ~ 2026-07-31' } }, 'zh').title, '我和 AI 的 7 月');
  assert.equal(buildCoverMeta({ meta: { rangeKind: 'days', days: 30, range: '2026-11-20 ~ 2026-12-20' } }, 'zh').title, '我和 AI 的这 30 天');
  assert.equal(buildCoverMeta({ meta: { rangeKind: 'custom', range: '2026-03-10 ~ 2026-05-02' } }, 'zh').title, '我和 AI 的这段时间');
  assert.equal(buildCoverMeta({ meta: { rangeKind: 'all', range: '2025-05-01 ~ 2026-12-20' } }, 'zh').title, '我和 AI 的这些日子');

  // 跨年 + 时区边界：同一 UTC 时刻在纽约是 2026-12-31，在上海是 2027-01-01
  const boundaryIso = '2027-01-01T04:30:00.000Z';
  const nyMeta = buildCoverMeta({ meta: { rangeKind: 'days', days: 30, createdAt: boundaryIso, timezone: 'America/New_York' } }, 'en');
  const shMeta = buildCoverMeta({ meta: { rangeKind: 'days', days: 30, createdAt: boundaryIso, timezone: 'Asia/Shanghai' } }, 'zh');
  assert.equal(nyMeta.subtitleDate, '2026.12.31');
  assert.equal(nyMeta.footerYear, 2026);
  assert.equal(shMeta.subtitleDate, '2027.01.01');
  assert.equal(shMeta.footerYear, 2027);

  // 重导旧报告不改日期与页脚年份（即使现在是 2028 年）
  const oldReview = {
    meta: {
      rangeKind: 'custom',
      range: '2025-04-01 ~ 2025-06-30',
      coverDate: '2025.04.01 – 2025.06.30',
      createdAt: '2025-07-01T08:00:00.000Z',
      createdYearLocal: 2025,
    },
  };
  const reexport = buildCoverMeta(oldReview, 'zh', { now: Date.parse('2028-09-09T00:00:00Z') });
  assert.equal(reexport.subtitleDate, '2025.04.01 – 2025.06.30');
  assert.equal(reexport.footerYear, 2025);

  // 九语页脚与精确中文文案、melete-skill 不翻译且带链接
  assert.equal(
    promoFooterText('zh', 2026),
    '想看使用回顾，可以跟 AI Agent 说：使用 GitHub 上的 melete-skill 复盘我的2026。',
  );
  for (const l of ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt']) {
    const txt = promoFooterText(l, 2026);
    const html = promoFooterHtml(l, 2026);
    assert.ok(txt.includes('melete-skill'), l);
    assert.ok(txt.includes('2026'), l);
    assert.ok(html.includes(`href="${MELETE_SKILL_URL}"`), l);
    assert.ok(aiAttributionText(l).length > 4, l);
  }

  // 多页顺序：有封面时自由复盘从第 2 张起，无封面时从第 1 张起，且尾页脚仅出现一次
  const base = {
    ...report(),
    lang: 'zh',
    meta: { rangeKind: 'year', year: 2026, range: '2026-01-01 ~ 2026-12-20', coverDate: '2026.01.01 – 2026.12.20' },
    freeReview: {
      title: '给 2026 留一段边注',
      cards: [
        { type: 'note', title: '完整循环', text: '这一年你和 AI 一起完成了从模糊想法到落地交付的几次完整循环。' },
        { type: 'stamp', text: '先跑真实测试，再谈结论。' },
      ],
      tasteProfile: { heading: '这一段里的你', items: [{ label: '反差', text: '嘴上追求速度，发布前却逐行核对。' }] },
    },
  };
  const withCover = renderDeckHtml(base, { includeSelf: true, includeFree: true, includeCover: true, style: 'chinese' });
  const idsWithCover = [...withCover.matchAll(/data-page="([^"]+)"/g)].map(m => m[1]);
  assert.equal(idsWithCover[0], 'overview');
  assert.equal(idsWithCover[1], 'free-1');
  assert.ok(idsWithCover.indexOf('usage') > idsWithCover.indexOf('free-1'));
  assert.equal(withCover.split('class="promo-foot"').length - 1, 1);
  assert.ok(withCover.includes('我和 AI 的 2026'));
  assert.ok(withCover.includes('2026.01.01 – 2026.12.20'));
  assert.ok(withCover.includes('由你选用的 AI 生成'));
  assert.equal(isStaticHtml(withCover), true);
  assert.deepEqual(checkShare(withCover, { isHtml: true, includeSelf: true }).errors, []);

  const withoutCover = renderDeckHtml(base, { includeSelf: true, includeFree: true, includeCover: false, style: 'chinese' });
  const idsWithoutCover = [...withoutCover.matchAll(/data-page="([^"]+)"/g)].map(m => m[1]);
  assert.equal(idsWithoutCover[0], 'free-1');
  assert.equal(withoutCover.split('class="promo-foot"').length - 1, 1);

  const noFree = renderDeckHtml(base, { includeSelf: true, includeFree: false, includeCover: true, style: 'chinese' });
  assert.ok(!noFree.includes('data-page="free-1"'));

  // 静态 HTML 安全校验仍拒绝其他外部链接
  assert.equal(isStaticHtml('<a href="https://example.com/evil">x</a>'), false);
  assert.equal(isStaticHtml(`<a href="${MELETE_SKILL_URL}">melete-skill</a>`), true);
});

test('regression: empty cards rejected, legacy UTC and 最近30天 fixed, priority kaleidoscope packing without hard truncation', () => {
  // 1. Empty freeReview must NOT count as valid body
  assert.equal(normalizeFreeReview({ title: '只有标题', cards: [] }), null);
  assert.equal(normalizeFreeReview({ cards: [{ type: 'note', title: '', text: '' }] }), null);

  // 2. Legacy "最近 30 天" CJK range classification
  const cjkDays = buildCoverMeta({ meta: { range: '最近 30 天', createdAt: '2026-06-15T12:00:00Z', timezone: 'Asia/Shanghai' } }, 'zh');
  assert.equal(cjkDays.kind, 'days');
  assert.equal(cjkDays.days, 30);
  assert.equal(cjkDays.title, '我和 AI 的这 30 天');

  // 3. Legacy report missing timezone deterministically resolves to UTC (no host TZ drift across New Year)
  const legacyNoTz = buildCoverMeta({ meta: { rangeKind: 'custom', createdAt: '2026-01-01T00:30:00Z' } }, 'en');
  assert.equal(legacyNoTz.subtitleDate, '2026.01.01');
  assert.equal(legacyNoTz.footerYear, 2026);

  // 4. Priority-based whole-card selection preserves reading order and avoids ellipsis truncation
  const prioFree = normalizeFreeReview({
    title: '优先级取舍测试',
    cards: [
      { type: 'note', priority: 3, title: '可选1', text: 'OPTIONAL_FIRST ' + '这段是次要的补充说明，超过四页时可以整段省略。'.repeat(6) },
      { type: 'note', priority: 1, title: '核心2', text: 'CORE_SECOND ' + '这段是最核心的完整观察，必须完整保留。'.repeat(2) },
      { type: 'note', priority: 3, title: '可选3', text: 'OPTIONAL_THIRD ' + '这是另一段可选细节，放不下时整段省略。'.repeat(6) },
      { type: 'note', priority: 1, title: '核心4', text: 'CORE_FOURTH ' + '这段是另一段核心收束结论，也必须完整保留。'.repeat(2) },
    ],
  });
  const prioPages = paginateFreeReview(prioFree, { maxPages: 4, pageBudget: 420 });
  assert.ok(prioPages.length >= 1 && prioPages.length <= 4);
  const joinedPrio = prioPages.flatMap(p => p.cards).map(c => c.text || '').join('\n');
  assert.ok(joinedPrio.includes('CORE_SECOND'));
  assert.ok(joinedPrio.includes('CORE_FOURTH'));
  assert.ok(joinedPrio.indexOf('CORE_SECOND') < joinedPrio.indexOf('CORE_FOURTH'), 'must preserve original reading order');
  assert.ok(!joinedPrio.includes('…'), 'must not hard-truncate with ellipsis');
});

test('Prisma Pro: kaleidoscope cards, SVG sanitizer, blind-box layout, Option A export, static HTML & share deck', () => {
  // 1. 10 cover kinds & 3 blind-box layouts
  assert.equal(COVER_KINDS.length, 10);
  assert.deepEqual(FREE_LAYOUTS, ['editorial', 'bento', 'masonry']);
  assert.ok(FREE_LAYOUTS.includes(pickFreeLayout('seed-alpha')));
  assert.equal(pickFreeLayout('seed-alpha'), pickFreeLayout('seed-alpha'));

  // 2. SVG sanitizer rejects all dangerous patterns while preserving clean geometry
  assert.equal(sanitizeCustomSvg('<svg viewBox="0 0 100 100"><script>alert(1)</script></svg>'), '');
  assert.equal(sanitizeCustomSvg('<svg viewBox="0 0 100 100"><rect width="10" height="10" onclick="alert(1)"/></svg>'), '');
  assert.equal(sanitizeCustomSvg('<svg viewBox="0 0 100 100"><foreignObject><div>x</div></foreignObject></svg>'), '');
  assert.equal(sanitizeCustomSvg('<svg viewBox="0 0 100 100"><image href="https://evil.example/a.png"/></svg>'), '');
  assert.equal(sanitizeCustomSvg('<svg viewBox="0 0 100 100"><path d="M0,0 L10,10" fill="url(javascript:alert(1))"/></svg>'), '');
  const cleanSvg = sanitizeCustomSvg('<svg viewBox="0 0 200 100"><rect x="10" y="10" width="80" height="40" rx="8" fill="#181722" stroke="var(--ac)" stroke-width="1.5"/><text x="50" y="34" fill="#fff" text-anchor="middle">节点</text></svg>');
  assert.ok(cleanSvg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">'));
  assert.ok(cleanSvg.includes('<text'));

  // 3. Full 12-card kaleidoscope normalization + single bad card graceful degradation
  const fr = normalizeFreeReview({
    title: '这一段里的底色',
    coverKind: 'book',
    layout: 'masonry',
    voice: 'candid-partner',
    tasteProfile: {
      heading: '品味、喜好和怎么拍板',
      items: [
        { label: '审美', text: '克制，不抢戏', evidence: '二维码回文末' },
        { label: '偏好', text: '先要草图', evidence: '不动插件' },
        { label: '拍板', text: '信任执行不信任拍板', evidence: '睡前划停手线' },
      ],
    },
    cards: [
      { type: 'mindmap', tone: 'indigo', kicker: '思维导图', title: '最后一寸', center: '最后一寸', nodes: [{ label: '验收', detail: '写死结尾' }, { label: '撤回', detail: '不进记忆' }], priority: 1 },
      { type: 'miniMock', tone: 'rose', title: '二维码位置', before: { label: 'AI 放的', note: '右上角' }, after: { label: '你改的', note: '文末小链接' }, priority: 2 },
      { type: 'flipCard', tone: 'plum', title: '一次反差', front: { label: '正面', text: '写入 7 条记忆' }, back: { label: '背面', text: '当轮撤回' }, priority: 1 },
      { type: 'spectrum', tone: 'jade', title: '松紧光谱', leftLabel: '紧', rightLabel: '松', marks: [{ label: '验收', pos: 10, detail: '最紧' }, { label: '草图', pos: 90, detail: '最松' }], priority: 2 },
      { type: 'splitBar', tone: 'indigo', title: '分工天平', left: { label: '你留的', percent: 45, items: ['口径', '审美'] }, right: { label: 'AI 接的', percent: 55, items: ['检索', '改文件'] }, priority: 2 },
      { type: 'timeline', tone: 'jade', title: '松紧变化', items: [{ when: '9月', label: '收紧', text: '写死结尾' }, { when: '12月', label: '放手', text: '点名外包' }], priority: 2 },
      { type: 'stamp', tone: 'rose', kicker: '原话切片', text: '先不要直接改我插件。', date: '11 月', priority: 1 },
      { type: 'note', tone: 'amber', title: '一点代价', text: '护栏常常事后补。', priority: 3 },
      { type: 'customDiagram', tone: 'sky', title: '安全定制图', svg: cleanSvg, caption: '纯白名单几何图解。', priority: 2 },
      { type: 'customDiagram', tone: 'rose', title: '恶意注入应退化', svg: '<svg viewBox="0 0 100 100"><script>bad()</script></svg>', caption: 'SAFE_FALLBACK_CAPTION', priority: 3 },
    ],
  });
  assert.equal(fr.mode, 'kaleidoscope');
  assert.equal(fr.layout, 'masonry');
  assert.equal(fr.coverKind, 'book');
  assert.equal(fr.cards.length, 10);
  assert.equal(fr.cards[9].type, 'note', 'malicious SVG must downgrade cleanly to plain note');
  assert.equal(fr.cards[9].text, 'SAFE_FALLBACK_CAPTION');

  // 4. Pagination respects 4-page cap with whole cards and priority ordering
  const kpPages = paginateFreeReview(fr, { maxPages: 4 });
  assert.ok(kpPages.length >= 2 && kpPages.length <= 4);
  assert.equal(kpPages[0].cards[0].type, 'tasteProfile');
  assert.equal(kpPages[0].mode, 'kaleidoscope');

  // 5. Option A export selector: public-quotes & public-isolated kept, untagged legacy omitted
  assert.ok(selectFreeReviewForExport({ freeReview: fr, meta: { generation: { freeReviewSource: 'public-quotes' } } }, { includeSelf: false }));
  assert.ok(selectFreeReviewForExport({ freeReview: fr, meta: { generation: { freeReviewSource: 'public-isolated' } } }, { includeSelf: false }));
  assert.equal(selectFreeReviewForExport({ freeReview: fr, meta: {} }, { includeSelf: false }), null);

  // 6. Static HTML renderer outputs pure static expanded infographics with single external link
  const sectionHtml = renderFreeReviewSectionHtml(fr, 'zh');
  assert.ok(sectionHtml.includes('kp-taste'));
  assert.ok(sectionHtml.includes('kp-mm-svg'));
  assert.ok(!sectionHtml.includes('<script'));
  const fullHtml = renderMeleteReviewHtml({
    title: '先停在这里',
    prelude: '精悍总评两句话。',
    lang: 'zh',
    promoFooterYear: 2026,
    freeReview: fr,
  });
  assert.equal(isStaticHtml(fullHtml), true);
  assert.ok(fullHtml.includes('hero-summary'));
  assert.deepEqual(fullHtml.match(/<a\s+[^>]*href="https?:\/\/[^"]+"/g) || [], [`<a href="${MELETE_SKILL_URL}"`]);

  // 7. Share deck renders kaleidoscope pages cleanly without errors
  const deckHtml = renderDeckHtml({ title: '先停在这里', lang: 'zh', rangeKind: 'year', year: 2026, freeReview: fr });
  assert.ok(deckHtml.includes('data-page="free-1"'));
  assert.ok(deckHtml.includes('kp-share-content'));
  assert.ok(deckHtml.includes('kp-taste'));
  assert.ok(deckHtml.includes('kp-mm-svg'));
  assert.equal(checkShare(deckHtml).errors.length, 0);
});

test('Prisma Max+: 6 new artifacts normalize, degrade safely, render zero-JS HTML, and fix dark mode', () => {
  for (const name of ['promiseLedger', 'decisionMatrix', 'evidenceIndex', 'circadianDial', 'palimpsest', 'marginNotes']) {
    assert.ok(NEW_ARTIFACT_TYPES.includes(name), `missing ${name} in NEW_ARTIFACT_TYPES`);
  }
  for (const lang of ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt']) {
    const al = artifactLabels(lang);
    for (const k of ['plAll', 'plDone', 'plShift', 'plHold', 'plOpen', 'mxDim', 'mxPicked', 'mxEmpty', 'evClaims', 'evSources', 'evOne', 'evMulti', 'cdUnit', 'cdNote', 'palVer', 'palBase', 'palDiff', 'mnAlt']) {
      assert.ok(typeof al[k] === 'string' && al[k].length > 0, `missing ${k} in ${lang}`);
    }
  }
  // English label must not contain CJK
  assert.ok(!/[\u4e00-\u9fff]/.test(artifactLabels('en').plDone));
  assert.ok(!/[\u4e00-\u9fff]/.test(artifactLabels('en').evOne));

  // Diff helper computes exact ins/del chunks
  const diff = computeTextDiffParts('先加七个器物', '先选四个器物');
  assert.ok(diff.some(([op, s]) => op === 'del' && s.includes('加七')));
  assert.ok(diff.some(([op, s]) => op === 'ins' && s.includes('选四')));

  const raw = {
    title: '六件新器物验证',
    layout: 'editorial',
    cards: [
      { type: 'promiseLedger', title: '对账簿', items: [
        { claim: '独立 PNG', status: 'done', fromWhen: '12/14', fromText: '先记一下', toWhen: '12/20', toText: '已出图' },
        { claim: '七个新器物', status: 'shift', fromText: '全塞进去', toText: '先做六件' },
        { claim: '检查脚本', status: 'open', fromText: '要不要写个脚本' },
      ] },
      { type: 'decisionMatrix', title: '权衡矩阵', options: ['方案A', '方案B'], rows: ['密度', '窄栏'], picked: 1, cells: [
        [{ text: '偏满', quote: '太满' }, { text: '适中', quote: '刚刚好', when: '12/21' }],
        [{ text: '挤爆' }, { text: '堆叠卡' }],
      ] },
      { type: 'evidenceIndex', title: '证据索引', claims: [
        { text: '看重窄屏', refs: [1, 2] },
        { text: '一步步做', refs: [1] },
      ], sources: [
        { id: 1, when: '12/20', speaker: 'you', quote: '320px 也要看' },
        { id: 2, when: '12/21', speaker: 'you', quote: '先跑通一端' },
      ] },
      { type: 'circadianDial', title: '节律罗盘', hours: Array.from({ length: 24 }, (_, h) => (h === 21 ? 6 : h === 15 ? 4 : 0)), spots: [{ hour: 21, label: '晚间打磨', quote: '晚上看完' }] },
      { type: 'palimpsest', title: '重写本', layers: [{ when: 'v1', text: '加几个好看的' }, { when: 'v2', text: '加几个好看且高密度的' }] },
      { type: 'marginNotes', title: '批注稿纸', text: '你只保留合理的内容。', notes: [{ span: '保留合理', tag: '边界', text: '主动筛选', alt: '借第二视角' }] },
    ],
  };
  const fr = normalizeFreeReview(raw);
  assert.equal(fr.cards.length, 6);

  // Degradation checks
  const smallLedger = normalizeFreeReview({ title: '对账降级检查', cards: [{ type: 'promiseLedger', title: '单条承诺记录', items: [{ claim: '只有一条待确认承诺记录需要后续跟进', status: 'open', fromText: '这是当时的完整原话摘录内容' }] }] });
  assert.equal(smallLedger.cards[0].type, 'echo');
  const smallDial = normalizeFreeReview({ title: '罗盘降级检查', cards: [{ type: 'circadianDial', title: '样本不足的时段记录', hours: new Array(24).fill(0).map((_, i) => i === 9 ? 2 : 0), spots: [{ hour: 9, label: '早上开始整理计划' }] }] });
  assert.equal(smallDial.cards[0].type, 'note');
  const smallPal = normalizeFreeReview({ title: '重写本降级检查', cards: [{ type: 'palimpsest', title: '只有一版原话', layers: [{ text: '只有一版原话，应当安全退化为文字便条' }] }] });
  assert.equal(smallPal.cards[0].type, 'note');

  // Static HTML rendering: zero script, no punitive "孤证" tag, dark mode media query fixed
  const fullHtml = renderMeleteReviewHtml({ title: '测试报告', prelude: '总评', lang: 'zh', promoFooterYear: 2026, freeReview: fr });
  assert.equal(isStaticHtml(fullHtml), true);
  assert.ok(!fullHtml.includes('孤证'));
  assert.ok(fullHtml.includes('1 处出处'));
  assert.ok(fullHtml.includes('2 处互证'));
  assert.ok(fullHtml.includes('@media (prefers-color-scheme:dark){.kp-wrap{'));
  for (const c of fr.cards) {
    assert.ok(renderPrismaCardStaticHtml(c, 'zh').includes(`data-card-type="${c.type}"`));
  }
});

test('selfPortrait & memo: independent seats, seeds, recentForms weighting, SVG safety, identity roles, privacy, 4-page cap, 9 languages', () => {
  // 1. Seed reproducibility & recentForms repeat-avoidance weighting
  const d1 = drawSelfPortraitDirections('seed-alpha', []);
  const d2 = drawSelfPortraitDirections('seed-alpha', []);
  assert.deepEqual(d1.map(x => x.id), d2.map(x => x.id));
  assert.equal(d1.length, 2);
  assert.notEqual(d1[0].id, d1[1].id);
  let recentHits = 0;
  let otherHits = 0;
  const recent = ['bio', 'resume'];
  for (let i = 0; i < 400; i++) {
    const pick = drawSelfPortraitDirections(`w-seed-${i}`, recent).map(x => x.id);
    if (pick.includes('bio')) recentHits++;
    if (pick.includes('diary')) otherHits++;
  }
  assert.ok(recentHits < otherHits, `expected recent form to appear less often (${recentHits} vs ${otherHits})`);

  // 2. Participants & writerRole resolution
  const participants = deriveParticipantsFromAttribution({
    'abc#1': { agent: 'Codex', model: 'gpt-5.2-codex', host: 'ChatGPT', basis: 'event' },
    'def#2': { agent: 'DSH', model: 'claude-sonnet-4-5', host: 'DSH', basis: 'request' },
  });
  assert.equal(participants.length, 2);
  assert.equal(resolveWriterRole({ modelId: 'gpt-5.2-codex' }, participants), 'collaborator');
  assert.equal(resolveWriterRole({ modelId: 'gemini-3-pro' }, participants), 'reviewer-only');
  assert.equal(resolveWriterRole({}, participants), 'unknown');
  assert.equal(resolveWriterRole({ modelId: 'gemini-3-pro' }, []), 'unknown');

  // 3. Secret stripping in modelIdentity
  const cleanedId = normalizeModelIdentity({
    displayName: 'Test sk-1234567890abcdef /Users/alice/secret',
    modelId: 'model-v1 12345678-1234-1234-1234-123456789abc',
    provider: 'test@example.com',
    host: 'LocalHost',
    generatedAt: '2026-12-21T10:00:00Z',
    basis: 'response',
    writerRole: 'collaborator',
    participants,
  });
  assert.ok(!/sk-|\/Users\/|12345678-1234|@example\.com/.test(JSON.stringify(cleanedId)));
  assert.equal(cleanedId.generatedAt, '2026-12-21');
  assert.equal(cleanedId.basis, 'response');
  assert.equal(cleanedId.writerRole, 'collaborator');

  // 4. Malicious SVG dropped cleanly while keeping selfPortrait prose
  const badSvgFr = normalizeFreeReview({
    title: '安全自画像',
    selfPortrait: {
      form: 'diary',
      body: '这是一段即便 SVG 被拒绝也会完整保留的自画像正文。',
      svg: '<svg viewBox="0 0 240 240"><script>alert(1)</script><circle cx="120" cy="120" r="60" onclick="alert(2)"/></svg>',
      messageForNext: { audience: 'next-ai', text: '下次先把验收标准摆在最前面。' },
      modelIdentity: cleanedId,
    },
    cards: [],
  });
  assert.equal(badSvgFr.mode, 'kaleidoscope');
  assert.ok(badSvgFr.selfPortrait);
  assert.equal(badSvgFr.selfPortrait.svg, undefined);
  assert.match(badSvgFr.selfPortrait.body, /完整保留/);
  assert.ok(freeReviewPlainText(badSvgFr).includes('验收标准'));

  // 5. Sparse material: selfPortrait alone without cards or memo
  const sparse = normalizeFreeReview({
    selfPortrait: { form: 'bio', body: '材料很薄，我只写三句留个印记。' },
  });
  assert.ok(sparse);
  assert.equal(sparse.cards.length, 0);
  assert.equal(sparse.memo, undefined);

  // 6. Full 16 ordinary cards + independent selfPortrait + memo (neither consumes 16-card cap)
  const full16 = Array.from({ length: 16 }, (_, i) => ({
    type: 'note',
    title: `观察 ${i + 1}`,
    text: `第 ${i + 1} 条独立观察内容，用于测试独立席位与分页上限。`,
    priority: i < 4 ? 1 : 2,
  }));
  const full = normalizeFreeReview({
    title: '满载自由复盘',
    tasteProfile: { heading: '底色', items: [{ label: '品味', text: '先画边界再动手', evidence: '反复提到先看草图' }] },
    selfPortrait: {
      form: 'colophon',
      title: '这一期的执笔者',
      body: '我陪你把散乱的记录整理成一页能回看的小册子。',
      svg: '<svg viewBox="0 0 240 240"><rect x="30" y="30" width="180" height="180" rx="18" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="120" cy="110" r="34" fill="none" stroke="var(--ac)" stroke-width="5"/></svg>',
      messageForNext: { audience: 'both', text: '留一点空白给下次重看。' },
      signoff: '当期执笔',
      modelIdentity: {
        displayName: 'Alpha Model',
        modelId: 'alpha-2026-12',
        version: '2026.12',
        provider: 'AlphaLab',
        host: 'DSH',
        generatedAt: '2026-12-21',
        basis: 'response',
        writerRole: 'reviewer-only',
        participants,
      },
    },
    cards: full16,
    memo: {
      title: '夹在末尾的一句话',
      body: '那次你在晚上九点忽然停下来问自己到底想留什么，这句让我记了很久。',
      moment: { when: '12-20', quote: '别急着做满，先看它像不像我。', source: '会话 abcd1234 #4' },
      sign: '旁观搭档',
      tone: 'amber',
    },
  });
  assert.equal(full.cards.length, 16);
  assert.ok(full.selfPortrait.svg.includes('<circle'));
  assert.ok(full.memo);

  // 7. 4-page share PNG pagination keeps whole cards and reserves independent seats
  const pages = paginateFreeReview(full, { maxPages: 4 });
  assert.ok(pages.length <= 4, `expected <=4 pages, got ${pages.length}`);
  const types = pages.flatMap(p => p.cards.map(c => c.type));
  assert.ok(types.includes('tasteProfile'));
  assert.ok(types.includes('selfPortrait'));
  assert.ok(types.includes('memo'));

  // 8. showVerifiedSources hides/shows identity in HTML & share deck
  const htmlNamed = renderMeleteReviewHtml({ title: '测试', prelude: '总评', lang: 'zh', promoFooterYear: 2026, freeReview: full, showVerifiedSources: true });
  assert.equal(isStaticHtml(htmlNamed), true);
  assert.ok(htmlNamed.includes('Alpha Model'));
  assert.ok(htmlNamed.includes('alpha-2026-12'));
  assert.ok(htmlNamed.includes('AlphaLab'));
  const htmlHidden = renderMeleteReviewHtml({ title: '测试', prelude: '总评', lang: 'zh', promoFooterYear: 2026, freeReview: full, showVerifiedSources: false });
  assert.ok(!htmlHidden.includes('Alpha Model'));
  assert.ok(!htmlHidden.includes('alpha-2026-12'));
  assert.ok(!htmlHidden.includes('AlphaLab'));
  assert.ok(htmlHidden.includes('已按当前分享设置隐藏模型身份'));

  const spDeckNamed = renderSelfPortraitStaticHtml(full.selfPortrait, 'zh', { showVerifiedSources: true });
  const spDeckHidden = renderSelfPortraitStaticHtml(full.selfPortrait, 'zh', { showVerifiedSources: false });
  assert.ok(spDeckNamed.includes('AlphaLab'));
  assert.ok(!spDeckHidden.includes('AlphaLab'));
  assert.ok(renderMemoStaticHtml(full.memo, 'zh').includes('夹在末尾的一句话'));

  // 9. 9-language labels: English has zero CJK, no SELF/HEALTH redline collisions
  for (const code of ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'ru', 'pt']) {
    const fl = freeReviewLabels(code);
    for (const k of ['spKicker', 'spHeading', 'spMsgNote', 'spCopy', 'spIdentityTitle', 'spIdentityHidden', 'memoKicker', 'memoMoment']) {
      assert.ok(fl[k], `missing ${code}.${k}`);
    }
    if (code === 'en') {
      assert.ok(!/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(Object.values(fl).join(' ')), 'English labels must not contain CJK');
    }
    assert.ok(!/本心|写给你自己的信|写给自己的信|自我观察|健康与心理提示|心声|心绪|信封/.test([fl.spKicker, fl.spHeading, fl.spMsgUser, fl.spMsgNextAi, fl.spMsgBoth, fl.memoKicker, fl.memoHeading].join(' ')));
  }
  const shareCheck = checkShare(htmlHidden.replace(/<[^>]+>/g, ' '));
  assert.ok(!shareCheck.issues?.some(x => x.kind === 'self' || x.kind === 'health'), `unexpected share redline: ${JSON.stringify(shareCheck.issues)}`);
  assert.equal(SELF_PORTRAIT_FORMS.length, 8);
});

test('Mneme Pro: Skill renders 5-step static HTML, isolates private memory/letter/placards, validates PNG data URIs, and caps share deck at 9', async () => {
  const { renderInteractiveReviewHtml } = await import('./render-review-html.mjs');
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal(isStaticHtml(`<img src="${tinyPng}">`), true);
  assert.equal(isStaticHtml('<img src="https://evil.example/x.png">'), false);
  assert.equal(isStaticHtml('<img src="data:image/svg+xml;base64,PHN2Zz4=">'), false);

  const sample = {
    ...report(),
    lang: 'zh',
    title: 'Mneme Pro 测试',
    meta: { lang: 'zh', range: '2026-12-01 ~ 2026-12-23', generation: { stages: 2 } },
    memory: {
      source: 'curated',
      headline: '收口周',
      lead: '五步就绪。',
      threads: [{ id: 'th-1', title: '五步重构', span: '12.20–12.23', status: 'active', summary: '完成架构对齐。', beats: [] }],
      drawers: [{ id: 'dr-1', title: '渲染排查', span: '12.22', status: 'done', summary: '修复遮挡。', outcome: '完成' }],
      scraps: [
        { id: 'sc-1', title: '凌晨疲劳', note: 'PRIVATE_SKILL_MOOD', kind: 'mood', evidence: [] },
        { id: 'sc-2', title: '小点子', note: '加一个轻光标', kind: 'spark', evidence: [] },
      ],
      openEnds: [{ id: 'oe-1', title: '未闭环线头', where: 'w', note: 'OPEN_END_NOTE' }],
    },
    aiLetter: {
      scope: 'full',
      title: '自由发言',
      blocks: [{ kind: 'p', text: '坦诚相待。' }],
      highlights: [{ phrase: '坦诚相待', quote: '我们坦诚聊一次', where: '2026-12-22', alt: '也可能是直说' }],
      signoff: '搭档',
      gifts: [{
        name: '两笔线稿',
        why: '给这次复盘留个记号。',
        svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="M8 24h32"/><path d="M24 8v32"/></svg>',
      }],
      game: { html: '<iframe src="https://example.invalid/"></iframe>' },
      colophon: { displayName: 'Skill Model', generatedAt: '2026-12-23' },
    },
    portraitTraits: [{ slot: 'aura', title: '先封闸者', blurb: '先划边界再动手。', hasHealthCue: true, evidence: [{ quote: '先别动', where: '2026-12-20' }] }],
  };

  const fullHtml = renderInteractiveReviewHtml(sample, { includeSelf: true, showVerifiedSources: true });
  assert.equal(isStaticHtml(fullHtml), true);
  assert.match(fullHtml, /id="domain-M"/);
  assert.match(fullHtml, /id="domain-L"/);
  assert.match(fullHtml, /\.lt-gift summary svg\{[^}]*fill:none;stroke:currentColor;stroke-width:1\.8;stroke-linecap:round;stroke-linejoin:round/);
  assert.match(fullHtml, /class="lt-gift"><summary><svg[^>]*>[\s\S]*M8 24h32[\s\S]*两笔线稿/);
  assert.doesNotMatch(fullHtml, /<script\b|<iframe\b/);
  assert.match(fullHtml, /id="domain-I"/);
  assert.match(fullHtml, /先封闸者/);
  assert.match(fullHtml, /OPEN_END_NOTE/);

  const pubHtml = renderInteractiveReviewHtml(sample, { includeSelf: false, showVerifiedSources: false });
  assert.equal(isStaticHtml(pubHtml), true);
  assert.doesNotMatch(pubHtml, /id="domain-L"|id="domain-I"|PRIVATE_SKILL_MOOD|先封闸者|Skill Model/);

  // Public aiLetter survives includeSelf: false
  const pubLetterHtml = renderInteractiveReviewHtml({ ...sample, aiLetter: { ...sample.aiLetter, scope: 'public' } }, { includeSelf: false });
  assert.match(pubLetterHtml, /id="domain-L"/);
  assert.match(pubLetterHtml, /Public layer only|仅公开协作层/);

  // Deck hard cap <= 9 pages even with 4 free pages + cover + H/A/S/I + newworld
  const bigDeck = {
    ...sample,
    deck: true,
    matchedDims: ['H1', 'A1', 'S1'],
    freeReview: {
      mode: 'kaleidoscope',
      title: '自由',
      cards: Array.from({ length: 14 }, (_, i) => ({ type: 'note', title: `片段 ${i + 1}`, text: `第 ${i + 1} 段长文内容，`.repeat(8) })),
    },
  };
  const deckHtml = renderDeckHtml(bigDeck, { includeSelf: true, includeFree: true });
  const pageCount = (deckHtml.match(/data-page="[^"]+"/g) || []).length;
  assert.ok(pageCount >= 5 && pageCount <= 9, `expected 5..9 share deck pages, got ${pageCount}`);
});
