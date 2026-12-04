#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { basename, isAbsolute, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = resolve('dist');
const ORIGIN = 'https://lumiread.invalid';
const LIMITS = { jsGzip: 350_000, jsRaw: 1_100_000, cssGzip: 30_000, mainRaw: 950_000 };
const LAZY_CHUNK =
  /cjk-script|chineseScript|diagram|math|mermaid|katex|syntax-|epub|encoding|yaml|sample|markdown-engine|markdownParser|textParser|html-archive|renderHtmlArchive|htmlArchiveMime|parse5|m3e-color|m3eDynamicTheme|SettingsAppearanceTab|SettingsUpdatesTab|UpdateBranchSafetyModal|plugin-|pluginDb|SettingsExtensionsTab|NetworkDisclaimerModal/i;

function localAsset(href) {
  const url = new URL(href, `${ORIGIN}/`);
  if (url.origin !== ORIGIN) throw new Error(`首屏资源必须随应用打包：${href}`);
  return decodeURIComponent(url.pathname.slice(1));
}

function readAsset(file) {
  const filename = resolve(DIST, file);
  const withinDist = relative(DIST, filename);
  if (isAbsolute(withinDist) || withinDist.startsWith('..')) {
    throw new Error(`资源不在 dist 内：${file}`);
  }
  return readFileSync(filename);
}

function collectFirstScreen(html, manifest) {
  const byFile = new Map(Object.values(manifest).map(entry => [entry.file, entry]));
  const js = new Set();
  const css = new Set();

  function visit(file) {
    if (js.has(file)) return;
    const entry = byFile.get(file);
    if (!entry) throw new Error(`构建清单缺少首屏静态模块：${file}`);
    js.add(file);
    for (const stylesheet of entry.css ?? []) css.add(stylesheet);
    // Startup can also select a stylesheet referenced as an asset URL (the code theme).
    for (const asset of entry.assets ?? []) {
      if (asset.endsWith('.css')) css.add(asset);
    }
    for (const key of entry.imports ?? []) {
      if (!manifest[key]) throw new Error(`构建清单缺少 ${file} 的静态依赖：${key}`);
      visit(manifest[key].file);
    }
  }

  let hasEntry = false;
  for (const [, tag, attrs] of html.matchAll(/<(script|link)\b([^>]*)>/gi)) {
    const attributes = new Map(
      Array.from(attrs.matchAll(/\s([\w-]+)\s*=\s*["']([^"']*)["']/g), ([, name, value]) => [
        name.toLowerCase(),
        value,
      ]),
    );
    if (
      tag.toLowerCase() === 'script' &&
      attributes.get('type') === 'module' &&
      attributes.has('src')
    ) {
      hasEntry = true;
      visit(localAsset(attributes.get('src')));
    }
    if (tag.toLowerCase() !== 'link' || !attributes.has('href')) continue;
    const rel = attributes.get('rel');
    if (rel === 'modulepreload') visit(localAsset(attributes.get('href')));
    if (rel === 'stylesheet') css.add(localAsset(attributes.get('href')));
  }
  if (!hasEntry) throw new Error('dist/index.html 缺少模块入口');
  return { js, css };
}

function assertNoLazyLeak(assets) {
  const leaked = [...assets].filter(file =>
    LAZY_CHUNK.test(basename(file).replace(/-[\w-]{8}\.[^.]+$/, '')),
  );
  if (leaked.length > 0) {
    throw new Error(`按需资源进入首屏静态依赖图：${leaked.join(', ')}`);
  }
}

function measure(files) {
  let raw = 0;
  let gzip = 0;
  for (const file of files) {
    const bytes = readAsset(file);
    raw += bytes.length;
    gzip += gzipSync(bytes).length;
  }
  return { raw, gzip };
}

function assertBudget(name, measured, limit) {
  console.log(`${name} ${(measured / 1000).toFixed(2)} kB / ${(limit / 1000).toFixed(0)} kB`);
  return measured <= limit;
}

try {
  const html = readAsset('index.html').toString('utf8');
  const manifest = JSON.parse(readAsset('.vite/manifest.json').toString('utf8'));
  const { js, css } = collectFirstScreen(html, manifest);
  assertNoLazyLeak([...js, ...css]);
  const jsSize = measure(js);
  const cssSize = measure(css);
  const mainSize = statSync('dist-electron/main.js').size;
  const checks = [
    assertBudget('首屏 JS gzip', jsSize.gzip, LIMITS.jsGzip),
    assertBudget('首屏 JS raw', jsSize.raw, LIMITS.jsRaw),
    assertBudget('首屏 CSS gzip', cssSize.gzip, LIMITS.cssGzip),
    assertBudget('Electron main.js raw', mainSize, LIMITS.mainRaw),
  ];
  if (checks.includes(false)) throw new Error('构建产物超出预算');
  console.log(`已检查 ${js.size} 个静态模块与 ${css.size} 个样式表，零按需资源泄漏。`);
} catch (error) {
  console.error(`首屏预算检查失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
