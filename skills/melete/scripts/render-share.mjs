#!/usr/bin/env node
// Melete 分享：把 share.json 填进 assets/share.html，检查后导出长图（PNG）和/或 HTML。
// 只在本机运行：长图由本机已安装的 Chrome / Edge / Chromium 在无界面模式下渲染，不联网、不下载任何东西。
//
// 用法：
//   node render-share.mjs share.json --out <目录> --png          只出长图
//   node render-share.mjs share.json --out <目录> --html         只出 HTML
//   node render-share.mjs share.json --out <目录> --png --html   两样都出
//   可选：--name <文件名前缀>   默认 melete-share
//         --browser <路径>      指定浏览器
//
// 需要 Node 22 以上（用到内置 WebSocket）。

import { readFileSync, writeFileSync, mkdirSync, existsSync, mkdtempSync, renameSync, rmSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir, platform } from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkShare, readShareFile, shareText } from './check-share.mjs';

import { assertValidReview, shareCardText } from './review-contract.mjs';
import { isSelfObservation } from './review-html-renderer.mjs';
import {
  aiAttributionText,
  buildCoverMeta,
  freeReviewLabels,
  normalizeFreeReview,
  paginateFreeReview,
  promoFooterHtml,
  renderFreeBlockHtml,
  renderPrismaCardStaticHtml,
} from './free-review.mjs';

const here = dirname(fileURLToPath(import.meta.url));

const LABELS = {
  zh: { mark: 'Melete · 我的 AI 复盘', mirrors: '你的用法与观察', ai: 'AI 的表现', question: '收束问题', experiment: '试试这么做', signature: 'Melete · 我的 AI 复盘' },
  en: { mark: 'Melete · My AI Debrief', mirrors: 'How you use AI', ai: 'How AI performed', question: 'One question', experiment: 'Try this', signature: 'Melete · My AI Debrief' },
  ja: { mark: 'Melete · わたしの AI 感想戦', mirrors: 'あなたの使い方', ai: 'AI の振る舞い', question: 'ひとつの問い', experiment: '試してみること', signature: 'Melete · わたしの AI 感想戦' },
};
const ROMAN = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ'];

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// 先做 HTML 转义，再将可选 **重点句** 转为 <mark>，确保绝不引入任意标签。
const emph = (s) => esc(s).replace(/\*\*([^*\n]+)\*\*/g, '<mark>$1</mark>');

function renderShareCardText(card) {
  const text = shareCardText(card);
  if (!card.eventTitle) return emph(text);
  return esc(card.eventTitle) + emph(text.slice(card.eventTitle.length));
}

function present(v) {
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'boolean') return v;
  return v !== undefined && v !== null && String(v).trim() !== '';
}

export function fill(tpl, data) {
  const labels = { ...(LABELS[data.lang] || LABELS.en), ...(data.labels || {}) };
  const cover = buildCoverMeta(data, data.lang || 'zh');
  const aiSource = data.ai && typeof data.aiSource === 'string' ? data.aiSource.trim() : '';
  const sourceNote = (data.lang || 'zh').startsWith('zh')
    ? '由你选用的 AI 生成的个人复盘，基于分享者选定的会话。' + (aiSource ? ' 名称仅标明对应记录的来源，所提及的厂商未审核或背书。' : '')
    : `${aiAttributionText(data.lang || 'en')}. Personal review of selected sessions.` + (aiSource ? ' Names identify the cited sources. No provider review or endorsement.' : '');
  const promoHtml = promoFooterHtml(data.lang || 'zh', cover.footerYear);
  data = { ...data, aiSource, sourceNote };
  let html = tpl.replace(/^<!doctype html>\s*<!--[\s\S]*?-->\s*/i, '<!doctype html>\n');
  html = html.replace(/<!--each:(\w+)-->([\s\S]*?)<!--\/each:\1-->/g, (_, key, body) =>
    (data[key] || []).map((item, i) =>
      body.replace(/\{\{\.n\}\}/g, ROMAN[i] || String(i + 1))
        .replace(/\{\{\.(\w+)\}\}/g, (_m, field) => {
          if (key !== 'mirrors') return esc(item[field]);
          if (field === 'lineClass') return item.eventTitle ? ' dual-title-body' : '';
          if (field === 'line') return item.eventTitle ? renderShareCardText(item) : emph(item.line);
          return field === 'title' ? emph(item.title) : esc(item[field]);
        })).join(''));
  html = html.replace(/<!--if:(\w+)-->([\s\S]*?)<!--\/if:\1-->/g, (_, key, body) => (present(data[key]) ? body : ''));
  html = html.replace(/\{\{label\.(\w+)\}\}/g, (_, k) => esc(labels[k] || ''));
  html = html.replace(/\{\{promoFooterHtml\}\}/g, () => promoHtml);
  html = html.replace(/\{\{(\w+)\}\}/g, (_, k) => esc(data[k]));
  return html;
}

function findBrowser(explicit) {
  if (explicit) return existsSync(explicit) ? explicit : null;
  const os = platform();
  const cands = os === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  ] : os === 'win32' ? [
    `${process.env['PROGRAMFILES']}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env['PROGRAMFILES(X86)']}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env['LOCALAPPDATA']}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env['PROGRAMFILES(X86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env['PROGRAMFILES']}\\Microsoft\\Edge\\Application\\msedge.exe`,
  ] : [];
  for (const c of cands) if (c && existsSync(c)) return c;
  if (os !== 'win32') {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
      try { return execFileSync('which', [name], { encoding: 'utf8' }).trim() || null; } catch {}
    }
  }
  return null;
}

async function screenshot(browser, htmlFile, pngFile, width = 1080) {
  if (typeof WebSocket === 'undefined') throw new Error('需要 Node 22 以上（内置 WebSocket）');
  const profile = mkdtempSync(join(tmpdir(), 'melete-share-'));
  const proc = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync',
    '--hide-scrollbars', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  try {
    const wsUrl = await new Promise((ok, fail) => {
      let buf = '';
      const t = setTimeout(() => fail(new Error('浏览器没有启动')), 15000);
      proc.stderr.on('data', (d) => {
        buf += d;
        const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
        if (m) { clearTimeout(t); ok(m[1]); }
      });
      const stop = () => { clearTimeout(t); fail(new Error('浏览器提前退出')); };
      proc.once('exit', stop);
      proc.once('error', stop);
    });

    const ws = new WebSocket(wsUrl);
    await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('连不上浏览器')), 5000);
      ws.onopen = () => { clearTimeout(timer); ok(); };
      ws.onerror = () => { clearTimeout(timer); fail(new Error('连不上浏览器')); };
    });
    let id = 0;
    const pending = new Map();
    const waiters = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { ok, fail } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? fail(new Error(msg.error.message)) : ok(msg.result);
      } else if (msg.method) {
        for (const w of waiters) if (w.method === msg.method) w.ok(msg.params);
      }
    };
    const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
      const mid = ++id;
      const timer = setTimeout(() => {
        pending.delete(mid);
        fail(new Error('浏览器渲染超时'));
      }, 10000);
      pending.set(mid, {
        ok: value => { clearTimeout(timer); ok(value); },
        fail: error => { clearTimeout(timer); fail(error); },
      });
      ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    const once = (method) => new Promise((ok) => {
      const timer = setTimeout(() => ok(false), 10000);
      waiters.push({ method, ok: () => { clearTimeout(timer); ok(true); } });
    });

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', { width, height: 1200, deviceScaleFactor: 2, mobile: false }, sessionId);
    const loaded = once('Page.loadEventFired');
    await send('Page.navigate', { url: pathToFileURL(htmlFile).href }, sessionId);
    if (!await loaded) throw new Error('分享页面载入超时');
    const { result } = await send('Runtime.evaluate', {
      expression: 'document.fonts.ready.then(() => Math.ceil(document.documentElement.scrollHeight))',
      awaitPromise: true, returnByValue: true,
    }, sessionId);
    const height = Math.max(600, Number(result.value) || 1600);
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false }, sessionId);
    const shot = await send('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 },
    }, sessionId);
    writeFileSync(pngFile, Buffer.from(shot.data, 'base64'));
    try { await send('Browser.close'); } catch {}
    ws.close();
  } finally {
    try { proc.kill(); } catch {}
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  }
}

