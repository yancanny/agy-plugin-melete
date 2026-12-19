import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { assembleBody, inspectReview } from './review-contract.mjs';
import { renderMeleteReviewHtml } from './review-html-renderer.mjs';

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
  for (const title of ['证据不足，尚不足以判断', 'Verification-minded AI collaborator', 'Review-focused collaborator']) {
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
