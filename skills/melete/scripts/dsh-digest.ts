// 读取本机 DSH 会话日志，生成一份供回顾用的摘要（只在本地运行，不联网）。
//
// 用法：
//   node melete/scripts/dsh-digest.ts                 最近 14 天，摘要输出到屏幕
//   node melete/scripts/dsh-digest.ts --days 30       最近 30 天
//   node melete/scripts/dsh-digest.ts --since 2026-01-01 --until 2026-12-31   指定起止日期（含当天）
//   node melete/scripts/dsh-digest.ts --all           全部记录
//   node melete/scripts/dsh-digest.ts --domain A      只输出指定域切片（H | A | S | I）
//   node melete/scripts/dsh-digest.ts --out 文件.md    同时写入文件
//   node melete/scripts/dsh-digest.ts --stats         只输出统计数字，不输出任何对话内容（用于自测）
//
// 独立 Skill 脚本：依赖同目录下的 dsh-digest-core.js，完全独立于任何外部插件。

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildDigest } from './dsh-digest-core.js';

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const DAYS = Number(opt('--days') ?? 14);
const OUT = opt('--out');
const STATS_ONLY = args.includes('--stats');
const SINCE_OPT = opt('--since');
const UNTIL_OPT = opt('--until');
const ALL = args.includes('--all');
const DOMAIN = opt('--domain')?.toUpperCase();
if (DOMAIN && !['H', 'A', 'S', 'I'].includes(DOMAIN)) {
  console.error('--domain 只能是 H、A、S 或 I');
  process.exit(2);
}

const SINCE = ALL ? 0 : SINCE_OPT ? new Date(SINCE_OPT + 'T00:00:00').getTime() : Date.now() - DAYS * 86400_000;
const UNTIL = UNTIL_OPT ? new Date(UNTIL_OPT + 'T23:59:59.999').getTime() : Date.now();
const LABEL = ALL ? '全部记录' : SINCE_OPT ? `${SINCE_OPT} 至 ${UNTIL_OPT ?? '今天'}` : `最近 ${DAYS} 天`;
const MAX_TOTAL = 90_000;

const res = buildDigest({ since: SINCE, until: UNTIL, label: LABEL, maxChars: MAX_TOTAL });

if (STATS_ONLY) {
  console.log(JSON.stringify({
    range: LABEL,
    sessions: res.stats.sessions,
    withUserInput: res.stats.withUserInput,
    sampledSessions: res.stats.sampledSessions,
    userMessages: res.stats.userMessages,
    aiSignalChars: res.stats.aiSignalChars,
    earliest: res.stats.earliest,
    digestChars: (DOMAIN ? (res.domains[DOMAIN] ?? '') : res.text).length,
    domainChars: Object.fromEntries(Object.entries(res.domains).map(([k, v]) => [k, (v as string).length])),
  }, null, 2));
  process.exit(0);
}

const digest = DOMAIN ? (res.domains[DOMAIN] ?? '') : res.text;
if (OUT) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, digest);
}
console.log(digest);
