#!/usr/bin/env node
// Melete 分享内容检查：与插件端共用三道客观红线（域四隔离、隐私脱敏、静态安全），不设机械禁用词表。
// 只在本机运行，不联网。
//
// 用法：
//   node check-share.mjs <share.json | share.html>
// 退出码：1 = 有 ERROR，不能交付；0 = 通过（可能有 WARNING）。

import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LIMITS = { year: { numbers: 3, mirrors: 3 }, short: { numbers: 2, mirrors: 2 } };
const TEXT_LIMITS = { title: 24, ai: 60, question: 40, experiment: 60 };

// 1. 域四「自我观察」及身心诊断猜测：永远不进分享
const SELF = /本心|写给你自己的信|写给自己的信|自我观察|健康与心理提示|心声|心绪|信封/;
const HEALTH = /诊断|疑似|病名|医生|抑郁|焦虑症|双相|多动症|ADHD|失眠症|强迫症/i;

// 2. 隐私敏感信息（错误提示不回显命中的具体隐私内容）
const PRIVATE = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, '邮箱地址'],
  [/(?<!\d)1[3-9]\d{9}(?!\d)/, '手机号'],
  [/\+\d[\d\s-]{8,}\d/, '电话号码'],
  [/\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/, '密钥'],
  [/\b(ghp|gho|github_pat|xox[abp]|AKIA)[A-Za-z0-9_]{10,}/, '令牌'],
  [/(\/Users\/|\/home\/|[A-Z]:\\)/, '本地文件路径'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i, '会话编号'],
];

function textOf(input, isHtml) {
  if (!isHtml) return input;
  return input
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

export function checkShare(raw, { isHtml = false, data = null } = {}) {
  const errors = [];
  const warns = [];

  // 3. 静态安全与模板完整性
  if (isHtml) {
    if (/<script[\s>]/i.test(raw)) errors.push('含有 <script>：分享文件里不能有脚本');
    if (/<link[\s>]/i.test(raw) || /@import/i.test(raw)) errors.push('含有外部样式或字体');
    if (/(src|href)\s*=\s*["']?\s*(https?:)?\/\//i.test(raw) || /url\(\s*["']?\s*(https?:)?\/\//i.test(raw)) {
      errors.push('引用了外部资源（http/https）');
    }
    if (/\{\{[^}]+\}\}/.test(raw)) errors.push('还有没填的占位符 {{…}}');
  }

  if (data) {
    const lim = LIMITS[data.kind] || LIMITS.year;
    if ((data.numbers || []).length > lim.numbers) errors.push(`数字超过上限：${data.numbers.length} > ${lim.numbers}`);
    if ((data.mirrors || []).length > lim.mirrors) errors.push(`观察超过上限：${data.mirrors.length} > ${lim.mirrors}`);
    if (!(data.mirrors || []).length) errors.push('至少要有一条观察');
    for (const [k, n] of Object.entries(TEXT_LIMITS)) {
      const v = String(data[k] || '').replaceAll('**', '');
      if ([...v].length > n) warns.push(`${k} 有 ${[...v].length} 字，建议不超过 ${n} 字`);
    }
  }

  const text = textOf(raw, isHtml);

  if (SELF.test(text)) errors.push('出现了域四「自我观察」相关内容：这封信永远不进分享');
  if (HEALTH.test(text)) errors.push('出现了健康猜测或诊断用语（只能留在域四「自我观察」里）');
  for (const [re, what] of PRIVATE) {
    if (re.test(text)) errors.push(`可能含有${what}（已省略具体内容，请脱敏后重试）`);
  }
  if (/[「“"][^」”"]{12,}[」”"]/.test(text)) warns.push('疑似引用了较长的原始原话：分享默认不放聊天原话');

  return { errors, warns };
}

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('用法：node check-share.mjs <share.json | share.html>');
    process.exit(2);
  }
  const raw = readFileSync(file, 'utf8');
  let res;
  if (/\.json$/i.test(file)) {
    const data = JSON.parse(raw);
    const flat = [data.title, data.range, data.by, data.ai, data.question, data.experiment, data.name,
      ...(data.numbers || []).flatMap((x) => [x.value, x.label]),
      ...(data.mirrors || []).flatMap((x) => [x.title, x.line])].filter(Boolean).join('\n');
    res = checkShare(flat, { data });
  } else {
    res = checkShare(raw, { isHtml: true });
  }
  for (const e of res.errors) console.log('ERROR  ' + e);
  for (const w of res.warns) console.log('WARN   ' + w);
  if (!res.errors.length) console.log(res.warns.length ? '✓ 通过（有提醒，请看一眼）' : '✓ 通过');
  process.exit(res.errors.length ? 1 : 0);
}

const isMain = () => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) main();
