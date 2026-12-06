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
import { checkShare, readShareFile } from './check-share.mjs';

const here = dirname(fileURLToPath(import.meta.url));

const LABELS = {
  zh: { mark: 'Melete · 我的 AI 复盘', mirrors: '你的用法与观察', ai: 'AI 的表现', question: '收束问题', experiment: '小实验', signature: 'Melete · 我的 AI 复盘' },
  en: { mark: 'Melete · My AI Debrief', mirrors: 'How you use AI', ai: 'How AI performed', question: 'One question', experiment: 'A small experiment', signature: 'Melete · My AI Debrief' },
  ja: { mark: 'Melete · わたしの AI 感想戦', mirrors: 'あなたの使い方', ai: 'AI の振る舞い', question: 'ひとつの問い', experiment: '小さな実験', signature: 'Melete · わたしの AI 感想戦' },
};
const ROMAN = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ'];

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// 先做 HTML 转义，再将可选 **重点句** 转为 <mark>，确保绝不引入任意标签。
const emph = (s) => esc(s).replace(/\*\*([^*\n]+)\*\*/g, '<mark>$1</mark>');

function present(v) {
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'boolean') return v;
  return v !== undefined && v !== null && String(v).trim() !== '';
}

export function fill(tpl, data) {
  const labels = { ...(LABELS[data.lang] || LABELS.en), ...(data.labels || {}) };
  let html = tpl.replace(/^<!doctype html>\s*<!--[\s\S]*?-->\s*/i, '<!doctype html>\n');
  html = html.replace(/<!--each:(\w+)-->([\s\S]*?)<!--\/each:\1-->/g, (_, key, body) =>
    (data[key] || []).map((item, i) =>
      body.replace(/\{\{\.n\}\}/g, ROMAN[i] || String(i + 1))
        .replace(/\{\{\.(\w+)\}\}/g, (_m, f) => (key === 'mirrors' && (f === 'title' || f === 'line') ? emph(item[f]) : esc(item[f])))).join(''));
  html = html.replace(/<!--if:(\w+)-->([\s\S]*?)<!--\/if:\1-->/g, (_, key, body) => (present(data[key]) ? body : ''));
  html = html.replace(/\{\{label\.(\w+)\}\}/g, (_, k) => esc(labels[k] || ''));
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

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const input = args.find((a) => !a.startsWith('--') && a !== opt('--out') && a !== opt('--name') && a !== opt('--browser'));
  if (!input) {
    console.error('用法：node render-share.mjs share.json --out <目录> [--png] [--html]');
    process.exit(2);
  }
  const wantPng = args.includes('--png');
  const wantHtml = args.includes('--html') || !wantPng;
  const outDir = resolve(opt('--out') || '.');
  const base = opt('--name') || 'melete-share';

  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,100}$/u.test(base)) throw new Error('无效导出文件名前缀');
  const data = JSON.parse(readShareFile(input));
  data.lang ||= 'zh';
  data.kind ||= 'year';
  if (data.signature === undefined) data.signature = true;

  const tpl = readFileSync(join(here, '..', 'assets', 'share.html'), 'utf8');
  const html = fill(tpl, data);

  // 先查内容（含上限与隐私），再查成品（脚本、外部资源、占位符）
  const flat = [data.title, data.range, data.by, data.ai, data.question, data.experiment, data.name,
    ...(data.numbers || []).flatMap((x) => [x.value, x.label]),
    ...(data.mirrors || []).flatMap((x) => [x.title, x.line])].filter(Boolean).join('\n');
  const a = checkShare(flat, { data });
  const b = checkShare(html, { isHtml: true });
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
      const pngOut = join(outDir, base + '.png');
      const tmpPng = join(tmpDir, 'share.png');
      try {
        if (!browser) throw new Error('本机没找到 Chrome / Edge / Chromium');
        await screenshot(browser, tmpHtml, tmpPng);
        renameSync(tmpPng, pngOut);
        console.log(`✓ 长图：${pngOut}`);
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