export function matchSkillMethods(matchedDims = [], lang = 'zh', limit = 3) {
  const methodsPath = join(here, '..', 'references', 'methods.json');
  if (!existsSync(methodsPath)) return [];
  const catalog = JSON.parse(readFileSync(methodsPath, 'utf8'));
  const dims = (Array.isArray(matchedDims) ? matchedDims : [])
    .map(d => String(d || '').trim().match(/^[A-Z]\d+(?:\.\d+)?/)?.[0] || '')
    .filter(Boolean);
  const dirOf = c => String(c).split('.')[0];
  const scored = [];
  catalog.forEach((m, index) => {
    let best = 0;
    let hits = 0;
    for (const code of dims) {
      let s = 0;
      for (const d of (m.dims || [])) {
        if (d === code) s = Math.max(s, 2);
        else if (dirOf(d) === dirOf(code)) s = Math.max(s, 1);
      }
      if (s > 0) hits += 1;
      if (s > best) best = s;
    }
    if (best > 0) scored.push({ m, index, score: best, hits });
  });
  const picks = [];
  const left = scored.slice();
  while (picks.length < limit && left.length) {
    const top = Math.max(...left.map(x => x.score));
    const pool = left.filter(x => x.score === top);
    const kinds = new Set(picks.map(p => p.m.kind));
    pool.sort((a, b) => (kinds.has(b.m.kind) ? 0 : 1) - (kinds.has(a.m.kind) ? 0 : 1) || b.hits - a.hits || a.index - b.index);
    picks.push(pool[0]);
    left.splice(left.indexOf(pool[0]), 1);
  }
  const chosen = picks.length ? picks.map(p => p.m) : ['workflow', 'skill', 'technique'].map(k => catalog.find(m => m.kind === k)).filter(Boolean);
  const code = String(lang || 'zh').slice(0, 2);
  return chosen.slice(0, limit).map(m => {
    const txt = Object.assign({}, m.text?.en || {}, m.text?.[code] || {});
    return { kind: m.kind, title: txt.title || '', near: txt.near || txt.what || '', try: txt.try || '', check: txt.check || '', example: txt.example || '', source: m.source?.name || '' };
  });
}

function isDeckData(data) {
  return Boolean(data && (data.deck || data.freeReview || Array.isArray(data.usage) || Array.isArray(data.aiCards) || Array.isArray(data.ai_side?.mirrors) || Array.isArray(data.society) || Array.isArray(data.self) || Array.isArray(data.inner) || Array.isArray(data.matchedDims) || Array.isArray(data.methods) || data.advice || data.chapterQuestions));
}

