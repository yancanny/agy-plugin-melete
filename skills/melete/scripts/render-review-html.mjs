#!/usr/bin/env node
// Melete 详细版离线交互阅读 HTML 生成器（单文件、零外链、纯本地）。
// 用法：node render-review-html.mjs <review.json|share.json> --out <目录> [--name <前缀>] [--include-self]

import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isStaticHtml, readShareFile } from './check-share.mjs';

const escapeHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderInteractiveReviewHtml(data, { includeSelf = false, redactions = {} } = {}) {
  const names = Object.keys(redactions).filter(name => name.trim()).sort((a, b) => b.length - a.length)
  const pattern = names.length ? new RegExp(names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gu') : null
  const esc = value => escapeHtml(pattern ? String(value ?? '').replace(pattern, match => redactions[match]) : value)
  const lang = data.lang || data.meta?.lang || 'zh';
  const isZh = lang.startsWith('zh');
  const title = data.title || (isZh ? 'Melete 复盘' : 'Melete Review');
  const range = data.range || data.meta?.range || '';
  const summary = data.prelude || data.summary || data.shareCoverNote || '';
  const legacyPrivate = Boolean(data.self?.length || data.inner?.length || data.self_letter) && data.meta?.generation?.stages !== 2;
  const privateCard = card => /^(?:I[1-6]|I$|inner|self)/i.test(String(card?.dimension || card?.domain || card?.code || ''));
  const rangeText = typeof range === 'object' ? data.meta?.rangeLabel || [range.since, range.until].filter(Number.isFinite).map(date => new Date(date).toISOString().slice(0, 10)).join(' – ') : range;

  const toCards = (list, privateSection = false) => (Array.isArray(list) ? list : [])
    .filter(c => c && (privateSection || !privateCard(c)) && (c.title || c.body || c.line || c.shareLine));
  const domains = [
    { id: 'H', name: isZh ? '你的用法' : 'How you use AI', cards: toCards(data.usage || data.mirrors), advice: data.usageAdvice || data.advice?.H?.[0]?.body || '', question: data.usageQuestion || data.chapterQuestions?.H || '' },
    { id: 'A', name: isZh ? 'AI 的表现' : 'How AI performed', cards: toCards(data.aiCards || data.ai_side?.mirrors), advice: data.aiAdvice || data.advice?.A?.[0]?.body || '', noteToAi: data.noteToAi || data.ai_side?.note_to_ai || '', question: data.aiQuestion || data.chapterQuestions?.A || '' },
    { id: 'S', name: isZh ? '社会互动' : 'Social interaction', cards: toCards(data.society), advice: data.societyAdvice || data.advice?.S?.[0]?.body || '', question: data.societyQuestion || data.chapterQuestions?.S || '' },
  ];
  const selfCards = includeSelf ? toCards(data.self || data.inner, true) : [];
  const selfAdvice = includeSelf ? (data.selfAdvice || data.advice?.I?.[0]?.body || '') : '';
  const selfQuestion = includeSelf ? (data.selfQuestion || data.chapterQuestions?.I || '') : '';

  const renderCard = (c) => {
    const body = c.body || c.line || c.shareLine || '';
    const gl = Array.isArray(c.glossary) ? c.glossary.filter(g => g?.term && g?.definition) : [];
    const ev = Array.isArray(c.evidence) ? c.evidence.filter(e => e?.quote) : [];
    return `<article class="card">
      ${c.dimension ? `<div class="kicker">● ${esc(c.dimension)}</div>` : ''}
      <h3>${esc(c.title || '')}</h3>
      ${body ? `<p class="body">${esc(body)}</p>` : ''}
      ${c.mechanism ? `<p class="mech"><b>${isZh ? '深层机制：' : 'Mechanism: '}</b>${esc(c.mechanism)}</p>` : ''}
      ${gl.length ? `<div class="gl">${gl.map(g => `<details class="term"><summary>${esc(g.term)}</summary><p>${esc(g.definition)}</p></details>`).join('')}</div>` : ''}
      ${(c.judgment || c.counterHypothesis || ev.length) ? `<details class="more"><summary>${isZh ? '查看判断依据与出处' : 'View judgment & evidence'}</summary>
        ${c.judgment ? `<p><b>${isZh ? '主判断：' : 'Main reading: '}</b>${esc(c.judgment)}</p>` : ''}
        ${c.counterHypothesis ? `<p><b>${isZh ? '反方假设：' : 'Alternative: '}</b>${esc(c.counterHypothesis)}</p>` : ''}
        ${ev.map(e => `<blockquote>「${esc(e.quote)}」${e.where ? ` <small>${esc(e.where)}</small>` : ''}</blockquote>`).join('')}
      </details>` : ''}
    </article>`;
  };

  const navItems = domains.filter(d => d.cards.length || d.advice || d.question).map(d => `<a href="#domain-${d.id}">${esc(d.name)}</a>`).join('')
    + (selfCards.length ? `<a href="#domain-I">${isZh ? '自我观察' : 'Self-observation'}</a>` : '');

  const sections = domains.filter(d => d.cards.length || d.advice || d.question).map(d => `
    <section id="domain-${d.id}" class="sec">
      <h2>${esc(d.name)}</h2>
      <div class="grid">${d.cards.map(renderCard).join('')}</div>
      ${d.noteToAi ? `<div class="box"><h4>${isZh ? '可复制给 AI 的纠偏指令' : 'Steering note for AI'}</h4><p>${esc(d.noteToAi)}</p></div>` : ''}
      ${d.advice ? `<div class="box"><h4>${isZh ? '本章建议' : 'Advice'}</h4><p>${esc(d.advice)}</p></div>` : ''}
      ${d.question ? `<blockquote class="q">${esc(d.question)}</blockquote>` : ''}
    </section>`).join('');

  const selfSec = selfCards.length ? `
    <section id="domain-I" class="sec">
      <h2>${isZh ? '自我观察' : 'Self-observation'}</h2>
      <details class="envelope">
        <summary>${isZh ? '✉ 写给自己的信（点击亲手拆开 · 仅留在本机）' : '✉ A letter to yourself (click to open · local only)'}</summary>
        <div class="grid" style="margin-top:16px">${selfCards.map(renderCard).join('')}</div>
        ${selfAdvice ? `<div class="box"><h4>${isZh ? '健康与心理提示' : 'Wellbeing notes'}</h4><p>${esc(selfAdvice)}</p></div>` : ''}
        ${selfQuestion ? `<blockquote class="q">${esc(selfQuestion)}</blockquote>` : ''}
        <p class="warn">${isZh ? 'AI 的判断并不准确，涉及健康与心理请以专业医生诊断为准。' : 'AI observations are not medical advice. Please consult a qualified clinician.'}</p>
      </details>
    </section>` : '';

  return `<!doctype html>
<html lang="${esc(lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--bg:#f6f1e6;--card:#fffdfa;--ink:#1f1d1a;--sub:#5e584f;--line:rgba(70,50,20,.15);--ac:#b4392a;--serif:'Songti SC','Noto Serif CJK SC',Georgia,serif;--sans:-apple-system,BlinkMacSystemFont,'PingFang SC','Segoe UI',system-ui,sans-serif;}
@media (prefers-color-scheme:dark){:root{--bg:#13110f;--card:#1c1916;--ink:#f3ede2;--sub:#c9c1b4;--line:rgba(255,255,255,.14);--ac:#e8a294;}}
*{box-sizing:border-box;}
body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--sans);line-height:1.68;}
.wrap{max-width:920px;margin:0 auto;padding:28px 20px 80px;}
header{padding:36px 28px;border-radius:20px;background:var(--card);border:1px solid var(--line);margin-bottom:18px;}
header h1{margin:10px 0;font-family:var(--serif);font-size:34px;line-height:1.28;}
header p{margin:8px 0 0;color:var(--sub);font-size:16px;}
.sticky-nav{position:sticky;top:0;z-index:10;display:flex;flex-wrap:wrap;gap:8px;padding:12px 0;background:var(--bg);border-bottom:1px solid var(--line);margin-bottom:24px;}
.sticky-nav a{text-decoration:none;color:var(--ink);padding:6px 14px;border-radius:999px;border:1px solid var(--line);background:var(--card);font-size:14px;}
.sticky-nav a:hover{border-color:var(--ac);color:var(--ac);}
.sec{margin-bottom:44px;scroll-margin-top:64px;}
.sec h2{font-family:var(--serif);font-size:26px;margin:0 0 16px;color:var(--ac);}
.grid{display:grid;grid-template-columns:1fr;gap:16px;}
.card,.box,.envelope{padding:22px 24px;border-radius:16px;background:var(--card);border:1px solid var(--line);}
.kicker{font-size:13px;color:var(--ac);letter-spacing:.06em;margin-bottom:6px;}
.card h3{margin:0 0 10px;font-family:var(--serif);font-size:21px;line-height:1.35;}
.body,.mech{margin:0 0 10px;color:var(--sub);font-size:15.5px;}
.gl{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0;}
.term{border:1px dashed var(--line);border-radius:10px;padding:4px 10px;font-size:13.5px;}
.term summary{cursor:pointer;color:var(--ac);font-weight:600;}
.term p{margin:6px 0 2px;color:var(--sub);}
.more{margin-top:10px;padding-top:10px;border-top:1px solid var(--line);font-size:14px;color:var(--sub);}
.more summary{cursor:pointer;color:var(--ink);font-weight:500;}
.more blockquote{margin:8px 0;padding:8px 12px;border-left:3px solid var(--ac);background:rgba(127,127,127,.06);}
.box{margin-top:16px;}
.box h4{margin:0 0 6px;color:var(--ac);font-size:14px;letter-spacing:.08em;}
.box p{margin:0;color:var(--sub);font-size:15px;}
.q{margin:20px 0 0;padding:18px 20px;border-left:4px solid var(--ac);font-family:var(--serif);font-size:20px;background:var(--card);border-radius:0 14px 14px 0;}
.envelope summary{cursor:pointer;font-family:var(--serif);font-size:18px;color:var(--ac);}
.warn{margin:16px 0 0;font-size:13.5px;color:var(--sub);padding:12px 14px;border:1px dashed var(--line);border-radius:10px;}
footer{margin-top:48px;text-align:center;color:var(--sub);font-size:13px;}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="kicker">MELETE · ${esc(rangeText)}</div>
    <h1>${esc(title)}</h1>
    ${summary ? legacyPrivate && !includeSelf
      ? `<details><summary>${isZh ? '旧版总评 · 可能含自我观察' : 'Legacy overview · May include self-observation'}</summary><p>${esc(summary)}</p></details>`
      : `<p>${esc(summary)}</p>` : ''}
  </header>
  <nav class="sticky-nav">${navItems}</nav>
  ${sections}
  ${data.question ? `<blockquote class="q">${esc(data.question)}</blockquote>` : ''}
  ${selfSec}
  <footer>Melete</footer>
</div>
</body>
</html>`;
}

function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const taken = new Set(['--out', '--name', '--redactions'].map(opt).filter(Boolean));
  const input = args.find(a => !a.startsWith('--') && !taken.has(a));
  if (!input) {
    console.error('用法：node render-review-html.mjs <review.json|share.json> --out <目录> [--name <前缀>] [--include-self]');
    process.exit(2);
  }
  const data = JSON.parse(readShareFile(input));
  const includeSelf = args.includes('--include-self');
  const outDir = resolve(opt('--out') || '.');
  const base = opt('--name') || 'melete-review-interactive';
  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,120}$/u.test(base) || base.includes('..')) throw new Error('无效导出文件名前缀');
  const redactionPath = opt('--redactions');
  const redactions = redactionPath ? JSON.parse(readShareFile(redactionPath)) : {};
  if (!redactions || typeof redactions !== 'object' || Array.isArray(redactions) || Object.values(redactions).some(value => typeof value !== 'string')) throw new Error('匿名化清单需要使用名称到替换文本的 JSON 对象');
  const html = renderInteractiveReviewHtml(data, { includeSelf, redactions });
  if (!isStaticHtml(html)) throw new Error('HTML 必须使用静态内容');
  mkdirSync(outDir, { recursive: true });
  const outFile = join(outDir, base + '.html');
  writeFileSync(outFile, html, { mode: 0o600 });
  console.log(`✓ 详细交互 HTML：${outFile}`);
}

const isMain = () => {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }
};
if (isMain()) main();
