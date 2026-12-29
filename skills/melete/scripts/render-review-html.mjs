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
import { buildCoverMeta, normalizeFreeReview, validateCustomSvgQuality } from './free-review.mjs';

const here = dirname(fileURLToPath(import.meta.url));

function loadCatalogMethods() {
  const methodsPath = join(here, '..', 'references', 'methods.json');
  if (!existsSync(methodsPath)) return [];
  try { return JSON.parse(readFileSync(methodsPath, 'utf8')); } catch { return []; }
}

const DOMAIN_I18N = {
  zh: {
    H: ['你的用法', '你怎样把事交给 AI、怎样拍板与留白', '优化建议'],
    A: ['AI 的表现', '它是否诚实、守分寸、能止损、听劝', '风险防范'],
    S: ['社会互动', '你们一起产出的东西，怎样走向他人与世界', '外部应对'],
  },
  en: {
    H: ['How you use AI', 'How you steer, verify, and collaborate', 'Workflow suggestions'],
    A: ['How AI performed', 'Delivery, honesty, boundaries, and steering', 'Risk & guardrails'],
    S: ['Social interaction', 'How your joint work meets other people', 'Outward collaboration'],
  },
  ja: {
    H: ['あなたの使い方', 'AI への任せ方、判断、余白の取り方', '改善のヒント'],
    A: ['AI の振る舞い', '誠実さ、節度、歯止め、軌道修正', 'リスク対策'],
    S: ['社会との関わり', 'AI と作ったものが外の世界へどう届くか', '外向きの協働'],
  },
  ko: {
    H: ['당신의 사용법', 'AI에게 일을 맡기고 결정하며 여백을 두는 방식', '작업 개선 제안'],
    A: ['AI의 모습', '정직함, 선 지키기, 멈춤, 피드백 수용', '위험 대비'],
    S: ['사회적 상호작용', 'AI와 만든 결과물이 바깥세상과 만나는 방식', '대외 협업'],
  },
  es: {
    H: ['Cómo usas la IA', 'Cómo diriges, verificas y colaboras', 'Sugerencias de flujo'],
    A: ['Desempeño de la IA', 'Entrega, honestidad, límites y respuesta', 'Riesgos y resguardos'],
    S: ['Interacción social', 'Cómo llega a otros lo que produces con la IA', 'Colaboración externa'],
  },
  fr: {
    H: ['Votre usage de l’IA', 'Comment vous orientez, vérifiez et collaborez', 'Pistes d’amélioration'],
    A: ['Comportement de l’IA', 'Fiabilité, honnêteté, limites et écoute', 'Risques et garde-fous'],
    S: ['Interaction sociale', 'Comment vos productions rencontrent le monde', 'Collaboration externe'],
  },
  de: {
    H: ['Deine KI-Nutzung', 'Wie du steuerst, prüfst und zusammenarbeitest', 'Ablauf-Hinweise'],
    A: ['Verhalten der KI', 'Lieferung, Ehrlichkeit, Grenzen und Korrektur', 'Risiken & Leitplanken'],
    S: ['Gesellschaftliche Wirkung', 'Wie gemeinsame Ergebnisse nach außen wirken', 'Zusammenarbeit nach außen'],
  },
  ru: {
    H: ['Как вы работаете с ИИ', 'Как вы направляете, проверяете и сотрудничаете', 'Рекомендации'],
    A: ['Поведение ИИ', 'Честность, границы, точность и реакция на правки', 'Риски и защита'],
    S: ['Взаимодействие с миром', 'Как совместные результаты выходят к другим людям', 'Внешняя работа'],
  },
  pt: {
    H: ['Como você usa a IA', 'Como você conduz, verifica e colabora', 'Sugestões de fluxo'],
    A: ['Desempenho da IA', 'Entrega, honestidade, limites e ajustes', 'Riscos e cuidados'],
    S: ['Interação social', 'Como o que vocês produzem alcança outras pessoas', 'Colaboração externa'],
  },
};

