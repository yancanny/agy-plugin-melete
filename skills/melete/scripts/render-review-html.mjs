#!/usr/bin/env node
// Melete 完整版离线交互阅读 HTML 生成器（薄 CLI 入口，复用 review-html-renderer.mjs 单一来源）。
// 用法：node render-review-html.mjs <review.json> --out <目录> [--name <前缀>] [--style <文明>] [--redactions <json>] [--hide-projects] [--no-self]

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkShare, readShareFile } from './check-share.mjs';
import { CIV_STYLES, formatSkillDim, pickCivilizationStyle, shareLocale } from './render-share.mjs';
import { assertValidReview } from './review-contract.mjs';
import { isSelfObservation, renderMeleteReviewHtml } from './review-html-renderer.mjs';

const here = dirname(fileURLToPath(import.meta.url));

function loadCatalogMethods() {
  const methodsPath = join(here, '..', 'references', 'methods.json');
  if (!existsSync(methodsPath)) return [];
  try { return JSON.parse(readFileSync(methodsPath, 'utf8')); } catch { return []; }
}

export function renderInteractiveReviewHtml(data, { includeSelf = true, redactions = {}, style = '' } = {}) {
  const names = Object.keys(redactions).filter(name => name.trim()).sort((a, b) => b.length - a.length);
  const pattern = names.length ? new RegExp(names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gu') : null;
  const redact = value => (pattern && typeof value === 'string' ? value.replace(pattern, m => redactions[m]) : (value ?? ''));

  const lang = data.lang || data.meta?.lang || 'zh';
  const isZh = lang.startsWith('zh');
  const locale = shareLocale(lang);
  const styleId = pickCivilizationStyle(lang, style || data.style);
  const range = data.range || data.meta?.range || '';
  const rangeText = typeof range === 'object'
    ? (data.meta?.rangeLabel || [range.since, range.until].filter(Number.isFinite).map(d => new Date(d).toISOString().slice(0, 10)).join(' – '))
    : range;
  const legacyPrivateOverview = !includeSelf && data.meta?.generation?.stages !== 2 &&
    Boolean(data.self?.length || data.inner?.length || data.self_letter ||
      [data.usage, data.mirrors, data.aiCards, data.ai_side?.mirrors, data.society].some(list => Array.isArray(list) && list.some(isSelfObservation)));

  const cleanCard = c => ({
    dimension: redact(c.dimension || ''),
    title: redact(c.title || ''),
    eventTitle: redact(c.eventTitle || ''),
    body: redact(c.body || c.line || c.seen || c.shareLine || ''),
    ask: redact(c.ask || c.question || ''),
    mechanism: redact(c.mechanism || ''),
    shareDate: redact(c.shareDate ?? c.date ?? ''),
    source: redact(c.source || ''),
    judgment: redact(c.judgment || ''),
    counterHypothesis: redact(c.counterHypothesis || ''),
    readings: Array.isArray(c.readings) ? c.readings.filter(r => r?.text).map(r => ({ text: redact(r.text) })) : [],
    glossary: Array.isArray(c.glossary) ? c.glossary.filter(g => g?.term && g?.definition).map(g => ({ term: redact(g.term), definition: redact(g.definition) })) : [],
    evidence: Array.isArray(c.evidence) ? c.evidence.filter(e => e?.quote).map(e => ({ quote: redact(e.quote), where: redact(e.where || '') })) : [],
  });

  const toCards = (list, privateSection = false) => (Array.isArray(list) ? list : [])
    .filter(c => c && (privateSection || !isSelfObservation(c)) && (c.title || c.body || c.line || c.shareLine))
    .map(cleanCard);

  const domains = [
    {
      id: 'H', name: isZh ? '你的用法' : 'How you use AI',
      sub: isZh ? '你怎样把事交给 AI、怎样拍板与留白' : 'How you steer, verify, and collaborate',
      adviceTitle: isZh ? '优化建议' : 'Workflow suggestions',
      cards: toCards(data.usage || data.mirrors),
      adviceText: redact(data.usageAdvice || data.advice?.H?.[0]?.body || ''),
      question: redact(data.usageQuestion || data.chapterQuestions?.H || ''),
    },
    {
      id: 'A', name: isZh ? 'AI 的表现' : 'How AI performed',
      sub: isZh ? '它是否诚实、守分寸、能止损、听劝' : 'Delivery, honesty, boundaries, and steering',
      adviceTitle: isZh ? '风险防范' : 'Risk & guardrails',
      cards: toCards(data.aiCards || data.ai_side?.mirrors),
      adviceText: redact(data.aiAdvice || data.advice?.A?.[0]?.body || ''),
      noteToAi: redact(data.noteToAi || data.ai_side?.note_to_ai || ''),
      question: redact(data.aiQuestion || data.chapterQuestions?.A || ''),
    },
    {
      id: 'S', name: isZh ? '社会互动' : 'Social interaction',
      sub: isZh ? '你们一起产出的东西，怎样走向他人与世界' : 'How your joint work meets other people',
      adviceTitle: isZh ? '外部应对' : 'Outward collaboration',
      cards: toCards(data.society),
      adviceText: redact(data.societyAdvice || data.advice?.S?.[0]?.body || ''),
      question: redact(data.societyQuestion || data.chapterQuestions?.S || ''),
    },
  ];

  const selfDomain = includeSelf ? {
    cards: toCards(data.self || data.inner, true),
    adviceText: redact(data.selfAdvice || data.advice?.I?.[0]?.body || ''),
    question: redact(data.selfQuestion || data.chapterQuestions?.I || ''),
  } : null;

  const experiments = (Array.isArray(data.experiments) ? data.experiments : [])
    .filter(e => e?.try)
    .map(e => ({ try: redact(e.try), why: redact(e.why || ''), check: redact(e.check || '') }));
  const recentUpdate = data.recentUpdate ? {
    year: data.recentUpdate.year,
    title: redact(data.recentUpdate.title || ''),
    range: redact(data.recentUpdate.range || ''),
    summary: redact(data.recentUpdate.summary || ''),
    stats: data.recentUpdate.stats || null,
  } : null;

  return renderMeleteReviewHtml({
    lang,
    style: styleId,
    title: legacyPrivateOverview ? '' : redact(data.title || ''),
    range: redact(rangeText),
    prelude: legacyPrivateOverview ? '' : redact(data.prelude || data.shareCoverNote || data.summary || ''),
    coda: legacyPrivateOverview ? '' : redact(data.coda || ''),
    question: legacyPrivateOverview ? '' : redact(data.question || ''),
    numbers: (Array.isArray(data.numbers) ? data.numbers.slice(0, 4) : []).map(n => ({ value: redact(n.value), label: redact(n.label) })),
    monthlyPulse: Array.isArray(data.monthlyPulse) ? data.monthlyPulse : (data.meta?.rhythmDetail?.monthly_intensity || []),
    anchorTime: redact(data.anchorTime || data.meta?.rhythmDetail?.anchor_moment || ''),
    domains,
    selfDomain,
    experiments,
    recentUpdate,
    methods: loadCatalogMethods(),
    formatDim: raw => formatSkillDim(raw, locale),
  });
}

function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const taken = new Set(['--out', '--name', '--redactions', '--style'].map(opt).filter(Boolean));
  const input = args.find(a => !a.startsWith('--') && !taken.has(a));
  if (!input) {
    console.error('用法：node render-review-html.mjs <review.json> --out <目录> [--name <前缀>] [--style <文明>] [--redactions <json>] [--hide-projects] [--no-self]');
    process.exit(2);
  }
  const data = JSON.parse(readShareFile(input));
  assertValidReview(data);
  const includeSelf = !(args.includes('--no-self') || args.includes('--public-only'));
  const outDir = resolve(opt('--out') || '.');
  const base = opt('--name') || 'melete-review-interactive';
  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,120}$/u.test(base) || base.includes('..')) throw new Error('无效导出文件名前缀');
  const redactionPath = opt('--redactions');
  const redactions = redactionPath ? JSON.parse(readShareFile(redactionPath)) : {};
  if (!redactions || typeof redactions !== 'object' || Array.isArray(redactions) || Object.values(redactions).some(value => typeof value !== 'string')) {
    throw new Error('匿名化清单需要使用名称到替换文本的 JSON 对象');
  }
  if (args.includes('--hide-projects')) {
    const names = [data.meta?.project, ...(data.meta?.projects || []), ...(data.meta?.shareStats?.projects || []), ...(data.projectNames || [])];
    const placeholder = /^(zh|ja)/i.test(data.lang || data.meta?.lang || 'zh') ? '某项目' : 'a project';
    for (const raw of names) {
      const name = typeof raw === 'string' ? raw.trim() : '';
      if (name.length >= 2 && !Object.hasOwn(redactions, name)) {
        Object.defineProperty(redactions, name, { value: placeholder, enumerable: true });
      }
    }
  }
  const styleId = pickCivilizationStyle(data.lang || data.meta?.lang || 'zh', opt('--style') || data.style);
  const html = renderInteractiveReviewHtml(data, { includeSelf, redactions, style: styleId });
  const { errors } = checkShare(html, { isHtml: true, includeSelf });
  if (errors.length) throw new Error(errors.join('；'));
  mkdirSync(outDir, { recursive: true });
  const outFile = join(outDir, base + '.html');
  writeFileSync(outFile, html, { mode: 0o600 });
  console.log(`✓ 文明风格：${CIV_STYLES[styleId]?.name || styleId} (${styleId})`);
  console.log(`✓ 完整交互 HTML：${outFile}`);
}

const isMain = () => {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
};
if (isMain()) main();
