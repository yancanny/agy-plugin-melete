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
            const vals = monthlyPulse.map(v => Math.max(0, Number(v) || 0));
            const mx = Math.max(1, ...vals);
            const pts = vals.map((v, i) => [12 + (i * 256) / 11, 62 - (v / mx) * 48]);
            let peakIdx = 0; for (let i = 1; i < vals.length; i++) if (vals[i] > vals[peakIdx]) peakIdx = i;
            const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
            const pk = pts[peakIdx];
            const axis = isZh ? ['1月', '4月', '7月', '10月', '12月'] : ['Jan', 'Apr', 'Jul', 'Oct', 'Dec'];
            return `<div class="panel"><div class="panel-head"><span>${esc(locale.pulseTitle)}</span>${anchorTime ? `<b>${esc(anchorTime)}</b>` : ''}</div><svg viewBox="0 0 280 72" class="ridge"><path d="${line} L268.0,66 L12.0,66 Z" fill="var(--ac-soft)"/><path d="${line}" fill="none" stroke="var(--ac)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${pk[0].toFixed(1)}" cy="${pk[1].toFixed(1)}" r="4" fill="var(--ac)"/></svg><div class="axis">${axis.map(a => `<span>${a}</span>`).join('')}</div></div>`;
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
        : '',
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

function clipSkillMoment(raw, isZh, limit) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const maxLen = limit || (isZh ? 42 : 112);
  const chars = [...s];
  if (chars.length <= maxLen) return s;
  if (isZh) return chars.slice(0, maxLen - 1).join('').trim() + '…';
  const cut = s.slice(0, maxLen);
  const sp = cut.lastIndexOf(' ');
  return (sp > maxLen * 0.55 ? cut.slice(0, sp) : cut).replace(/[,;:—–-]+$/, '').trim() + '…';
}

function buildSkillDefPatSvg(famRaw, density, seed, styleId) {
  const fam = ['threshold', 'orbit', 'contour', 'lattice', 'ripple', 'mosaic', 'seal', 'bridge'].includes(famRaw) ? famRaw : 'contour';
  const dScale = density === 'airy' ? 0.72 : density === 'rich' ? 1.32 : 1;
  let s = (Number(seed) > 0 ? Math.floor(Number(seed)) : 4217) + fam.length * 997 + String(styleId || 'greek').charCodeAt(0) * 131;
  const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const W = 440, H = 260; let els = '';
  if (fam === 'threshold') {
    const n = Math.max(3, Math.round(5 * dScale));
    for (let i = 0; i < n; i++) { const x = 225 + rnd() * 35 + i * (165 / n), gY = 42 + rnd() * 140, gH = 34 + rnd() * 38; els += `<path d="M${x.toFixed(1)} 0 L${x.toFixed(1)} ${gY.toFixed(1)} L${(x + 17).toFixed(1)} ${gY.toFixed(1)} M${x.toFixed(1)} ${(gY + gH).toFixed(1)} L${(x + 17).toFixed(1)} ${(gY + gH).toFixed(1)} L${(x + 17).toFixed(1)} ${H}" fill="none" stroke="currentColor" stroke-width="1.05" opacity="${(0.36 + rnd() * 0.52).toFixed(2)}"/>`; }
  } else if (fam === 'ripple') {
    const cx1 = 365 + (rnd() - 0.5) * 42, cy1 = 62 + (rnd() - 0.5) * 36, n = Math.max(5, Math.round(8 * dScale));
    for (let i = 1; i <= n; i++) els += `<circle cx="${cx1.toFixed(1)}" cy="${cy1.toFixed(1)}" r="${(i * 22).toFixed(1)}" fill="none" stroke="currentColor" stroke-width="1.05" opacity="${(0.66 - i * 0.045).toFixed(2)}"/>`;
  } else if (fam === 'orbit') {
    const cx = 372 + (rnd() - 0.5) * 34, cy = 88 + (rnd() - 0.5) * 44, n = Math.max(4, Math.round(6 * dScale));
    for (let i = 1; i <= n; i++) els += `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${(28 + i * 24).toFixed(1)}" ry="${(16 + i * 15).toFixed(1)}" fill="none" stroke="currentColor" stroke-width="1" opacity="${(0.32 + (1 - i / (n + 2)) * 0.55).toFixed(2)}"/>`;
  } else if (fam === 'lattice') {
    for (let x = 216; x <= W; x += 28) els += `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="currentColor" stroke-width=".9" opacity="${(0.22 + rnd() * 0.34).toFixed(2)}"/>`;
    for (let y = 16; y <= H; y += 28) els += `<line x1="216" y1="${y}" x2="${W}" y2="${y}" stroke="currentColor" stroke-width=".9" opacity="${(0.20 + rnd() * 0.32).toFixed(2)}"/>`;
  } else if (fam === 'mosaic') {
    const n = Math.max(10, Math.round(18 * dScale));
    for (let i = 0; i < n; i++) { const px = 215 + rnd() * 215, py = 14 + rnd() * 228, sz = 8 + rnd() * 22; els += `<rect x="${px.toFixed(1)}" y="${py.toFixed(1)}" width="${sz.toFixed(1)}" height="${sz.toFixed(1)}" rx="2" fill="${i % 4 === 0 ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width=".95" opacity="${(0.22 + rnd() * 0.34).toFixed(2)}"/>`; }
  } else if (fam === 'seal') {
    els += `<rect x="292" y="48" width="112" height="112" rx="6" fill="none" stroke="currentColor" stroke-width="1.35" opacity=".52"/><rect x="304" y="60" width="88" height="88" rx="3" fill="none" stroke="currentColor" stroke-width="1" stroke-dasharray="6 4" opacity=".46"/>`;
  } else if (fam === 'bridge') {
    for (let i = 0; i < 6; i++) { const yB = 175 + i * 16, x1 = W - (140 + i * 38) + 25; els += `<path d="M${x1.toFixed(1)} ${yB} Q${((x1 + W + 20) / 2 - 18).toFixed(1)} ${(38 + i * 18).toFixed(1)} ${W + 20} ${yB}" fill="none" stroke="currentColor" stroke-width="1.05" opacity="${(0.32 + (1 - i / 8) * 0.52).toFixed(2)}"/>`; }
  } else {
    for (let i = 0; i < 8; i++) { const b = 24 + i * 28; els += `<path d="M160 ${b} C255 ${b - 18} 345 ${b + 18} ${W + 24} ${b}" fill="none" stroke="currentColor" stroke-width="1" opacity="${(0.28 + (1 - Math.abs(i - 4) / 8) * 0.5).toFixed(2)}"/>`; }
  }
  return `<svg class="def-pat" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${els}</svg>`;
}

