#!/usr/bin/env node
// 校验既有复盘，或从分离的 eventTitle / title / analysis 草稿组装新复盘。
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readShareFile } from './check-share.mjs';
import { inspectReview } from './review-contract.mjs';

function main(args) {
  const [input, flag, output] = args;
  const assemble = args.length === 3 && flag === '--assemble' && output && !output.startsWith('--');
  const strict = args.length === 2 && flag === '--strict';
  if (!input || input.startsWith('--') || !(args.length === 1 || strict || assemble)) {
    console.error('用法：node validate-review.mjs <review.json> [--strict] 或 node validate-review.mjs <draft.json> --assemble <review.json>');
    return 2;
  }
  const review = JSON.parse(readShareFile(input));
  const { errors, count, legacy } = inspectReview(review, { strict, assemble });
  if (errors.length) {
    for (const error of errors) console.error('ERROR ' + error);
    return 1;
  }
  if (assemble) {
    const target = resolve(output);
    if (target === resolve(input)) throw new Error('请为通过校验的报告指定独立输出文件');
    const parent = dirname(target);
    mkdirSync(parent, { recursive: true, mode: 0o700 });
    const temp = mkdtempSync(join(parent, '.melete-review-'));
    try {
      const staged = join(temp, 'review.json');
      writeFileSync(staged, JSON.stringify(review, null, 2) + '\n', { mode: 0o600 });
      renameSync(staged, target);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  console.log(`✓ ${count} 张卡片${legacy ? '（旧版兼容）' : '通过双标题校验'}`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error('ERROR ' + (error instanceof SyntaxError ? '无法解析复盘 JSON' : error.message));
  process.exitCode = 1;
}