export function renderInteractiveReviewHtml(data, { includeSelf = true, showVerifiedSources = true, redactions = {}, style = '' } = {}) {
  const names = Object.keys(redactions).filter(name => name.trim()).sort((a, b) => b.length - a.length);
  const pattern = names.length ? new RegExp(names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gu') : null;
  const redact = value => (pattern && typeof value === 'string' ? value.replace(pattern, m => redactions[m]) : (value ?? ''));

  const lang = data.lang || data.meta?.lang || 'zh';
  const domDict = DOMAIN_I18N[String(lang || 'en').slice(0, 2).toLowerCase()] || DOMAIN_I18N.en;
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
    polarity: ['critical', 'mixed', 'positive'].includes(c.polarity) ? c.polarity : '',
    gain: redact(c.gain || ''),
    cost: redact(c.cost || ''),
    perspective: redact(c.perspective || ''),
    signals: Array.isArray(c.signals) ? c.signals.map(s => redact(String(s || ''))).filter(Boolean).slice(0, 4) : [],
    readings: Array.isArray(c.readings) ? c.readings.filter(r => r?.text).map(r => ({ text: redact(r.text) })) : [],
    glossary: Array.isArray(c.glossary) ? c.glossary.filter(g => g?.term && g?.definition).map(g => ({ term: redact(g.term), definition: redact(g.definition) })) : [],
    evidence: Array.isArray(c.evidence) ? c.evidence.filter(e => e?.quote).map(e => ({ quote: redact(e.quote), where: redact(e.where || '') })) : [],
  });

  const toCards = (list, privateSection = false) => (Array.isArray(list) ? list : [])
    .filter(c => c && (privateSection || !isSelfObservation(c)) && (c.title || c.body || c.line || c.shareLine))
    .map(cleanCard);

  const domains = [
    {
      id: 'H', name: domDict.H[0], sub: domDict.H[1], adviceTitle: domDict.H[2],
      cards: toCards(data.usage || data.mirrors),
      adviceText: redact(data.usageAdvice || data.advice?.H?.[0]?.body || ''),
      question: redact(data.usageQuestion || data.chapterQuestions?.H || ''),
    },
    {
      id: 'A', name: domDict.A[0], sub: domDict.A[1], adviceTitle: domDict.A[2],
      cards: toCards(data.aiCards || data.ai_side?.mirrors),
      adviceText: redact(data.aiAdvice || data.advice?.A?.[0]?.body || ''),
      noteToAi: redact(data.noteToAi || data.ai_side?.note_to_ai || ''),
      question: redact(data.aiQuestion || data.chapterQuestions?.A || ''),
    },
    {
      id: 'S', name: domDict.S[0], sub: domDict.S[1], adviceTitle: domDict.S[2],
      cards: toCards(data.society),
      adviceText: redact(data.societyAdvice || data.advice?.S?.[0]?.body || ''),
      question: redact(data.societyQuestion || data.chapterQuestions?.S || ''),
    },
  ];

  const portraitPlacards = includeSelf && Array.isArray(data.portraitTraits)
    ? data.portraitTraits.slice(0, 8).filter(p => p?.title && p?.blurb).map(p => ({
        slot: redact(p.slot || ''),
        badge: redact(p.badge || ''),
        title: redact(p.title || ''),
        blurb: redact(p.blurb || ''),
        altRead: redact(p.altRead || ''),
        hasHealthCue: Boolean(p.hasHealthCue),
        evidence: Array.isArray(p.evidence) ? p.evidence.slice(0, 2).filter(e => e?.quote).map(e => ({ quote: redact(e.quote), where: redact(e.where || '') })) : [],
      }))
    : [];
  const selfDomain = includeSelf ? {
    cards: toCards(data.self, true),
    placards: portraitPlacards,
    adviceText: redact(data.selfAdvice || data.advice?.I?.[0]?.body || ''),
    question: redact(data.selfQuestion || data.chapterQuestions?.I || ''),
  } : null;
  const rawMem = data.memory && typeof data.memory === 'object' ? data.memory : null;
  const mapMemList = (list, filterFn = () => true) => (Array.isArray(list) ? list : [])
    .filter(item => item && filterFn(item))
    .map(item => ({
      ...item,
      title: redact(item.title || ''),
      span: redact(item.span || ''),
      summary: redact(item.summary || ''),
      note: redact(item.note || ''),
      where: redact(item.where || ''),
      outcome: redact(item.outcome || ''),
      beats: Array.isArray(item.beats) ? item.beats.map(b => ({
        ...b,
        date: redact(b?.date || ''),
        label: redact(b?.label || ''),
        note: redact(b?.note || ''),
        evidence: Array.isArray(b?.evidence) ? b.evidence.slice(0, 1).filter(e => e?.quote).map(e => ({ quote: redact(e.quote), where: redact(e.where || '') })) : [],
      })) : [],
      evidence: Array.isArray(item.evidence) ? item.evidence.slice(0, 1).filter(e => e?.quote).map(e => ({ quote: redact(e.quote), where: redact(e.where || '') })) : [],
    }));
  const memorySpace = rawMem ? {
    source: rawMem.source || 'curated',
    headline: redact(rawMem.headline || ''),
    lead: redact(rawMem.lead || ''),
    threads: mapMemList(rawMem.threads),
    drawers: mapMemList(rawMem.drawers),
    scraps: mapMemList(rawMem.scraps, sc => includeSelf || sc.kind !== 'mood'),
    openEnds: mapMemList(rawMem.openEnds),
  } : null;
  const rawLetter = data.aiLetter && typeof data.aiLetter === 'object' ? data.aiLetter : null;
  const aiLetter = rawLetter && (includeSelf || rawLetter.scope === 'public') && Array.isArray(rawLetter.blocks) && rawLetter.blocks.length ? {
    scope: rawLetter.scope === 'public' ? 'public' : 'full',
    title: redact(rawLetter.title || ''),
    dateLine: redact(rawLetter.dateLine || ''),
    toneTag: redact(rawLetter.toneTag || ''),
    salutation: redact(rawLetter.salutation || ''),
    blocks: rawLetter.blocks.map(b => {
      if (!b || typeof b !== 'object') return null;
      if (b.kind === 'divider') return { kind: 'divider' };
      if (b.kind === 'list') return { kind: 'list', items: (Array.isArray(b.items) ? b.items : []).map(x => redact(String(x || ''))).filter(Boolean) };
      return { kind: b.kind || 'p', text: redact(b.text || ''), ...(b.note ? { note: redact(b.note) } : {}) };
    }).filter(Boolean),
    closingQuestion: redact(rawLetter.closingQuestion || ''),
    signoff: redact(rawLetter.signoff || ''),
    ps: redact(rawLetter.ps || ''),
    highlights: (Array.isArray(rawLetter.highlights) ? rawLetter.highlights : []).filter(h => h?.phrase && h?.quote).map(h => ({
      phrase: redact(h.phrase), quote: redact(h.quote), where: redact(h.where || ''), alt: redact(h.alt || ''),
    })),
    gifts: (Array.isArray(rawLetter.gifts) ? rawLetter.gifts : []).map(g => {
      const checked = typeof g?.svg === 'string' ? validateCustomSvgQuality(g.svg, { minWidth: 32, minHeight: 32, maxLen: 4500, allowText: false, minShapes: 2 }) : { ok: false, svg: '' };
      const name = redact(g?.name || '').trim().slice(0, 24);
      const why = redact(g?.why || '').trim().slice(0, 140);
      const quotePhrase = redact(g?.quotePhrase || '').trim().slice(0, 120);
      return (name && why && checked.ok && checked.svg) ? { name, why, ...(quotePhrase ? { quotePhrase } : {}), svg: checked.svg } : null;
    }).filter(Boolean).slice(0, 4),
    colophon: showVerifiedSources && rawLetter.colophon ? rawLetter.colophon : null,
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

  const cover = buildCoverMeta(data, lang);
  const freeReview = normalizeFreeReview(data.freeReview, redact);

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
    memorySpace,
    aiLetter,
    selfDomain,
    freeReview,
    experiments,
    recentUpdate,
    methods: loadCatalogMethods(),
    promoFooterYear: cover.footerYear,
    formatDim: raw => formatSkillDim(raw, locale),
    showVerifiedSources,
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
  const showVerifiedSources = !args.includes('--hide-sources');
  const html = renderInteractiveReviewHtml(data, { includeSelf, showVerifiedSources, redactions, style: styleId });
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
