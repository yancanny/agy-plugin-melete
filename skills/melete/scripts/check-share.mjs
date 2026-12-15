#!/usr/bin/env node
// Melete 分享内容检查：检查域四隔离、隐私脱敏和静态 HTML 安全。
// 只在本机运行，不联网。
//
// 用法：
//   node check-share.mjs <share.json | share.html>
// 退出码：1 = 有 ERROR，不能交付；0 = 通过（可能有 WARNING）。

import { constants, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isStaticHtml } from './static-html.mjs';
export { isStaticHtml } from './static-html.mjs';

const LIMITS = { year: { numbers: 3, mirrors: 3 }, short: { numbers: 2, mirrors: 2 } };
const TEXT_LIMITS = { title: 24, ai: 60, question: 40, experiment: 60 };

// 1. 域四「自我观察」及身心诊断猜测：默认不进分享；显式 --include-self 可包含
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

export function readShareFile(file) {
  const info = lstatSync(file)
  if (!info.isFile() || info.size > 8 * 1024 * 1024 || /(?:^|[\/])private(?:[\/]|$)/i.test(realpathSync(file).replace(/^\/private\/(?=(?:var|tmp|etc)\/)/, '/'))) {
    throw new Error('请选择普通的分享文件')
  }
  return readFileSync(file, { encoding: 'utf8', flag: constants.O_RDONLY | constants.O_NOFOLLOW })
}

function decodeEntities(text) {
  return text.replace(/&#(x[0-9a-f]+|[0-9]+);?/gi, (_, code) => {
    const n = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : Number(code)
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
  }).replace(/&(?:commat|period|colon|sol|bsol|Tab|NewLine);/g, entity => ({
    '&commat;': '@', '&period;': '.', '&colon;': ':', '&sol;': '/', '&bsol;': '\\', '&Tab;': '\t', '&NewLine;': '\n',
  })[entity])
}

function textOf(input, isHtml) {
  if (!isHtml) return input;
  return decodeEntities(input
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
}

export function shareText(data, { includeSelf = false } = {}) {
  const publicData = { ...data }
  if (!includeSelf) for (const key of ['self', 'inner', 'selfAdvice', 'selfQuestion', 'self_letter']) delete publicData[key]
  return Object.values(publicData).flatMap(function strings(value) {
    if (typeof value === 'string') return [value]
    if (value && typeof value === 'object') return Object.values(value).flatMap(strings)
    return []
  }).join('\n')
}

export function checkShare(raw, { isHtml = false, data = null, includeSelf = false } = {}) {
  const errors = [];
  const warns = [];

  if (isHtml) {
    if (!isStaticHtml(raw)) errors.push('分享 HTML 只允许静态内联内容')
    if (/\{\{[^}]+\}\}/.test(raw)) errors.push('还有没填的占位符 {{…}}');
  }

  const isDeck = Boolean(data && (data.deck || Array.isArray(data.usage) || Array.isArray(data.aiCards) || Array.isArray(data.ai_side?.mirrors) || Array.isArray(data.self) || Array.isArray(data.inner) || Array.isArray(data.society) || Array.isArray(data.matchedDims) || Array.isArray(data.methods)));

  if (data) {
    if (data.aiSource !== undefined && (typeof data.aiSource !== 'string' || data.aiSource.length > 160 || /[\r\n<>]/.test(data.aiSource) || (data.aiSource.trim() && !data.ai && !(data.aiCards || []).length && !(data.ai_side?.mirrors || []).length))) {
      errors.push('aiSource 必须是跟在 AI 表现后的一行短来源名称')
    }
    if (isDeck) {
      if ((data.numbers || []).length > 4) errors.push(`数字超过上限：${data.numbers.length} > 4`);
      const totalCards = (data.usage || []).length + (data.aiCards || data.ai_side?.mirrors || []).length + (data.society || []).length + (data.mirrors || []).length;
      if (!totalCards) errors.push('至少要有一条公开观察');
    } else {
      const lim = LIMITS[data.kind] || LIMITS.year;
      if ((data.numbers || []).length > lim.numbers) errors.push(`数字超过上限：${data.numbers.length} > ${lim.numbers}`);
      if ((data.mirrors || []).length > lim.mirrors) errors.push(`观察超过上限：${data.mirrors.length} > ${lim.mirrors}`);
      if (!(data.mirrors || []).length) errors.push('至少要有一条观察');
      for (const [k, n] of Object.entries(TEXT_LIMITS)) {
        const v = String(data[k] || '').replaceAll('**', '');
        if ([...v].length > n) warns.push(`${k} 有 ${[...v].length} 字，建议不超过 ${n} 字`);
      }
    }
  }

  const text = textOf(raw, isHtml);

  if (!includeSelf) {
    if (SELF.test(text)) errors.push('出现了域四「自我观察」相关内容：默认不进分享（如需导出请显式开启 --include-self）');
    if (HEALTH.test(text)) errors.push('出现了健康猜测或诊断用语（默认只能留在域四「自我观察」里）');
  } else if (HEALTH.test(text) && !/医生|clinician|medical advice/i.test(text)) {
    errors.push('包含健康相关内容时必须保留“以医生诊断为准”的提示');
  }
  for (const [re, what] of PRIVATE) {
    if (re.test(text)) errors.push(`可能含有${what}（已省略具体内容，请脱敏后重试）`);
  }
  if (/[「“"][^」”"]{12,}[」”"]/.test(text)) warns.push('疑似引用了较长的原始原话：分享默认不放聊天原话');

  return { errors, warns };
}

function main() {
  const args = process.argv.slice(2);
  const includeSelf = args.includes('--include-self');
  const file = args.find(a => !a.startsWith('--'));
  if (!file) {
    console.error('用法：node check-share.mjs <share.json | share.html> [--include-self]');
    process.exit(2);
  }
  const raw = readShareFile(file);
  let res;
  if (/\.json$/i.test(file)) {
    const data = JSON.parse(raw);
    res = checkShare(shareText(data, { includeSelf }), { data, includeSelf });
  } else {
    res = checkShare(raw, { isHtml: true, includeSelf });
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
if (isMain()) {
  try { main() } catch (error) {
    console.error('ERROR  无法读取或解析分享文件')
    process.exitCode = 1
  }
}