function renderSkillDefCard(profile, domId, styleId, isZh) {
  if (!profile || !profile.archetype) return '';
  const AXIS_POS = { left: '10%', 'mid-left': '30%', center: '50%', 'mid-right': '70%', right: '90%' };
  const defFam = domId === 'H' ? 'threshold' : domId === 'A' ? 'ripple' : 'bridge';
  const isLong = [...String(profile.archetype)].length > 8;
  const pat = buildSkillDefPatSvg(profile.pattern?.family || defFam, profile.pattern?.density || 'balanced', profile.pattern?.seed || 4217, styleId);
  const traits = Array.isArray(profile.traits) ? profile.traits.filter(Boolean).slice(0, 3) : [];
  const axes = Array.isArray(profile.axes) ? profile.axes.filter(a => a && a.left && a.right && AXIS_POS[a.place]).slice(0, 3) : [];
  const kicker = domId === 'H' ? (isZh ? 'H · 本期定调' : 'H · Profile') : domId === 'A' ? (isZh ? 'A · 本期画像' : 'A · Profile') : (isZh ? 'S · 本期定调' : 'S · Profile');
  return `<div class="def-card" data-domain="${esc(domId)}">${pat}<div class="def-inner"><div class="def-kicker"><span class="def-dot"></span><span>${esc(kicker)}</span></div><div class="def-head"><h3 class="def-title${isLong ? ' is-long' : ''}">${esc(profile.archetype)}</h3>${profile.code ? `<span class="def-code">${esc(profile.code)}</span>` : ''}</div>${profile.tagline ? `<p class="def-tagline">${esc(profile.tagline)}</p>` : ''}${traits.length ? `<div class="def-traits">${traits.map(tr => `<span class="def-trait">${esc(tr)}</span>`).join('')}</div>` : ''}${axes.length ? `<div class="def-axes">${axes.map(ax => `<div class="def-axis"><div class="def-track"><i style="left:${AXIS_POS[ax.place]}"></i></div><div class="def-lbl"><span>${esc(ax.left)}</span><span>${esc(ax.right)}</span></div></div>`).join('')}</div>` : ''}</div></div>`;
}

  const renderCards = (list, showSrc = false) => `<div class="cards">${list.map((c, idx) => {
    const isLead = idx === 0;
    const dimLabel = formatSkillDim(c.dimension, locale);
    const dt = c.shareDate ?? c.date ?? '';
    const mm = clipSkillMoment(stripSkillMomentPrefix(c.shareMoment ?? c.moment ?? ''), isZh, isZh ? 42 : 112);
    let text = renderShareCardText(c);
    if (mm && c.eventTitle) {
      const evEsc = esc(String(c.eventTitle).trim());
      if (text.startsWith(evEsc + '<br><br>')) text = text.slice((evEsc + '<br><br>').length);
      else if (text.startsWith(evEsc + '\n\n')) text = text.slice((evEsc + '\n\n').length);
    }
    const gcHtml = (c.gain || c.cost) ? `<div class="gc-row">${c.gain ? `<span class="gc-item ok"><i>＋</i><span>${esc(c.gain)}</span></span>` : ''}${c.cost ? `<span class="gc-item no"><i>－</i><span>${esc(c.cost)}</span></span>` : ''}</div>` : '';
    const footHtml = (gcHtml || mm) ? `<div class="story-foot">${gcHtml}${mm ? `<div class="moment-line"><span>${esc(mm)}</span></div>` : ''}</div>` : '';
    return `<article class="card${isLead ? ' lead' : ''}">${(dimLabel || dt) ? `<div class="kicker"><span>${dimLabel ? '● ' + esc(dimLabel) : ''}</span>${dt ? `<span class="cdate">${esc(dt)}</span>` : ''}</div>` : ''}<h2>${emph(c.title || '')}</h2>${text ? `<p${c.eventTitle && !mm ? ' class="dual-title-body"' : ''}>${text}</p>` : ''}${footHtml}${showSrc && c.source ? `<div class="pill">${esc(c.source)}</div>` : ''}</article>`;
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

  const domainProfiles = data.domainProfiles && typeof data.domainProfiles === 'object' ? data.domainProfiles : {};
  if (usageCards.length || usageAdvice || usageQuestion) {
    pages.push({
      id: 'usage',
      title: locale.pages.usage.title,
      sub: locale.pages.usage.sub,
      body: () => `<div class="content">${renderSkillDefCard(domainProfiles.H, 'H', styleId, isZh)}${usageCards.length ? renderCards(usageCards) : ''}${usageAdvice ? `<div class="box"><div class="box-k">${esc(locale.adviceH)}</div><p>${emph(usageAdvice)}</p></div>` : ''}${renderGlossary(usageCards)}${usageQuestion ? `<div class="q">${esc(usageQuestion)}</div>` : ''}</div>`,
    });
  }

  if (aiCards.length || noteToAi || aiAdvice || aiQuestion) {
    pages.push({
      id: 'ai',
      title: locale.pages.ai.title,
      sub: locale.pages.ai.sub,
      body: () => `<div class="content">${renderSkillDefCard(domainProfiles.A, 'A', styleId, isZh)}${aiCards.length ? renderCards(aiCards, Boolean(aiSource)) : ''}${aiSource ? `<div class="pill">${esc(aiSource)}</div>` : ''}${noteToAi ? `<div class="box ai-box"><div class="box-k">${esc(locale.noteToAiTitle)}</div><p>${esc(noteToAi)}</p></div>` : ''}${aiAdvice ? `<div class="box"><div class="box-k">${esc(locale.adviceA)}</div><p>${emph(aiAdvice)}</p></div>` : ''}${renderGlossary(aiCards)}${aiQuestion ? `<div class="q">${esc(aiQuestion)}</div>` : ''}</div>`,
    });
  }

  if (societyCards.length || societyAdvice || societyQuestion) {
    pages.push({
      id: 'society',
      title: locale.pages.society.title,
      sub: locale.pages.society.sub,
      body: () => `<div class="content">${renderSkillDefCard(domainProfiles.S, 'S', styleId, isZh)}${societyCards.length ? renderCards(societyCards) : ''}${societyAdvice ? `<div class="box"><div class="box-k">${esc(locale.adviceS)}</div><p>${emph(societyAdvice)}</p></div>` : ''}${renderGlossary(societyCards)}${societyQuestion ? `<div class="q">${esc(societyQuestion)}</div>` : ''}</div>`,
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

  // Mneme Pro: keep multi-page share decks within the 9-image Moments grid cap.
  const MAX_DECK_PAGES = 9;
  if (pages.length > MAX_DECK_PAGES) {
    const isFree = p => String(p.id || '').startsWith('free-');
    const keepHead = pages.filter(p => !isFree(p) && p.id !== 'newworld');
    const keepTail = pages.filter(p => p.id === 'newworld');
    const freeRoom = Math.max(0, MAX_DECK_PAGES - keepHead.length - keepTail.length);
    const kept = [...keepHead, ...pages.filter(isFree).slice(0, freeRoom), ...keepTail].slice(0, MAX_DECK_PAGES);
    pages.length = 0;
    pages.push(...kept);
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
    const MELETE_LOGO_SVG = '<svg width="18" height="18" viewBox="104 158 1000 1000" fill="none" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M 535 225 C 595 225 653 267 674 325 C 731 337 777 381 765 433 C 815 455 851 495 851 535 C 851 551 847 564 839 577 C 840 608 832 633 817 657 C 807 674 807 703 810 728 C 812 742 805 749 795 749 L 786 749 C 782 749 781 755 781 761 C 781 772 773 777 766 777 C 765 785 762 790 753 793 C 744 796 740 807 736 816 C 727 834 711 834 692 827 C 679 822 668 814 658 809 C 651 805 645 811 641 821 C 626 850 622 885 631 912 C 637 934 651 944 676 958 C 727 986 780 1010 817 1052 C 673 1114 496 1106 358 1007 C 373 972 401 936 438 901 C 475 864 497 809 508 743 C 459 725 431 680 432 622 C 433 582 452 542 482 509 C 457 487 450 459 461 421 C 423 399 407 368 407 334 C 407 275 467 225 535 225 Z M 470 408 C 489 357 541 320 616 325 C 554 335 509 361 470 408 Z M 756 640 C 772 650 785 656 801 663 C 784 665 768 655 756 640 Z"/></svg>';
    const foot = data.signature === false
      ? (promoStrip ? `<footer class="foot">${promoStrip}</footer>` : '')
      : `<footer class="foot"><p class="sn">${esc(sourceNote)}</p><div class="foot-row"><span class="brand">${MELETE_LOGO_SVG}<span>${esc(sigText)}</span></span><span class="pno">${num}</span></div>${promoStrip}</footer>`;
    return `<section class="mel-page" data-page="${esc(p.id)}" data-style="${esc(styleId)}">${head}${p.body()}${foot}</section>`;
  }).join('\n');

  const darkRules = theme === 'light' ? '' : (theme === 'dark'
    ? `:root{--paper:${civ.dark.paper};--card:${civ.dark.card};--ink:#f3ede2;--sub:#c9c1b4;--faint:#999082;--line:rgba(255,255,255,.14);--ac:${civ.dark.ac};--ac2:${civ.dark.ac2};--gold:#e0bf7c;--gain:#8ec5b3;--cost:#dca489;--plq-bg:#252a33;--plq-tag:#bed2e8;--pat-op:.26;}`
    : `@media (prefers-color-scheme: dark){:root{--paper:${civ.dark.paper};--card:${civ.dark.card};--ink:#f3ede2;--sub:#c9c1b4;--faint:#999082;--line:rgba(255,255,255,.14);--ac:${civ.dark.ac};--ac2:${civ.dark.ac2};--gold:#e0bf7c;--gain:#8ec5b3;--cost:#dca489;--plq-bg:#252a33;--plq-tag:#bed2e8;--pat-op:.26;}}`);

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
body{margin:0;background:#111;display:flex;flex-direction:column;align-items:center;gap:26px;padding:24px 0;font-family:var(--sans);color:var(--ink);}
.mel-page{position:relative;width:430px;max-width:100%;min-height:760px;background:var(--paper);border:1px solid var(--line);border-radius:22px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,.22);--ac-soft:color-mix(in srgb,var(--ac) 12%,transparent);}
.hero,.inner-head{padding:28px 26px 18px;border-bottom:1px solid var(--line);}
.top{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:10.5px;color:var(--sub);}
.mark{width:24px;height:24px;border-radius:6px;background:var(--ac);color:var(--paper);display:inline-flex;align-items:center;justify-content:center;font-family:var(--serif);font-size:10px;}
.word{font-family:var(--serif);font-size:13px;font-weight:600;color:var(--ink);}
.range{margin-left:auto;font-variant-numeric:tabular-nums;color:var(--faint);}
.pno{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--faint);font-variant-numeric:tabular-nums;font-size:10.5px;}
.headline{margin:20px 0 0;font-family:var(--serif);font-size:30px;line-height:1.25;overflow-wrap:anywhere;}
.cover-date{margin:8px 0 0;font-size:11px;color:var(--ac);letter-spacing:.04em;font-variant-numeric:tabular-nums;}
.cover-epigraph{margin:10px 0 0;font-family:var(--serif);font-size:14px;line-height:1.56;color:var(--ink);overflow-wrap:anywhere;}
.summary{margin:10px 0 0;font-size:13.2px;line-height:1.78;color:var(--sub);overflow-wrap:anywhere;}
.inner-head .kicker{margin:14px 0 0;}
.inner-head h1{margin:4px 0 0;font-family:var(--serif);font-size:21px;line-height:1.3;overflow-wrap:anywhere;}
.inner-head .sub{margin:5px 0 0;font-size:12px;color:var(--sub);line-height:1.55;}
.dir-bar{margin-top:10px;display:flex;flex-wrap:wrap;gap:6px 10px;font-size:10px;}
.dir-dot{color:var(--faint);opacity:.6;}
.dir-dot.hit{color:var(--ac);opacity:1;font-weight:600;}
.content{flex:1 0 auto;padding:18px 26px 0;display:flex;flex-direction:column;gap:14px;}
.nums{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;}
.num{padding:12px 10px;border-radius:12px;background:var(--card);border:1px solid var(--line);text-align:center;}
.num b{display:block;font-family:var(--serif);font-size:22px;line-height:1.15;color:var(--ac);font-variant-numeric:tabular-nums;}
.num span{display:block;margin-top:3px;font-size:10px;color:var(--sub);}
.panel,.box,.card{padding:14px 15px;border-radius:14px;background:var(--card);border:1px solid var(--line);}
.panel-head{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:8px;font-size:10.5px;color:var(--sub);}
.ridge{width:100%;height:68px;display:block;}
.axis{display:flex;justify-content:space-between;font-size:9.5px;color:var(--faint);font-family:ui-monospace,Menlo,monospace;margin-top:4px;}
.cards{display:grid;grid-template-columns:1fr;gap:15px;}
.card{position:relative;overflow:hidden;border-left:3px solid var(--ac);border-radius:0 14px 14px 0;padding:16px 17px 15px;}
.card.lead{padding:16px 17px 15px;}
.lead-q{display:none;}
.kicker{position:relative;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;font-size:10px;color:var(--ac);margin-bottom:8px;letter-spacing:.04em;font-weight:600;}
.cdate{font-family:ui-monospace,Menlo,monospace;font-size:9.5px;color:var(--faint);font-weight:400;}
.card h2{position:relative;margin:0 0 8px;font-family:var(--serif);font-size:15px;line-height:1.48;overflow-wrap:anywhere;}
.card p,.box p{position:relative;margin:0;font-size:12.6px;line-height:1.78;color:var(--sub);overflow-wrap:anywhere;}
.dual-title-body{white-space:pre-line;}
.story-foot{margin-top:11px;padding-top:12px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:8px;}
.gc-row{display:flex;flex-wrap:wrap;gap:5px 15px;align-items:baseline;font-size:11.4px;line-height:1.56;}
.gc-item{display:inline-flex;align-items:baseline;gap:5px;color:var(--sub);}
.gc-item i{font-style:normal;font-size:11px;font-weight:700;line-height:1;}
.gc-item.ok i{color:var(--gain,#336e5d);}
.gc-item.no i{color:var(--cost,#a05b3e);}
.moment-line{display:flex;align-items:baseline;gap:7px;font-size:11.8px;line-height:1.66;color:var(--faint);}
.moment-line::before{content:"“";font-family:var(--serif);font-size:20px;line-height:.65;color:color-mix(in srgb,var(--ac) 66%,var(--faint));transform:translateY(3px);flex:none;}
.moment-line span{font-family:var(--serif);color:var(--ink);opacity:.88;overflow-wrap:anywhere;}
.def-card{position:relative;overflow:hidden;border-radius:16px;border:1px solid color-mix(in srgb,var(--def-c,var(--ac)) 26%,var(--line));background:color-mix(in srgb,var(--card) 93%,var(--def-c,var(--ac)));padding:18px 18px 17px;isolation:isolate;}
.def-card[data-domain="A"]{--def-c:var(--ac2);}
.def-card[data-domain="S"]{--def-c:var(--gain,#336e5d);}
.def-pat{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:0;color:var(--def-c,var(--ac));opacity:var(--pat-op,.16);-webkit-mask-image:radial-gradient(ellipse 84% 100% at 88% 26%,#000 0%,rgba(0,0,0,.68) 44%,rgba(0,0,0,.10) 100%);mask-image:radial-gradient(ellipse 84% 100% at 88% 26%,#000 0%,rgba(0,0,0,.68) 44%,rgba(0,0,0,.10) 100%);}
.def-inner{position:relative;z-index:1;display:flex;flex-direction:column;gap:9px;}
.def-kicker{display:inline-flex;align-items:center;gap:6px;font-size:10.2px;font-weight:600;letter-spacing:.07em;color:var(--def-c,var(--ac));}
.def-dot{width:6px;height:6px;border-radius:50%;background:currentColor;}
.def-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;}
.def-title{margin:0;font-family:var(--serif);font-size:24px;font-weight:700;line-height:1.26;color:var(--ink);overflow-wrap:anywhere;}
.def-title.is-long{font-size:19.5px;line-height:1.34;}
.def-code{font-family:ui-monospace,Menlo,monospace;font-size:10px;font-weight:600;padding:2px 7px;border-radius:6px;background:color-mix(in srgb,var(--def-c,var(--ac)) 14%,transparent);color:var(--def-c,var(--ac));white-space:nowrap;}
.def-tagline{margin:0;font-size:12.4px;line-height:1.62;color:var(--sub);}
.def-traits{display:flex;flex-wrap:wrap;gap:5px;}
.def-trait{font-size:10.2px;font-weight:500;padding:2px 8.5px;border-radius:999px;background:color-mix(in srgb,var(--paper) 74%,transparent);border:1px solid color-mix(in srgb,var(--def-c,var(--ac)) 22%,var(--line));color:var(--sub);}
.def-axes{display:flex;flex-direction:column;gap:8px;padding-top:10px;border-top:1px dashed color-mix(in srgb,var(--def-c,var(--ac)) 22%,var(--line));}
.def-axis{display:flex;flex-direction:column;gap:4px;}
.def-track{position:relative;height:4px;border-radius:99px;background:color-mix(in srgb,var(--ink) 12%,transparent);}
.def-track i{position:absolute;top:50%;width:10px;height:10px;border-radius:50%;background:var(--def-c,var(--ac));border:2px solid var(--card);transform:translate(-50%,-50%);}
.def-lbl{display:flex;justify-content:space-between;font-size:9.8px;color:var(--faint);}
.glossary{padding:13px 14px;border-radius:12px;background:var(--card);border:1px dashed var(--line);display:flex;flex-direction:column;gap:6px;}
.gl-item{font-size:11.4px;line-height:1.52;color:var(--sub);overflow-wrap:anywhere;}
.gl-item b{color:var(--ac);margin-right:6px;}
.card .near{color:var(--ac2);margin-bottom:6px;font-size:12px;}
.m-howto{margin-top:9px;padding:10px 12px;border-radius:10px;background:var(--ac-soft);}
.m-howto b,.m-check b{display:block;font-size:9.6px;color:var(--ac);letter-spacing:.04em;margin-bottom:3px;}
.m-howto p{margin:0;font-size:11.6px;line-height:1.6;color:var(--ink);}
.m-check{margin-top:9px;padding-top:8px;border-top:1px dashed var(--line);}
.m-check p{margin:3px 0 0;font-size:11.2px;line-height:1.52;color:var(--sub);}
.m-check .m-example{margin-top:5px;padding:6px 8px;border-radius:8px;background:var(--ac-soft);color:var(--ink);}
mark{background:rgba(184,145,63,.22);color:var(--ink);padding:1px 3px;border-radius:4px;}
.pill{display:inline-block;margin-top:7px;padding:2px 8px;border-radius:999px;font-size:9.8px;color:var(--ac2);background:color-mix(in srgb,var(--ac2) 12%,transparent);}
.box-k{font-size:10px;font-weight:600;color:var(--ac);margin-bottom:5px;letter-spacing:.06em;}
.ai-box{border-color:color-mix(in srgb,var(--ac2) 38%,var(--line));}
.ai-box .box-k{color:var(--ac2);}
.q{padding:14px 12px;text-align:center;font-family:var(--serif);font-size:15px;line-height:1.5;border-top:1px dashed var(--line);border-bottom:1px dashed var(--line);overflow-wrap:anywhere;}
.health-note{padding:10px 12px;border-radius:10px;border:1px dashed var(--line);font-size:10.2px;line-height:1.52;color:var(--sub);}
.foot{margin-top:auto;padding:14px 26px;border-top:1px solid var(--line);color:var(--faint);}
.sn{margin:0 0 8px;font-size:9.5px;line-height:1.45;}
.foot-row{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px;}
.brand{display:inline-flex;align-items:center;gap:6px;color:var(--ink);font-weight:600;}
.brand svg{color:var(--ac);flex:none;}
.promo-foot{margin:10px -26px -14px;padding:10px 14px 13px;border-top:1px dashed var(--line);background:color-mix(in srgb,var(--paper) 65%,var(--card));font-size:9.6px;line-height:1.5;color:var(--sub);text-align:center;text-wrap:balance;}
.promo-foot a{color:var(--ink);text-decoration:underline;text-decoration-color:var(--ac);text-underline-offset:2px;}
.fr-share-content,.kp-share-content{display:flex;flex-direction:column;gap:12px;}
.kp-taste,.kp-card{padding:14px 15px;border-radius:14px;border:1px solid var(--line);background:var(--card);display:flex;flex-direction:column;gap:8px;color:var(--ink);}
.kp-stamp{border-style:dashed;text-align:center;}
.kp-kicker{font-size:10px;font-weight:650;letter-spacing:.06em;color:var(--ac);}
.kp-taste-h,.kp-h{margin:0;font-size:14.2px;font-weight:600;line-height:1.35;color:var(--ink);}
.kp-p{margin:0;font-size:12px;line-height:1.62;color:var(--sub);}
.kp-p-sm{margin:2px 0 0;font-size:10.8px;line-height:1.5;color:var(--faint);}
.kp-quote{margin:2px 0;font-size:15px;line-height:1.48;color:var(--ink);font-family:var(--serif);}
.kp-date{align-self:flex-start;padding:1.5px 7px;border-radius:5px;font-size:9.5px;background:var(--ac-soft);color:var(--sub);}
.kp-taste-grid,.kp-mm-list,.kp-spec-grid,.kp-cols2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;}
.kp-taste-grid>:last-child:nth-child(odd),.kp-mm-list>:last-child:nth-child(odd),.kp-spec-grid>:last-child:nth-child(odd){grid-column:1/-1;}
.kp-taste-cell,.kp-col,.kp-mm-item,.kp-spec-item{padding:9px 10px;border-radius:9px;background:color-mix(in srgb,var(--paper) 65%,var(--card));border:1px solid var(--line);}
.kp-taste-cell b,.kp-mm-item b,.kp-spec-item b,.kp-col-h{display:block;font-size:10px;font-weight:600;color:var(--ac);margin-bottom:3px;}
.kp-taste-cell p,.kp-mm-item span,.kp-spec-item span{margin:0;font-size:11px;line-height:1.48;color:var(--sub);}
.kp-mm-svg,.kp-custom-svg svg{display:block;width:100%;height:auto;}
.kp-mm-line{fill:none;stroke:var(--ac);stroke-width:1.8;}
.kp-mm-node rect{fill:var(--paper);stroke:var(--ac);stroke-width:1.4;}
.kp-mm-node text,.kp-mm-hub text{fill:var(--ink);font-size:11px;}
.kp-mm-bg{fill:var(--card);stroke:none;}
.kp-mm-hub circle:last-of-type{fill:var(--ac-soft);stroke:var(--ac);stroke-width:1.6;}
.kp-meter-t{display:flex;justify-content:space-between;font-size:10px;color:var(--sub);margin-bottom:3px;}
.kp-meter-bar{height:6px;border-radius:99px;background:var(--line);overflow:hidden;margin-bottom:6px;}
.kp-meter-bar i{display:block;height:100%;background:var(--ac);}
.kp-frames{display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center;}
.kp-mini-cap{font-size:10px;color:var(--sub);text-align:center;margin-bottom:4px;}
.kp-mini-page{position:relative;height:68px;border-radius:9px;background:var(--paper);border:1px solid var(--line);padding:8px;display:flex;flex-direction:column;justify-content:center;gap:5px;}
.kp-mini-l{height:4px;border-radius:3px;background:var(--line);}
.kp-mini-l.w50{width:46%;}.kp-mini-l.w65{width:64%;}.kp-mini-l.w75{width:76%;}
.kp-mini-qr{position:absolute;top:7px;right:7px;width:16px;height:16px;border-radius:3px;border:1.5px solid var(--ac);}
.kp-mini-link{font-size:9.5px;color:var(--ac2);}
.kp-arrow,.kp-flip-arrow{font-size:14px;color:var(--faint);text-align:center;}
.kp-flip-pair{display:flex;flex-direction:column;gap:6px;}
.kp-flip-a,.kp-flip-b{padding:9px 10px;border-radius:9px;background:color-mix(in srgb,var(--paper) 65%,var(--card));border:1px solid var(--line);font-size:11.6px;line-height:1.5;color:var(--ink);}
.kp-flip-b{border-color:color-mix(in srgb,var(--ac) 40%,var(--line));}
.kp-flip-a small,.kp-flip-b small{display:block;font-size:9.5px;color:var(--ac);margin-bottom:2px;}
.kp-spec-ends{display:flex;justify-content:space-between;font-size:9.5px;color:var(--sub);}
.kp-spec-bar{position:relative;height:5px;border-radius:99px;margin:10px 6px 20px;background:linear-gradient(90deg,var(--ac),var(--ac2));}
.kp-spec-dot{position:absolute;top:50%;transform:translate(-50%,-50%);width:11px;height:11px;border-radius:99px;background:var(--ink);border:2px solid var(--card);}
.kp-spec-dot em{position:absolute;top:14px;left:50%;transform:translateX(-50%);white-space:nowrap;font-style:normal;font-size:9.5px;color:var(--sub);}
.kp-dm-grid{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:4px;}
.kp-dm{display:block;aspect-ratio:1;border-radius:3px;background:var(--line);}
.kp-dm.is-mid{background:var(--ac-soft);}.kp-dm.is-hot{background:var(--ac);}
.kp-split-bar{display:flex;height:24px;border-radius:7px;overflow:hidden;}
.kp-split-bar span{display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;color:var(--ink);}
.kp-split-l{background:var(--ac-soft);}.kp-split-r{background:color-mix(in srgb,var(--ac2) 22%,transparent);}
.kp-chips{display:flex;flex-wrap:wrap;gap:5px;}
.kp-chips span{padding:2px 8px;border-radius:99px;font-size:10px;border:1px solid var(--line);color:var(--sub);}
.kp-tl{margin:0;padding:0 0 0 12px;border-left:2px solid var(--ac);list-style:none;display:flex;flex-direction:column;gap:6px;font-size:11.4px;line-height:1.5;color:var(--sub);}
.kp-tl b,.kp-tl strong{color:var(--ink);margin-right:5px;}
.fr-h{margin:4px 0 0;font-family:var(--serif);font-size:15px;line-height:1.34;color:var(--ink);}
.fr-p{margin:0;font-size:12.2px;line-height:1.68;color:var(--ink);white-space:pre-line;overflow-wrap:anywhere;}
.fr-quote{margin:0;padding:10px 12px;border-left:3px solid var(--ac);border-radius:0 10px 10px 0;background:var(--card);border-top:1px solid var(--line);border-right:1px solid var(--line);border-bottom:1px solid var(--line);}
.fr-quote p{margin:0;font-family:var(--serif);font-size:12.4px;line-height:1.58;color:var(--ink);}
.fr-quote cite{display:block;margin-top:4px;font-style:normal;font-size:10px;color:var(--sub);}
.fr-callout,.fr-list,.fr-tl,.fr-profile{padding:11px 13px;border-radius:12px;background:var(--card);border:1px solid var(--line);}
.fr-callout-k,.fr-list-k,.fr-pair-k,.fr-profile-k{font-size:10px;font-weight:600;color:var(--ac);letter-spacing:.04em;margin-bottom:4px;}
.fr-callout p,.fr-list li,.fr-pair-col p,.fr-profile-item{margin:0;font-size:11.8px;line-height:1.58;color:var(--sub);overflow-wrap:anywhere;}
.fr-list ul{margin:0;padding-left:16px;display:flex;flex-direction:column;gap:4px;}
.fr-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;}
.fr-pair-col{padding:10px 11px;border-radius:10px;background:var(--card);border:1px solid var(--line);}
.fr-tl ol{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px;}
.fr-tl li{display:flex;gap:8px;align-items:baseline;font-size:11.6px;line-height:1.54;color:var(--ink);}
.fr-tl-w{flex:none;font-weight:600;color:var(--ac);font-family:ui-monospace,Menlo,monospace;font-size:10px;}
.fr-div{border:0;border-top:1px dashed var(--line);margin:4px 0;}
.fr-profile-grid{display:flex;flex-direction:column;gap:5px;}
.fr-profile-item b{color:var(--ac);margin-right:6px;}
.fr-share-attr{margin:4px 0 0;font-size:9.8px;color:var(--faint);}
.kp-portrait,.kp-memo{position:relative;padding:14px 15px;border-radius:14px;background:var(--card);color:var(--ink);border:1px solid var(--line);}
.kp-portrait-top{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:8px;}
.kp-portrait-kicker,.kp-memo-kicker{font-size:10px;font-weight:650;letter-spacing:.05em;color:var(--ac);display:flex;align-items:center;gap:6px;}
.kp-portrait-tag{padding:1px 7px;border-radius:999px;border:1px solid color-mix(in srgb,var(--ac) 36%,transparent);font-size:9.5px;}
.kp-portrait-inspired{font-size:9.5px;color:var(--faint);}
.kp-portrait-body{display:flex;flex-direction:column;gap:10px;}
.kp-portrait-svg{margin:0 auto;width:112px;height:112px;padding:6px;border-radius:10px;border:1px dashed var(--line);background:color-mix(in srgb,var(--paper) 65%,var(--card));display:flex;align-items:center;justify-content:center;}
.kp-portrait-svg svg{display:block;width:100%;height:100%;}
.kp-portrait-h,.kp-memo-h{margin:0 0 6px;font-family:var(--serif);font-size:15px;color:var(--ink);}
.kp-portrait-text,.kp-memo-text{font-family:var(--serif);font-size:12.2px;line-height:1.66;color:var(--sub);}
.kp-portrait-text p,.kp-memo-text p{margin:0 0 6px;}.kp-portrait-text p:last-child,.kp-memo-text p:last-child{margin-bottom:0;}
.kp-portrait-ev{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px;}
.kp-portrait-ev span{font-size:10px;color:var(--sub);background:var(--ac-soft);padding:2px 7px;border-radius:5px;}
.kp-portrait-sign,.kp-memo-sign{margin-top:6px;text-align:right;font-family:var(--serif);font-size:11px;color:var(--ac);}
.kp-portrait-msg{margin-top:10px;padding:10px 12px;border-radius:10px;border:1px dashed color-mix(in srgb,var(--ac) 34%,var(--line));background:var(--ac-soft);}
.kp-portrait-msg-k{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:4px;font-size:9.8px;color:var(--faint);}
.kp-portrait-msg-k b{color:var(--ac);}
.kp-portrait-msg p{margin:0;font-family:var(--serif);font-size:12px;line-height:1.6;color:var(--ink);white-space:pre-line;}
.kp-colophon{margin-top:10px;padding-top:8px;border-top:1px dashed var(--line);font-size:10px;color:var(--sub);}
.kp-colo-head{display:flex;justify-content:space-between;gap:6px;margin-bottom:5px;font-weight:600;color:var(--ink);}
.kp-colo-grid{margin:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 10px;}
.kp-colo-grid dt{font-size:9.5px;color:var(--faint);}.kp-colo-grid dd{margin:1px 0 0;font-family:ui-monospace,Menlo,monospace;font-size:10px;color:var(--ink);overflow-wrap:anywhere;}
.kp-colo-part{margin-top:6px;padding-top:5px;border-top:1px solid var(--line);display:flex;flex-wrap:wrap;gap:5px;}
.kp-colo-tags em{font-style:normal;font-size:9.5px;padding:1px 6px;border-radius:999px;border:1px solid var(--line);}
.kp-memo{border-radius:0 12px 12px 0;border-left:3px solid var(--ac);}
.kp-memo-clip{display:none;}
.kp-memo-moment{margin-top:8px;padding:8px 10px;border-radius:9px;background:var(--ac-soft);font-size:11px;line-height:1.5;}
.kp-memo-mk{display:block;font-size:9.5px;color:var(--ac);font-weight:600;margin-bottom:2px;}
.kp-memo-moment blockquote{margin:0;color:var(--ink);}.kp-memo-moment small{display:block;margin-top:2px;font-size:9.5px;color:var(--faint);}
@media (max-width:460px){body{padding:12px 0;}.mel-page{border-radius:0;}}
</style>
</head>
<body>
${sections}
</body>
</html>`;
}

async function screenshotPages(browser, htmlFile, outDir, makePngName, width = 430) {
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
    await send('Emulation.setDeviceMetricsOverride', { width: width + 40, height: 1200, deviceScaleFactor: 2.5, mobile: false }, sessionId);
    const loaded = once('Page.loadEventFired');
    await send('Page.navigate', { url: pathToFileURL(htmlFile).href }, sessionId);
    if (!await loaded) throw new Error('分享页面载入超时');
    const { result } = await send('Runtime.evaluate', {
      expression: 'document.fonts.ready.then(() => [...document.querySelectorAll(".mel-page")].map(el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), width: Math.round(r.width), height: Math.round(r.height) }; }))',
      awaitPromise: true, returnByValue: true,
    }, sessionId);
    const boxes = Array.isArray(result.value) ? result.value : [];
    const totalH = boxes.length ? Math.max(1200, Math.ceil(boxes[boxes.length - 1].y + boxes[boxes.length - 1].height + 40)) : 1200;
    await send('Emulation.setDeviceMetricsOverride', { width: width + 40, height: totalH, deviceScaleFactor: 2.5, mobile: false }, sessionId);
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
