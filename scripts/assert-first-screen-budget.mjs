#!/usr/bin/env node
/**
 * B-20：首屏 JS 预算断言。
 *
 * 读取 dist/index.html，把入口 <script type="module" src> 与所有
 * <link rel="modulepreload" href> 视为首屏静态图；逐个 gzip 后求和，超过预算
 * 即失败。Mermaid（diagram-*）与 KaTeX（math-*）必须不在首屏 preload 里——
 * 两者已改为运行时动态 import。
 *
 * 用法：node scripts/assert-first-screen-budget.mjs [--budget-kb=800]
 * 环境变量：FIRST_SCREEN_BUDGET_KB（默认 800）
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST_INDEX = resolve(process.cwd(), 'dist/index.html');
const DEFAULT_BUDGET_KB = 800;

function parseBudgetKb() {
  const envValue = Number(process.env.FIRST_SCREEN_BUDGET_KB);
  if (Number.isFinite(envValue) && envValue > 0) return envValue;
  const flag = process.argv.find(arg => arg.startsWith('--budget-kb='));
  if (flag) {
    const value = Number(flag.slice('--budget-kb='.length));
    if (Number.isFinite(value) && value > 0) return value;
  }
  return DEFAULT_BUDGET_KB;
}

function collectAssets(html) {
  const assets = [];
  const tagPattern = /<(script|link)\b[^>]*>/gi;
  let match;
  while ((match = tagPattern.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const raw = match[0];
    if (tag === 'script') {
      if (!/\btype\s*=\s*["']module["']/i.test(raw)) continue;
      const src = raw.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
      if (src) assets.push({ kind: 'entry', href: src[1] });
      continue;
    }
    if (!/\brel\s*=\s*["']modulepreload["']/i.test(raw)) continue;
    const href = raw.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (href) assets.push({ kind: 'modulepreload', href: href[1] });
  }
  return assets;
}

function toDiskPath(href) {
  const clean = href.replace(/^\.\//, '');
  return join(dirname(DIST_INDEX), clean);
}

function assertNoLazyLeak(assets) {
  const leaked = assets.filter(asset =>
    /\/(?:diagram|math|mermaid|katex)[-._][^/]+\.js$/i.test(asset.href),
  );
  if (leaked.length > 0) {
    throw new Error(
      `首屏仍 preload 了按需 chunk：\n${leaked.map(asset => `  ${asset.kind}: ${asset.href}`).join('\n')}\n` +
        'Mermaid / KaTeX 必须保持运行时动态 import。',
    );
  }
}

function main() {
  const budgetKb = parseBudgetKb();
  const budgetBytes = budgetKb * 1024;
  const html = readFileSync(DIST_INDEX, 'utf8');
  const assets = collectAssets(html);
  if (assets.length === 0) {
    throw new Error(`未在 ${DIST_INDEX} 找到入口脚本/modulepreload`);
  }
  assertNoLazyLeak(assets);

  let totalGzip = 0;
  let totalRaw = 0;
  const rows = [];
  for (const asset of assets) {
    const filePath = toDiskPath(asset.href);
    const size = statSync(filePath).size;
    const gzip = gzipSync(readFileSync(filePath)).length;
    totalGzip += gzip;
    totalRaw += size;
    rows.push({
      kind: asset.kind,
      file: asset.href,
      rawKb: size / 1024,
      gzipKb: gzip / 1024,
    });
  }

  console.log('首屏 JS 静态图（入口 + modulepreload）：');
  for (const row of rows) {
    console.log(
      `  ${row.kind.padEnd(13)} ${row.file.padEnd(44)} raw ${row.rawKb.toFixed(1).padStart(7)} kB  gzip ${row.gzipKb.toFixed(1).padStart(6)} kB`,
    );
  }
  console.log(
    `合计：raw ${(totalRaw / 1024).toFixed(1)} kB / gzip ${(totalGzip / 1024).toFixed(1)} kB（预算 ${budgetKb} kB）`,
  );

  if (totalGzip > budgetBytes) {
    throw new Error(
      `首屏 gzip JS ${(totalGzip / 1024).toFixed(1)} kB 超出预算 ${budgetKb} kB：` +
        '请把重型可选依赖改为动态 import 或缩小入口静态图。',
    );
  }
  console.log('B-20 首屏 JS 预算通过。');
}

try {
  main();
} catch (err) {
  console.error(`B-20 首屏 JS 预算断言失败：${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