export const CIV_STYLES = {
  greek: { name: '古希腊', mark: 'Μ', nums: ['Αʹ', 'Βʹ', 'Γʹ', 'Δʹ', 'Εʹ', 'Ϛʹ'], light: { paper: '#f6f1e6', card: '#fffdfa', ac: '#2f5f8f', ac2: '#b0683e' }, dark: { paper: '#10141d', card: '#181e2b', ac: '#9dc0e6', ac2: '#e0a27c' } },
  chinese: { name: '中国古代', mark: '复盘', nums: ['卷壹', '卷贰', '卷叁', '卷肆', '卷伍', '卷陆'], light: { paper: '#f5ecdb', card: '#fffdf7', ac: '#b4392a', ac2: '#2d6f7e' }, dark: { paper: '#14110e', card: '#1e1915', ac: '#e8a294', ac2: '#93c7cf' } },
  babylonian: { name: '古巴比伦', mark: '✶', nums: ['▾', '▾▾', '▾▾▾', '▾▾▾▾', '▾▾▾▾▾', '✶'], light: { paper: '#f4ecda', card: '#fdf9f0', ac: '#2b4a94', ac2: '#b8862b' }, dark: { paper: '#0c0f1d', card: '#14192d', ac: '#a8bff0', ac2: '#e6c27a' } },
  indian: { name: '古印度', mark: '❁', nums: ['१', '२', '३', '४', '५', '६'], light: { paper: '#f6ece1', card: '#fffaf4', ac: '#b0501a', ac2: '#2c7a63' }, dark: { paper: '#140d14', card: '#1f1520', ac: '#f3ad7e', ac2: '#86d1ba' } },
  egyptian: { name: '古埃及', mark: '☥', nums: ['❘', '❘❘', '❘❘❘', '❘❘❘❘', '❘❘❘❘❘', '☥'], light: { paper: '#f6eedb', card: '#fffbf1', ac: '#8a5d0e', ac2: '#1f7f79' }, dark: { paper: '#100d08', card: '#1b160e', ac: '#ecc56f', ac2: '#7bd3ca' } },
  roman: { name: '古罗马', mark: 'M', nums: ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ'], light: { paper: '#f6efe9', card: '#fffbf7', ac: '#8b2135', ac2: '#8a6a2a' }, dark: { paper: '#130c0e', card: '#1e1417', ac: '#ee98a6', ac2: '#dcc084' } },
  maya: { name: '玛雅', mark: '◈', nums: ['•', '••', '•••', '••••', '—', '—•'], light: { paper: '#f5f0e6', card: '#fdfbf6', ac: '#1b7a5a', ac2: '#c68a2c' }, dark: { paper: '#0b1410', card: '#12201a', ac: '#62cba3', ac2: '#e5b35c' } },
  inca: { name: '印加', mark: '☀', nums: ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ'], light: { paper: '#f7efe6', card: '#fffaf4', ac: '#9c2e28', ac2: '#c89628' }, dark: { paper: '#140c0b', card: '#201412', ac: '#f2857e', ac2: '#ecc468' } },
};

export function pickCivilizationStyle(lang = 'zh', explicit = '') {
  const ids = Object.keys(CIV_STYLES);
  if (Object.hasOwn(CIV_STYLES, explicit)) return explicit;
  const code = String(lang || 'zh').slice(0, 2).toLowerCase();
  const localeStyle = ['zh', 'ja', 'ko'].includes(code) ? 'chinese'
    : ['es', 'fr', 'pt', 'it'].includes(code) ? 'roman'
      : ['hi', 'bn', 'ta', 'te', 'mr', 'ur'].includes(code) ? 'indian'
    : ['ar'].includes(code) ? 'egyptian' : ['fa', 'ku'].includes(code) ? 'babylonian' : 'greek';
  // 25% 匹配用户地区，75% 在八大古文明中随机挑选
  if (Math.random() < 0.25) return localeStyle;
  return ids[Math.floor(Math.random() * ids.length)];
}

const SHARE_LOCALES = JSON.parse(readFileSync(join(here, '..', 'references', 'share-locales.json'), 'utf8'));
export const shareLocale = lang => SHARE_LOCALES[String(lang || 'zh').slice(0, 2).toLowerCase()] || SHARE_LOCALES.en;

export function formatSkillDim(raw, locale) {
  const value = String(raw || '').trim();
  const code = (value.toUpperCase().match(/^[HASIT]\d+(?:\.\d+)?/) || [''])[0];
  return locale.dimensions[code] || locale.dimensions[code.split('.')[0]] || value;
}

export function renderDeckHtml(data, { includeSelf = true, includeFree = true, includeCover = true, showVerifiedSources = undefined, style = '', theme = 'auto' } = {}) {
  const lang = data.lang || data.meta?.lang || 'zh';
  const isZh = lang.startsWith('zh');
  const locale = shareLocale(lang);
  const styleId = pickCivilizationStyle(lang, style || data.style);
  const civ = CIV_STYLES[styleId] || CIV_STYLES.chinese;
  const labels = { ...(LABELS[lang] || LABELS.en), ...(data.labels || {}) };
  const freeLabels = freeReviewLabels(lang);
  const cover = buildCoverMeta(data, lang);
  const kindMap = locale.kindLabels;
  const aiSource = typeof data.aiSource === 'string' ? data.aiSource.trim() : '';
  const showSources = showVerifiedSources !== undefined ? Boolean(showVerifiedSources) : true;
  const sourceNote = isZh
    ? '由你选用的 AI 生成的个人复盘，基于分享者选定的会话。' + (aiSource ? ' 名称仅标明对应记录的来源，所提及的厂商未审核或背书。' : '')
    : `${aiAttributionText(lang)}. Personal review of selected sessions.` + (aiSource ? ' Names identify the cited sources. No provider review or endorsement.' : '');
  const rawAiCards = Array.isArray(data.aiCards) && data.aiCards.length ? data.aiCards : (Array.isArray(data.ai_side?.mirrors) ? data.ai_side.mirrors : []);
  const methods = Array.isArray(data.methods) && data.methods.length
    ? data.methods.slice(0, 3)
    : matchSkillMethods(data.matchedDims || [...(data.usage || []), ...rawAiCards, ...(data.society || []), ...(data.mirrors || [])].map(c => c.dimension), lang, 3);
  const publicCards = list => (Array.isArray(list) ? list : []).filter(card => card && !isSelfObservation(card));
  const usageCards = publicCards(Array.isArray(data.usage) && data.usage.length ? data.usage : data.mirrors);
  const aiCards = publicCards(rawAiCards.length ? rawAiCards : (data.ai ? [{ title: labels.ai, line: data.ai }] : []));
  const societyCards = publicCards(data.society);
  const selfCards = includeSelf ? (Array.isArray(data.self) ? data.self : Array.isArray(data.inner) ? data.inner : []) : [];
  const legacyPrivateOverview = !includeSelf && data.meta?.generation?.stages !== 2 &&
    Boolean(data.self?.length || data.inner?.length || data.self_letter ||
      [data.usage, data.mirrors, rawAiCards, data.society].some(list => Array.isArray(list) && list.some(isSelfObservation)));
  const usageAdvice = data.usageAdvice || data.advice?.H?.[0]?.body || '';
  const aiAdvice = data.aiAdvice || data.advice?.A?.[0]?.body || '';
  const societyAdvice = data.societyAdvice || data.advice?.S?.[0]?.body || '';
  const selfAdvice = data.selfAdvice || data.advice?.I?.[0]?.body || '';
  const noteToAi = data.noteToAi || data.ai_side?.note_to_ai || '';
  const usageQuestion = data.usageQuestion || data.chapterQuestions?.H || '';
  const aiQuestion = data.aiQuestion || data.chapterQuestions?.A || '';
  const societyQuestion = data.societyQuestion || data.chapterQuestions?.S || '';
  const selfQuestion = data.selfQuestion || data.chapterQuestions?.I || '';
  const monthlyPulse = Array.isArray(data.monthlyPulse) ? data.monthlyPulse : data.meta?.rhythmDetail?.monthly_intensity;
  const anchorTime = data.anchorTime || data.meta?.rhythmDetail?.anchor_moment || '';
  const rangeText = cover.subtitleDate || (typeof data.range === 'string' && data.range ? data.range : (data.meta?.rangeLabel || (typeof data.meta?.range === 'string' ? data.meta.range : '')));

  const recent = data.recentUpdate;
  const recentCount = recent?.stats?.withUserInput;
  const recentLine = Number.isInteger(recent?.year) && recent.year >= 2000 && recent.year <= 2100
    && Number.isSafeInteger(recentCount) && recentCount >= 0
    ? (isZh ? `${recent.year} 年以来近况 · ${recentCount} 段对话（独立统计）`
      : `${recent.year} year to date · ${recentCount} conversations (counted separately)`)
    : '';
  const coverNote = legacyPrivateOverview ? '' : (data.shareCoverNote || data.prelude || data.summary || '');
  const coverExtraTitle = !legacyPrivateOverview && data.title && data.title !== cover.title ? data.title : '';
  const pages = [];
  if (includeCover) {
    pages.push({
      id: 'overview',
      title: locale.pages.overview.title,
      sub: locale.pages.overview.sub,
      body: () => `
        <div class="hero">
          <div class="top"><span class="mark">${isZh ? '复盘' : 'Μ'}</span><span class="word">Melete</span>${rangeText ? `<span class="range">${esc(rangeText)}</span>` : ''}</div>
          <h1 class="headline">${esc(cover.title)}</h1>
          ${cover.subtitleDate ? `<p class="cover-date">${esc(cover.subtitleDate)}</p>` : ''}
          ${coverExtraTitle ? `<p class="cover-epigraph">${esc(coverExtraTitle)}</p>` : ''}
          ${coverNote ? `<p class="summary">${emph(coverNote)}</p>` : ''}
        </div>
        <div class="content">
          ${(data.numbers || []).length ? `<div class="nums">${(data.numbers || []).slice(0, 4).map(n => `<div class="num"><b>${esc(n.value)}</b><span>${esc(n.label)}</span></div>`).join('')}</div>` : ''}
          ${Array.isArray(monthlyPulse) && monthlyPulse.length === 12 && monthlyPulse.some(v => v > 0) ? (() => {
            const mx = Math.max(1, ...monthlyPulse);
            const bars = monthlyPulse.map((v, i) => {
              const bh = Math.max(8, Math.round(84 * (v / mx)));
              const x = 10 + i * 70;
              return `<rect x="${x}" y="${96 - bh}" width="46" height="${bh}" rx="8" fill="var(--ac)" opacity="${(0.28 + 0.72 * v / mx).toFixed(2)}"/><text x="${x + 23}" y="122" text-anchor="middle" font-size="18" fill="var(--sub)">${i + 1}</text>`;
            }).join('');
            return `<div class="panel"><div class="panel-head"><span>${esc(locale.pulseTitle)}</span>${anchorTime ? `<b>${esc(anchorTime)}</b>` : ''}</div><svg viewBox="0 0 856 132" width="100%" height="132">${bars}</svg></div>`;
          })() : ''}
          ${recentLine ? `<div class="panel">${esc(recentLine)}</div>` : ''}
          ${!legacyPrivateOverview && data.question ? `<div class="q">${esc(data.question)}</div>` : ''}
        </div>`,
    });
  }

  // 有封面时自由复盘从第 2 张开始，无封面从第 1 张开始；自由正文加固定模块最多 4 张，全部排完再接常规报告。
  const freePages = includeFree ? paginateFreeReview(data.freeReview) : [];
  for (const fp of freePages) {
    pages.push({
      id: `free-${fp.index + 1}`,
      title: fp.index === 0 ? (fp.title || freeLabels.tab) : `${freeLabels.tab} · ${fp.index + 1}/${fp.total}`,
      sub: fp.index === 0 ? (fp.subtitle || freeLabels.sub) : aiAttributionText(lang),
      body: () => fp.mode === 'kaleidoscope' && fp.cards?.length
        ? `<div class="content fr-share-content kp-share-content">${fp.cards.map(c => renderPrismaCardStaticHtml(c, lang, { showVerifiedSources: showSources })).join('')}${fp.index === fp.total - 1 ? `<p class="fr-share-attr">${esc(aiAttributionText(lang))}</p>` : ''}</div>`
        : `<div class="content fr-share-content">${fp.blocks.map(b => renderFreeBlockHtml(b, lang)).join('')}${fp.index === fp.total - 1 ? `<p class="fr-share-attr">${esc(aiAttributionText(lang))}</p>` : ''}</div>`,
    });
  }

function skillMomentTag(rawDim, isZh) {
  const d = (String(rawDim || '').toUpperCase().match(/^([HASI])/) || [''])[1];
  if (d === 'H') return isZh ? '当时你是这么说的' : 'What you said';
  if (d === 'A') return isZh ? '当时 AI 是这么做的' : 'What AI did';
  if (d === 'S') return isZh ? '当时你是这么对外的' : 'What went out';
  if (d === 'I') return isZh ? '你当时这么写' : 'What you wrote';
  return isZh ? '当时原话' : 'From the chat';
}

function stripSkillMomentPrefix(text) {
  return String(text || '').trim().replace(/^(?:用户回复|你回复|用户说|你说|当时用户|User replied|You said|User said)\s*[：: ]*(?=[「『“"])/i, '');
}

  const renderCards = (list, showSrc = false) => `<div class="cards">${list.map((c, idx) => {
    const isLead = idx === 0;
    const dimLabel = formatSkillDim(c.dimension, locale);
    const dt = c.shareDate ?? c.date ?? '';
    const mm = stripSkillMomentPrefix(c.shareMoment ?? c.moment ?? '');
    let text = renderShareCardText(c);
    if (mm && c.eventTitle) {
      const evEsc = esc(String(c.eventTitle).trim());
      if (text.startsWith(evEsc + '<br><br>')) text = text.slice((evEsc + '<br><br>').length);
      else if (text.startsWith(evEsc + '\n\n')) text = text.slice((evEsc + '\n\n').length);
    }
    return `<article class="card${isLead ? ' lead' : ''}">${isLead ? '<span class="lead-q" aria-hidden="true">“</span>' : ''}${(dimLabel || dt) ? `<div class="kicker"><span>${dimLabel ? '● ' + esc(dimLabel) : ''}</span>${dt ? `<span class="cdate">${esc(dt)}</span>` : ''}</div>` : ''}<h2>${emph(c.title || '')}</h2>${text ? `<p${c.eventTitle && !mm ? ' class="dual-title-body"' : ''}>${text}</p>` : ''}${mm ? `<div class="moment-strip"><span class="mtag">${esc(skillMomentTag(c.dimension, isZh))}</span>${esc(mm)}</div>` : ''}${showSrc && c.source ? `<div class="pill">${esc(c.source)}</div>` : ''}</article>`;
  }).join('')}</div>`;

  const renderGlossary = (list) => {
    const seen = new Set();
    const items = [];
    for (const c of list) {
      for (const g of (c.glossary || [])) {
        if (!g?.term || !g?.definition || seen.has(g.term)) continue;
        seen.add(g.term);
        items.push(g);
      }
    }
    if (!items.length) return '';
    return `<div class="glossary"><div class="box-k">${esc(locale.glossaryTitle)}</div>${items.slice(0, 6).map(g => `<div class="gl-item"><b>${esc(g.term)}</b>${esc(g.definition)}</div>`).join('')}</div>`;
  };

  if (usageCards.length || usageAdvice || usageQuestion) {
    pages.push({
      id: 'usage',
      title: locale.pages.usage.title,
      sub: locale.pages.usage.sub,
      body: () => `<div class="content">${usageCards.length ? renderCards(usageCards) : ''}${usageAdvice ? `<div class="box"><div class="box-k">${esc(locale.adviceH)}</div><p>${emph(usageAdvice)}</p></div>` : ''}${renderGlossary(usageCards)}${usageQuestion ? `<div class="q">${esc(usageQuestion)}</div>` : ''}</div>`,
    });
  }

  if (aiCards.length || noteToAi || aiAdvice || aiQuestion) {
    pages.push({
      id: 'ai',
      title: locale.pages.ai.title,
      sub: locale.pages.ai.sub,
      body: () => `<div class="content">${aiCards.length ? renderCards(aiCards, Boolean(aiSource)) : ''}${aiSource ? `<div class="pill">${esc(aiSource)}</div>` : ''}${noteToAi ? `<div class="box ai-box"><div class="box-k">${esc(locale.noteToAiTitle)}</div><p>${esc(noteToAi)}</p></div>` : ''}${aiAdvice ? `<div class="box"><div class="box-k">${esc(locale.adviceA)}</div><p>${emph(aiAdvice)}</p></div>` : ''}${renderGlossary(aiCards)}${aiQuestion ? `<div class="q">${esc(aiQuestion)}</div>` : ''}</div>`,
    });
  }

  if (societyCards.length || societyAdvice || societyQuestion) {
    pages.push({
      id: 'society',
      title: locale.pages.society.title,
      sub: locale.pages.society.sub,
      body: () => `<div class="content">${societyCards.length ? renderCards(societyCards) : ''}${societyAdvice ? `<div class="box"><div class="box-k">${esc(locale.adviceS)}</div><p>${emph(societyAdvice)}</p></div>` : ''}${renderGlossary(societyCards)}${societyQuestion ? `<div class="q">${esc(societyQuestion)}</div>` : ''}</div>`,
    });
  }

  if (includeSelf && (selfCards.length || selfAdvice || selfQuestion)) {
    pages.push({
      id: 'self',
      title: locale.pages.self.title,
      sub: locale.pages.self.sub,
      body: () => `<div class="content">${selfCards.length ? renderCards(selfCards) : ''}${selfAdvice ? `<div class="box"><div class="box-k">${esc(locale.adviceI)}</div><p>${emph(selfAdvice)}</p></div>` : ''}${renderGlossary(selfCards)}${selfQuestion ? `<div class="q">${esc(selfQuestion)}</div>` : ''}<div class="health-note">${isZh ? '提示：如需公开分享请留意个人隐私内容。AI 的判断并不准确，涉及健康与心理请以专业医生诊断为准。' : 'Note: Mind personal privacy before sharing publicly. AI observations are not medical advice.'}</div></div>`,
    });
  }

  if (methods.length) {
    pages.push({
      id: 'newworld',
      title: locale.pages.newworld.title,
      sub: locale.pages.newworld.sub,
      body: () => `<div class="content"><div class="cards">${methods.map(m => `<article class="card"><div class="kicker">${esc(kindMap[m.kind] || m.kind || 'Method')}${m.source ? ' · ' + esc(m.source) : ''}</div><h2>${esc(m.title)}</h2>${m.near ? `<p class="near">${esc(m.near)}</p>` : ''}${m.try ? `<div class="m-howto"><b>${esc(locale.tryLabel)}</b><p>${esc(m.try)}</p></div>` : ''}${m.check ? `<div class="m-check"><b>${isZh ? '如何判断结果' : 'How to judge the result'}</b><p>${esc(m.check)}</p>${m.example ? `<p class="m-example">${esc(m.example)}</p>` : ''}</div>` : ''}</article>`).join('')}</div></div>`,
    });
  }

  const pageDomain = { usage: ['H', usageCards], ai: ['A', aiCards], society: ['S', societyCards], self: ['I', selfCards] };
  const renderDirBar = (pid) => {
    const entry = pageDomain[pid];
    if (!entry) return '';
    const [dCode, cards] = entry;
    const count = dCode === 'I' ? 6 : 5;
    const hits = new Set((cards || []).map(c => (String(c.dimension || '').toUpperCase().match(/^[HASI]\d/) || [''])[0]).filter(Boolean));
    return `<div class="dir-bar">${Array.from({ length: count }, (_, i) => {
      const code = dCode + (i + 1);
      const hit = hits.has(code);
      return `<span class="dir-dot${hit ? ' hit' : ''}">${hit ? '●' : '○'} ${esc(locale.dimensions[code] || code)}</span>`;
    }).join('')}</div>`;
  };

  const total = pages.length;
  const promoHtml = promoFooterHtml(lang, cover.footerYear);
  const sections = pages.map((p, i) => {
    const num = `${String(i + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    const vol = styleId === 'chinese' && isZh ? (civ.nums[i] || String(i + 1)) : String(i + 1).padStart(2, '0');
    const head = p.id === 'overview' ? '' : `<header class="inner-head"><div class="top"><span class="mark">${esc(civ.mark)}</span><span class="word">Melete</span>${rangeText ? `<span class="range">${esc(rangeText)}</span>` : ''}<span class="pno">${num}</span></div><div class="kicker">${esc(vol)}</div><h1>${esc(p.title)}</h1><p class="sub">${esc(p.sub)}</p>${renderDirBar(p.id)}</header>`;
    const sigText = /^Melete\b/.test(labels.signature) ? labels.signature : `Melete · ${labels.signature}`;
    const isLast = i === total - 1;
    const promoStrip = isLast ? `<p class="promo-foot">${promoHtml}</p>` : '';
    const foot = data.signature === false
      ? (promoStrip ? `<footer class="foot">${promoStrip}</footer>` : '')
      : `<footer class="foot"><p class="sn">${esc(sourceNote)}</p><div class="foot-row"><span>${esc(sigText)}</span><span class="pno">${num}</span></div>${promoStrip}</footer>`;
    return `<section class="mel-page" data-page="${esc(p.id)}" data-style="${esc(styleId)}">${head}${p.body()}${foot}</section>`;
  }).join('\n');

  const darkRules = theme === 'light' ? '' : (theme === 'dark'
    ? `:root{--paper:${civ.dark.paper};--card:${civ.dark.card};--ink:#f3ede2;--sub:#c9c1b4;--faint:#999082;--line:rgba(255,255,255,.14);--ac:${civ.dark.ac};--ac2:${civ.dark.ac2};--gold:#e0bf7c;}`
    : `@media (prefers-color-scheme: dark){:root{--paper:${civ.dark.paper};--card:${civ.dark.card};--ink:#f3ede2;--sub:#c9c1b4;--faint:#999082;--line:rgba(255,255,255,.14);--ac:${civ.dark.ac};--ac2:${civ.dark.ac2};--gold:#e0bf7c;}}`);

  return `<!doctype html>
<html lang="${esc(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(data.title || 'Melete')}</title>
<style>
:root{--paper:${civ.light.paper};--card:${civ.light.card};--ink:#1f1d1a;--sub:#5e584f;--faint:#8e8679;--line:rgba(70,50,20,.16);--ac:${civ.light.ac};--ac2:${civ.light.ac2};--gold:#b8913f;--serif:'Songti SC','Noto Serif CJK SC','Georgia',serif;--sans:-apple-system,BlinkMacSystemFont,'PingFang SC','Segoe UI',system-ui,sans-serif;}
${darkRules}
*{box-sizing:border-box;}
body{margin:0;background:#111;display:flex;flex-direction:column;align-items:center;gap:32px;padding:24px 0;font-family:var(--sans);color:var(--ink);}
.mel-page{width:1080px;max-width:100%;min-height:1350px;background:var(--paper);background-image:radial-gradient(68% 36% at 88% 8%,color-mix(in srgb,var(--ac2) 16%,transparent),transparent 68%),radial-gradient(60% 34% at 10% 92%,color-mix(in srgb,var(--ac) 10%,transparent),transparent 65%);border-radius:28px;overflow:hidden;display:flex;flex-direction:column;}
.hero,.inner-head{padding:68px 80px 44px;border-bottom:2px solid var(--line);}
.top{display:flex;align-items:center;flex-wrap:wrap;gap:16px;font-size:24px;color:var(--sub);}
.mark{width:52px;height:52px;border-radius:10px;background:var(--ac);color:var(--paper);display:inline-flex;align-items:center;justify-content:center;font-family:var(--serif);font-size:22px;}
.word{font-family:var(--serif);font-size:32px;font-weight:600;color:var(--ink);}
.range{margin-left:auto;font-variant-numeric:tabular-nums;}
.pno{font-family:var(--serif);color:var(--ac);font-variant-numeric:tabular-nums;}
.headline{margin:44px 0 0;font-family:var(--serif);font-size:70px;line-height:1.22;overflow-wrap:anywhere;}
.cover-date{margin:16px 0 0;font-size:28px;color:var(--ac);letter-spacing:.04em;font-variant-numeric:tabular-nums;}
.cover-epigraph{margin:20px 0 0;font-family:var(--serif);font-size:36px;line-height:1.4;color:var(--ink);overflow-wrap:anywhere;}
.summary{margin:20px 0 0;font-size:32px;line-height:1.55;color:var(--sub);overflow-wrap:anywhere;}
.inner-head h1{margin:28px 0 0;font-family:var(--serif);font-size:62px;line-height:1.2;overflow-wrap:anywhere;}
.inner-head .sub{margin:12px 0 0;font-size:28px;color:var(--sub);}
.dir-bar{margin-top:22px;display:flex;flex-wrap:wrap;gap:14px 24px;font-size:24px;}
.dir-dot{color:var(--faint);opacity:.55;}
.dir-dot.hit{color:var(--ac);opacity:1;font-weight:600;}
.content{flex:1 0 auto;padding:44px 80px 0;display:flex;flex-direction:column;gap:36px;}
.nums{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border-top:2px solid var(--line);}
.num{padding:30px 16px;border-bottom:2px solid var(--line);}
.num:nth-child(odd){border-right:2px solid var(--line);padding-right:28px;}
.num:nth-child(even){padding-left:32px;}
.num b{display:block;font-family:var(--serif);font-size:88px;line-height:1.05;color:var(--ac);font-variant-numeric:tabular-nums;}
.num span{display:block;margin-top:10px;font-size:26px;color:var(--sub);}
.panel,.box,.card{padding:32px 36px;border-radius:22px;background:var(--card);border:2px solid var(--line);}
.panel-head{display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:16px;font-size:24px;color:var(--sub);}
.cards{display:grid;grid-template-columns:1fr;gap:28px;}
.card{position:relative;overflow:hidden;}
.card.lead{padding:44px 44px 40px;border-top:6px solid var(--ac);}
.lead-q{position:absolute;right:24px;top:-22px;font-family:Georgia,serif;font-size:180px;line-height:1;color:var(--ac);opacity:.13;pointer-events:none;}
.kicker{position:relative;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;font-size:25px;color:var(--ac);margin-bottom:10px;letter-spacing:.06em;}
.cdate{font-size:23px;color:var(--faint);font-variant-numeric:tabular-nums;}
.card h2{position:relative;margin:0 0 14px;font-family:var(--serif);font-size:46px;line-height:1.28;overflow-wrap:anywhere;}
.card.lead h2{font-size:54px;line-height:1.24;}
.card p,.box p{position:relative;margin:0;font-size:34px;line-height:1.62;color:var(--sub);overflow-wrap:anywhere;}
.dual-title-body{white-space:pre-line;}
.moment-strip{position:relative;margin-top:16px;padding:16px 22px;border-radius:16px;border-left:5px solid var(--ac);background:rgba(127,127,127,.08);font-size:27px;line-height:1.5;color:var(--ink);overflow-wrap:anywhere;}
.mtag{display:inline-block;margin-right:10px;font-size:22px;font-weight:600;color:var(--ac);}
.glossary{padding:32px 38px;border-radius:22px;background:var(--card);border:2px dashed var(--line);display:flex;flex-direction:column;gap:14px;}
.gl-item{font-size:29px;line-height:1.55;color:var(--sub);overflow-wrap:anywhere;}
.gl-item b{color:var(--ac);margin-right:10px;}
.card .near{color:var(--ac2);margin-bottom:10px;}
.m-howto{margin-top:16px;padding:16px 18px;border-left:5px solid var(--ac);border-radius:0 14px 14px 0;background:color-mix(in srgb,var(--ac) 10%,transparent);}
.m-howto b,.m-check b{display:block;font-size:22px;color:var(--ac);letter-spacing:.06em;}
.m-howto p{margin:7px 0 0;font-size:31px;font-weight:600;line-height:1.5;color:var(--ink);}
.m-check{margin-top:16px;padding-left:16px;border-left:2px solid var(--line);}
.m-check p{margin:6px 0 0;font-size:26px;line-height:1.55;color:var(--sub);}
.m-check .m-example{margin-top:10px;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,var(--ac) 6%,transparent);color:var(--ink);}
mark{background:rgba(184,145,63,.26);color:var(--ink);padding:2px 6px;border-radius:6px;}
.pill{display:inline-block;margin-top:12px;padding:6px 14px;border-radius:999px;font-size:20px;color:var(--ac2);background:rgba(45,111,126,.12);}
.box-k{font-size:22px;font-weight:600;color:var(--ac);margin-bottom:10px;letter-spacing:.1em;}
.ai-box{border-color:rgba(45,111,126,.4);}
.ai-box .box-k{color:var(--ac2);}
.q{padding:36px 28px;text-align:center;font-family:var(--serif);font-size:40px;line-height:1.45;border-top:2px solid var(--line);border-bottom:2px solid var(--line);overflow-wrap:anywhere;}
.health-note{padding:18px 24px;border-radius:14px;border:2px dashed var(--line);font-size:22px;color:var(--sub);}
.foot{margin-top:auto;padding:48px 80px 56px;color:var(--faint);}
.sn{margin:0 0 18px;font-size:21px;line-height:1.45;}
.foot-row{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;font-size:24px;}
.promo-foot{margin:28px 0 0;padding-top:22px;border-top:1px dashed var(--line);font-size:22px;line-height:1.55;color:var(--sub);overflow-wrap:anywhere;}
.promo-foot a{color:var(--ac);text-decoration:underline;text-underline-offset:4px;}
.fr-share-content{gap:28px;}
.kp-share-content{display:flex;flex-direction:column;gap:22px;}
.kp-taste,.kp-card{padding:26px 28px;border-radius:22px;border:1.5px solid rgba(255,255,255,.14);background:rgba(24,22,28,.88);display:flex;flex-direction:column;gap:12px;}
.kp-taste{border-color:color-mix(in srgb,var(--ac) 48%,rgba(255,255,255,.16));background:linear-gradient(155deg,color-mix(in srgb,var(--ac) 16%,rgba(24,22,28,.94)),rgba(20,18,24,.94));}
.kp-rose{border-color:rgba(217,149,170,.42);background:linear-gradient(155deg,rgba(217,149,170,.16),rgba(22,20,26,.94) 60%);}
.kp-indigo{border-color:rgba(154,166,224,.42);background:linear-gradient(155deg,rgba(154,166,224,.16),rgba(22,20,26,.94) 60%);}
.kp-amber{border-color:rgba(226,178,118,.42);background:linear-gradient(155deg,rgba(226,178,118,.15),rgba(22,20,26,.94) 60%);}
.kp-jade{border-color:rgba(138,196,180,.42);background:linear-gradient(155deg,rgba(138,196,180,.15),rgba(22,20,26,.94) 60%);}
.kp-plum{border-color:rgba(184,154,212,.42);background:linear-gradient(155deg,rgba(184,154,212,.15),rgba(22,20,26,.94) 60%);}
.kp-sky{border-color:rgba(158,200,232,.42);background:linear-gradient(155deg,rgba(158,200,232,.15),rgba(22,20,26,.94) 60%);}
.kp-stamp{border-style:dashed;border-width:2px;}
.kp-kicker{font-size:20px;font-weight:700;letter-spacing:.08em;color:var(--ac);}
.kp-taste-h,.kp-h{margin:0;font-size:32px;font-weight:700;line-height:1.32;color:#f4efe9;}
.kp-p{margin:0;font-size:26px;line-height:1.62;color:rgba(244,239,233,.82);}
.kp-p-sm{margin:4px 0 0;font-size:22px;line-height:1.52;color:rgba(244,239,233,.66);}
.kp-quote{margin:4px 0;font-size:34px;line-height:1.45;color:#f4efe9;font-family:var(--serif,Georgia,serif);}
.kp-date{align-self:flex-start;padding:4px 12px;border-radius:8px;font-size:19px;background:rgba(255,255,255,.10);color:rgba(244,239,233,.82);}
.kp-taste-grid,.kp-mm-list,.kp-spec-grid,.kp-cols2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;}
.kp-mm-list>:last-child:nth-child(odd),.kp-spec-grid>:last-child:nth-child(odd){grid-column:1/-1;}
.kp-taste-grid{grid-template-columns:repeat(3,minmax(0,1fr));}
.kp-taste-cell,.kp-col,.kp-mm-item,.kp-spec-item{padding:16px 18px;border-radius:14px;background:rgba(0,0,0,.32);border:1px solid rgba(255,255,255,.10);}
.kp-taste-cell b,.kp-mm-item b,.kp-spec-item b,.kp-col-h{display:block;font-size:20px;font-weight:700;color:var(--ac);margin-bottom:6px;}
.kp-taste-cell p,.kp-mm-item span,.kp-spec-item span{margin:0;font-size:22px;line-height:1.48;color:#f4efe9;}
.kp-mm-svg,.kp-custom-svg svg{display:block;width:100%;height:auto;}
.kp-mm-line{fill:none;stroke:var(--ac);stroke-width:2.4;}
.kp-mm-node rect{fill:#181722;stroke:var(--ac);stroke-width:1.6;}
.kp-mm-node text,.kp-mm-hub text{fill:#f4efe9;font-size:13px;}
.kp-mm-bg{fill:#181722;stroke:none;}
.kp-mm-hub circle:last-of-type{fill:rgba(154,166,224,.24);stroke:var(--ac);stroke-width:2;}
.kp-meter-t{display:flex;justify-content:space-between;font-size:19px;color:rgba(244,239,233,.82);margin-bottom:6px;}
.kp-meter-bar{height:10px;border-radius:99px;background:rgba(255,255,255,.12);overflow:hidden;margin-bottom:10px;}
.kp-meter-bar i{display:block;height:100%;background:var(--ac);}
.kp-frames{display:grid;grid-template-columns:1fr auto 1fr;gap:14px;align-items:center;}
.kp-mini-cap{font-size:19px;color:rgba(244,239,233,.72);text-align:center;margin-bottom:8px;}
.kp-mini-page{position:relative;height:132px;border-radius:14px;background:#16141b;border:1px solid rgba(255,255,255,.14);padding:16px;display:flex;flex-direction:column;justify-content:center;gap:10px;}
.kp-mini-l{height:8px;border-radius:4px;background:rgba(255,255,255,.22);}
.kp-mini-l.w50{width:46%;}.kp-mini-l.w65{width:64%;}.kp-mini-l.w75{width:76%;}
.kp-mini-qr{position:absolute;top:12px;right:12px;width:34px;height:34px;border-radius:6px;border:2px solid #e6a9bc;background:repeating-conic-gradient(rgba(230,169,188,.8) 0 25%,transparent 0 50%) 50%/10px 10px;}
.kp-mini-link{font-size:17px;color:#9ad4c4;}
.kp-arrow,.kp-flip-arrow{font-size:26px;color:rgba(244,239,233,.5);text-align:center;}
.kp-flip-pair{display:flex;flex-direction:column;gap:10px;}
.kp-flip-a,.kp-flip-b{padding:16px 18px;border-radius:14px;background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.12);font-size:24px;line-height:1.5;color:#f4efe9;}
.kp-flip-b{border-color:color-mix(in srgb,var(--ac) 52%,transparent);background:color-mix(in srgb,var(--ac) 14%,rgba(22,20,26,.9));}
.kp-flip-a small,.kp-flip-b small{display:block;font-size:18px;color:var(--ac);margin-bottom:4px;}
.kp-spec-ends{display:flex;justify-content:space-between;font-size:19px;color:rgba(244,239,233,.66);}
.kp-spec-bar{position:relative;height:8px;border-radius:99px;margin:18px 12px 34px;background:linear-gradient(90deg,#e6a9bc,#9ad4c4);}
.kp-spec-dot{position:absolute;top:50%;transform:translate(-50%,-50%);width:20px;height:20px;border-radius:99px;background:#fff;border:3px solid #16141a;}
.kp-spec-dot em{position:absolute;top:24px;left:50%;transform:translateX(-50%);white-space:nowrap;font-style:normal;font-size:17px;color:#f4efe9;}
.kp-dm-grid{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:8px;}
.kp-dm{display:block;aspect-ratio:1;border-radius:6px;background:rgba(255,255,255,.1);}
.kp-dm.is-mid{background:rgba(158,200,232,.32);}.kp-dm.is-hot{background:#9ec8e8;}
.kp-split-bar{display:flex;height:44px;border-radius:12px;overflow:hidden;}
.kp-split-bar span{display:flex;align-items:center;justify-content:center;font-size:21px;font-weight:700;color:#fff;}
.kp-split-l{background:rgba(230,169,188,.42);}.kp-split-r{background:rgba(168,183,242,.32);}
.kp-chips{display:flex;flex-wrap:wrap;gap:8px;}
.kp-chips span{padding:6px 14px;border-radius:99px;font-size:19px;border:1px solid rgba(255,255,255,.16);color:#f4efe9;}
.kp-pills{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:10px;}
.kp-pills li{padding:14px 18px;border-radius:12px;background:rgba(0,0,0,.3);font-size:23px;line-height:1.48;color:#f4efe9;}
.kp-tl{margin:0;padding:0 0 0 20px;border-left:2px solid var(--ac);list-style:none;display:flex;flex-direction:column;gap:12px;font-size:22px;line-height:1.5;color:rgba(244,239,233,.84);}
.kp-tl b,.kp-tl strong{color:#f4efe9;margin-right:8px;}
.fr-h{margin:10px 0 0;font-family:var(--serif);font-size:44px;line-height:1.3;color:var(--ink);overflow-wrap:anywhere;}
.fr-p{margin:0;font-size:34px;line-height:1.68;color:var(--ink);white-space:pre-line;overflow-wrap:anywhere;}
.fr-quote{margin:0;padding:24px 32px;border-left:6px solid var(--ac);border-radius:0 18px 18px 0;background:var(--card);border-top:1px solid var(--line);border-right:1px solid var(--line);border-bottom:1px solid var(--line);}
.fr-quote p{margin:0;font-family:var(--serif);font-size:36px;line-height:1.55;color:var(--ink);overflow-wrap:anywhere;}
.fr-quote cite{display:block;margin-top:12px;font-style:normal;font-size:24px;color:var(--sub);}
.fr-callout{padding:28px 34px;border-radius:20px;background:var(--card);border:2px solid color-mix(in srgb,var(--ac) 34%,var(--line));}
.fr-callout-k,.fr-list-k,.fr-pair-k,.fr-profile-k{font-size:24px;font-weight:600;color:var(--ac);letter-spacing:.06em;margin-bottom:12px;}
.fr-callout p{margin:0;font-size:32px;line-height:1.62;color:var(--sub);white-space:pre-line;overflow-wrap:anywhere;}
.fr-list{padding:28px 34px;border-radius:20px;background:var(--card);border:2px solid var(--line);}
.fr-list ul{margin:0;padding-left:34px;display:flex;flex-direction:column;gap:14px;}
.fr-list li{font-size:32px;line-height:1.58;color:var(--ink);overflow-wrap:anywhere;}
.fr-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;}
.fr-pair-col{padding:26px 30px;border-radius:20px;background:var(--card);border:2px solid var(--line);}
.fr-pair-col p{margin:0;font-size:30px;line-height:1.58;color:var(--ink);overflow-wrap:anywhere;}
.fr-tl{padding:28px 34px;border-radius:20px;background:var(--card);border:2px solid var(--line);}
.fr-tl ol{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:16px;}
.fr-tl li{display:flex;gap:18px;align-items:baseline;font-size:31px;line-height:1.56;color:var(--ink);overflow-wrap:anywhere;}
.fr-tl-w{flex:0 0 auto;font-weight:600;color:var(--ac);font-variant-numeric:tabular-nums;}
.fr-div{border:0;border-top:2px dashed var(--line);margin:8px 0;}
.fr-profile{padding:30px 36px;border-radius:22px;background:color-mix(in srgb,var(--ac) 7%,var(--card));border:2px solid color-mix(in srgb,var(--ac) 30%,var(--line));}
.fr-profile-grid{display:flex;flex-direction:column;gap:14px;}
.fr-profile-item{font-size:30px;line-height:1.55;color:var(--ink);overflow-wrap:anywhere;}
.fr-profile-item b{color:var(--ac);margin-right:12px;}
.fr-share-attr{margin:8px 0 0;font-size:23px;color:var(--faint);}
.kp-portrait{position:relative;padding:38px 42px;border-radius:24px;background:color-mix(in srgb,var(--card) 96%,var(--paper));color:var(--ink);border:2px solid color-mix(in srgb,var(--ac) 34%,var(--line));box-shadow:0 12px 32px rgba(0,0,0,.08);}
.kp-portrait-top{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:20px;}
.kp-portrait-kicker{font-size:21px;font-weight:700;letter-spacing:.09em;color:var(--ac);display:flex;align-items:center;flex-wrap:wrap;gap:12px;}
.kp-portrait-tag{padding:3px 14px;border-radius:999px;border:1.5px solid color-mix(in srgb,var(--ac) 40%,transparent);background:color-mix(in srgb,var(--ac) 10%,transparent);font-size:19px;}
.kp-portrait-inspired{font-size:19px;color:var(--faint);}
.kp-portrait-body{display:grid;grid-template-columns:1fr;gap:26px;align-items:start;}
.kp-portrait-body.has-svg{grid-template-columns:220px minmax(0,1fr);}
.kp-portrait-svg{margin:0;padding:16px;border-radius:16px;border:2px dashed var(--line);background:color-mix(in srgb,var(--paper) 65%,var(--card));color:var(--ink);display:flex;align-items:center;justify-content:center;}
.kp-portrait-svg svg{display:block;width:100%;height:auto;max-height:200px;}
.kp-portrait-h{margin:0 0 14px;font-family:var(--serif);font-size:38px;line-height:1.3;color:var(--ink);}
.kp-portrait-text{font-family:var(--serif);font-size:29px;line-height:1.72;color:var(--ink);}
.kp-portrait-text p{margin:0 0 14px;}.kp-portrait-text p:last-child{margin-bottom:0;}
.kp-portrait-ev{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px;}
.kp-portrait-ev span{font-size:21px;color:var(--sub);background:color-mix(in srgb,var(--ac) 8%,transparent);border-left:3px solid var(--ac);padding:4px 14px;border-radius:0 8px 8px 0;}
.kp-portrait-sign{margin-top:18px;text-align:right;font-family:var(--serif);font-size:26px;font-weight:600;color:var(--ac);}
.kp-portrait-msg{margin-top:24px;padding:22px 26px;border-radius:16px;border:2px dashed color-mix(in srgb,var(--ac) 40%,var(--line));background:color-mix(in srgb,var(--ac) 6%,var(--paper));}
.kp-portrait-msg-k{display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px;font-size:19px;color:var(--faint);}
.kp-portrait-msg-k b{color:var(--ac);}
.kp-portrait-msg p{margin:0;font-family:var(--serif);font-size:26px;line-height:1.62;color:var(--ink);white-space:pre-line;}
.kp-colophon{margin-top:24px;padding-top:20px;border-top:2px dashed var(--line);font-size:20px;color:var(--sub);}
.kp-colo-head{display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px;font-weight:700;color:var(--ink);}
.kp-colo-head small{font-weight:400;color:var(--faint);}
.kp-colo-grid{margin:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 22px;}
.kp-colo-grid dt{font-size:17px;color:var(--faint);}
.kp-colo-grid dd{margin:2px 0 0;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:19px;color:var(--ink);overflow-wrap:anywhere;}
.kp-colo-part{margin-top:14px;padding-top:12px;border-top:1px solid var(--line);display:flex;flex-wrap:wrap;align-items:center;gap:8px;}
.kp-colo-tags{display:flex;flex-wrap:wrap;gap:8px;}
.kp-colo-tags em{font-style:normal;font-size:18px;padding:2px 12px;border-radius:999px;border:1.5px solid var(--line);color:var(--ink);}
.kp-memo{position:relative;padding:34px 40px 30px 44px;border-radius:10px 24px 24px 10px;background:var(--card);color:var(--ink);border:2px solid var(--line);border-left:7px solid var(--ac);}
.kp-memo-clip{position:absolute;top:-16px;right:34px;width:28px;height:52px;color:var(--ac);opacity:.72;}
.kp-memo-kicker{font-size:20px;font-weight:700;letter-spacing:.09em;color:var(--ac);margin-bottom:10px;}
.kp-memo-h{margin:0 0 12px;font-family:var(--serif);font-size:34px;color:var(--ink);}
.kp-memo-text{font-family:var(--serif);font-size:30px;line-height:1.72;color:var(--ink);}
.kp-memo-text p{margin:0 0 10px;}.kp-memo-text p:last-child{margin-bottom:0;}
.kp-memo-moment{margin-top:18px;padding:16px 20px;border-radius:12px;background:color-mix(in srgb,var(--ac) 7%,transparent);border-top:2px dashed var(--line);}
.kp-memo-mk{display:block;font-size:19px;color:var(--ac);font-weight:600;margin-bottom:6px;}
.kp-memo-moment blockquote{margin:0;font-family:var(--serif);font-size:26px;line-height:1.55;color:var(--ink);}
.kp-memo-moment small{display:block;margin-top:6px;font-size:18px;color:var(--faint);}
.kp-memo-sign{margin-top:18px;text-align:right;font-family:var(--serif);font-size:25px;color:var(--sub);}
@media (max-width:720px){.fr-pair{grid-template-columns:1fr;}}
</style>
</head>
<body>
${sections}
</body>
</html>`;
}

async function screenshotPages(browser, htmlFile, outDir, makePngName, width = 1080) {
  if (typeof WebSocket === 'undefined') throw new Error('需要 Node 22 以上（内置 WebSocket）');
  const profile = mkdtempSync(join(tmpdir(), 'melete-share-'));
  const proc = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync',
    '--hide-scrollbars', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  try {
    const wsUrl = await new Promise((ok, fail) => {
      let buf = '';
      const t = setTimeout(() => fail(new Error('浏览器没有启动')), 15000);
      proc.stderr.on('data', (d) => {
        buf += d;
        const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
        if (m) { clearTimeout(t); ok(m[1]); }
      });
      const stop = () => { clearTimeout(t); fail(new Error('浏览器提前退出')); };
      proc.once('exit', stop);
      proc.once('error', stop);
    });
    const ws = new WebSocket(wsUrl);
    await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('连不上浏览器')), 5000);
      ws.onopen = () => { clearTimeout(timer); ok(); };
      ws.onerror = () => { clearTimeout(timer); fail(new Error('连不上浏览器')); };
    });
    let id = 0;
    const pending = new Map();
    const waiters = [];
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { ok, fail } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? fail(new Error(msg.error.message)) : ok(msg.result);
      } else if (msg.method) {
        for (const w of waiters) if (w.method === msg.method) w.ok(msg.params);
      }
    };
    const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
      const mid = ++id;
      const timer = setTimeout(() => { pending.delete(mid); fail(new Error('浏览器渲染超时')); }, 15000);
      pending.set(mid, { ok: v => { clearTimeout(timer); ok(v); }, fail: e => { clearTimeout(timer); fail(e); } });
      ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
    const once = (method) => new Promise((ok) => {
      const timer = setTimeout(() => ok(false), 10000);
      waiters.push({ method, ok: () => { clearTimeout(timer); ok(true); } });
    });

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', { width: width + 40, height: 1600, deviceScaleFactor: 2, mobile: false }, sessionId);
    const loaded = once('Page.loadEventFired');
    await send('Page.navigate', { url: pathToFileURL(htmlFile).href }, sessionId);
    if (!await loaded) throw new Error('分享页面载入超时');
    const { result } = await send('Runtime.evaluate', {
      expression: 'document.fonts.ready.then(() => [...document.querySelectorAll(".mel-page")].map(el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), width: Math.round(r.width), height: Math.round(r.height) }; }))',
      awaitPromise: true, returnByValue: true,
    }, sessionId);
    const boxes = Array.isArray(result.value) ? result.value : [];
    const totalH = boxes.length ? Math.max(1600, Math.ceil(boxes[boxes.length - 1].y + boxes[boxes.length - 1].height + 40)) : 1600;
    await send('Emulation.setDeviceMetricsOverride', { width: width + 40, height: totalH, deviceScaleFactor: 2, mobile: false }, sessionId);
    const files = [];
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const shot = await send('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true,
        clip: { x: b.x, y: b.y, width: b.width, height: b.height, scale: 1 },
      }, sessionId);
      const outPath = join(outDir, makePngName(i + 1));
      writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
      files.push(outPath);
    }
    try { await send('Browser.close'); } catch {}
    ws.close();
    return files;
  } finally {
    try { proc.kill(); } catch {}
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  }
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const taken = new Set(['--out', '--name', '--browser', '--tool', '--period', '--style', '--theme', '--redactions'].map(opt).filter(Boolean));
  const input = args.find((a) => !a.startsWith('--') && !taken.has(a));
  if (!input) {
    console.error('用法：node render-share.mjs review.json --out <目录> [--png] [--html] [--style greek|chinese|...] [--theme light|dark|auto] [--tool <名>] [--period <周期>] [--hide-projects] [--redactions <json>] [--no-self]');
    process.exit(2);
  }
  const wantPng = args.includes('--png');
  const wantHtml = args.includes('--html') || !wantPng;
  const chosenTheme = opt('--theme') || 'auto';
  const outDir = resolve(opt('--out') || '.');
  const explicitName = opt('--name');
  const data = JSON.parse(readShareFile(input));
  assertValidReview(data);
  const deck = isDeckData(data);
  const includeSelf = args.includes('--no-self') || args.includes('--public-only')
    ? false
    : (args.includes('--include-self') || deck);
  const includeFree = !args.includes('--no-free');
  const includeCover = !args.includes('--no-cover');
  const showVerifiedSources = args.includes('--hide-sources') ? false : true;
  const redactionPath = opt('--redactions');
  if (redactionPath) {
    const redactions = JSON.parse(readShareFile(redactionPath));
    if (!redactions || typeof redactions !== 'object' || Array.isArray(redactions) || Object.values(redactions).some(v => typeof v !== 'string')) {
      throw new Error('匿名化清单需要使用名称到替换文本的 JSON 对象');
    }
    const keys = Object.keys(redactions).filter(k => k.trim()).sort((a, b) => b.length - a.length);
    if (keys.length) {
      const re = new RegExp(keys.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gu');
      const applyRedactions = value => {
        if (Array.isArray(value)) return value.map(applyRedactions);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, applyRedactions(v)]));
        return typeof value === 'string' ? value.replace(re, m => redactions[m]) : value;
      };
      for (const key of Object.keys(data)) {
        if (!['lang', 'kind', 'style', 'matchedDims'].includes(key)) data[key] = applyRedactions(data[key]);
      }
    }
  }
  if (args.includes('--hide-projects')) {
    const names = [data.meta?.project, ...(data.meta?.projects || []), ...(data.meta?.shareStats?.projects || []), ...(data.projectNames || [])]
    const alternatives = [...new Set(names.filter(name => typeof name === 'string' && name.trim().length >= 2))]
      .sort((a, b) => b.length - a.length)
      .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    if (alternatives.length) {
      const projects = new RegExp(alternatives.join('|'), 'gu')
      function hide(value) {
        if (Array.isArray(value)) return value.map(hide)
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, hide(entry)]))
        return typeof value === 'string' ? value.replace(projects, /^(zh|ja)/i.test(data.lang || data.meta?.lang || 'zh') ? '某项目' : 'a project') : value
      }
      for (const key of Object.keys(data)) {
        if (!['lang', 'kind', 'style', 'meta', 'projectNames', 'matchedDims'].includes(key)) data[key] = hide(data[key])
      }
    }
  }
  data.lang ||= data.meta?.lang || 'zh';
  data.kind ||= 'year';
  if (data.signature === undefined) data.signature = true;

  const cleanTok = s => String(s || '').replace(/[^\p{L}\p{N}_.-]+/gu, '').replace(/\.+/g, '.').replace(/^[._-]+|[._-]+$/g, '').slice(0, 32);
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
  const locale = shareLocale(data.lang);
  const rangeStr = typeof data.range === 'string' && data.range ? data.range : (data.meta?.rangeLabel || '');
  const period = cleanTok(opt('--period') || (data.kind === 'year' ? ((rangeStr.match(/\d{4}/) || [String(now.getFullYear())])[0] + locale.yearSuffix) : (data.periodLabel || locale.allPeriod)));
  const tool = cleanTok(opt('--tool') || 'Skill');
  const base = explicitName || (deck ? [locale.filePrefix, period, tool, stamp].filter(Boolean).join('-') : 'melete-share');

  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,120}$/u.test(base)) throw new Error('无效导出文件名前缀');

  const finalStyle = pickCivilizationStyle(data.lang, opt('--style') || data.style);
  if (deck) console.log(`✓ 文明风格：${CIV_STYLES[finalStyle]?.name || finalStyle} (${finalStyle})`);
  const html = deck
    ? renderDeckHtml(data, { includeSelf, includeFree, includeCover, showVerifiedSources, style: finalStyle, theme: chosenTheme })
    : fill(readFileSync(join(here, '..', 'assets', 'share.html'), 'utf8'), data);

  const a = checkShare(deck ? '' : shareText(data, { includeSelf }), { data, includeSelf });
  const b = checkShare(html, { isHtml: true, includeSelf });
  const errors = [...new Set([...a.errors, ...b.errors])];
  const warns = [...new Set([...a.warns, ...b.warns])];
  for (const w of warns) console.log('WARN   ' + w);
  if (errors.length) {
    for (const e of errors) console.log('ERROR  ' + e);
    console.log('✗ 没有导出：请先改好 share.json 再运行。');
    process.exit(1);
  }

  mkdirSync(outDir, { recursive: true });
  const htmlOut = join(outDir, base + '.html');
  const tmpDir = mkdtempSync(join(outDir, '.melete-share-'));
  const tmpHtml = join(tmpDir, 'share.html');
  try {
    writeFileSync(tmpHtml, html, { mode: 0o600 });
    if (wantPng) {
      const browser = findBrowser(opt('--browser'));
      try {
        if (!browser) throw new Error('本机没找到 Chrome / Edge / Chromium');
        if (deck) {
          const files = await screenshotPages(browser, tmpHtml, outDir, i => `${base}-${String(i).padStart(2, '0')}.png`);
          for (const f of files) console.log(`✓ 长图：${f}`);
        } else {
          const pngOut = join(outDir, base + '.png');
          const tmpPng = join(tmpDir, 'share.png');
          await screenshot(browser, tmpHtml, tmpPng);
          renameSync(tmpPng, pngOut);
          console.log(`✓ 长图：${pngOut}`);
        }
      } catch (e) {
        renameSync(tmpHtml, htmlOut);
        console.log(`NOBROWSER ${e.message}。已写出 HTML：${htmlOut}`);
        process.exitCode = 3;
        return;
      }
    }
    if (wantHtml) {
      renameSync(tmpHtml, htmlOut);
      console.log(`✓ HTML：${htmlOut}`);
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

const isMain = () => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) main().catch(error => {
  console.error('ERROR  ' + (error instanceof SyntaxError ? '无法解析分享数据' : error.message));
  process.exitCode = 1;
});
