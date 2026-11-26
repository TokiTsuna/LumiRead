import assert from 'node:assert/strict';
import test from 'node:test';
import { generateM3eTokens, seedFromEpubCover } from '@/services/m3eDynamicTheme';
import { DEFAULT_SETTINGS } from '@/services/storage';
import { DEFAULT_M3E_SEED, parseSettings, readerSettingsSchema } from '@/schemas/reader';
import { applyM3eTokens, cacheM3eTokens, replayM3eTokens } from '@/utils/m3eThemeOverrides';
import { contrastRatio } from '../helpers/colorContrast';
import { createDomHarness } from '../helpers/jsdomHarness';
import { selectReaderStyleRules } from '../helpers/readerStyles';

const THEMES = readerSettingsSchema.shape.theme.options;

test('自定义种子色生成六位 hex，五主题采用指定的 HCT 极性', () => {
  const seed = '#526c93';
  const paper = generateM3eTokens(seed, 'paper');
  const dark = generateM3eTokens(seed, 'dark');
  assert.deepEqual(paper, generateM3eTokens(seed, 'sepia'));
  assert.deepEqual(dark, generateM3eTokens(seed, 'forest'));
  assert.notEqual(paper['--m3e-primary'], dark['--m3e-primary']);
  assert.equal(
    generateM3eTokens(seed, 'amber')['--m3e-tertiary-container'],
    paper['--m3e-tertiary-container'],
  );
  assert.notEqual(generateM3eTokens('#bc4c59', 'paper')['--m3e-primary'], paper['--m3e-primary']);
  for (const tokens of [paper, dark, generateM3eTokens(seed, 'amber')]) {
    for (const color of Object.values(tokens)) assert.match(color, /^#[0-9a-f]{6}$/);
  }
});

test('所有动态强调前景与其容器满足 WCAG AA，包括琥珀深色壳层', async () => {
  const harness = await createDomHarness();
  try {
    const style = harness.document.createElement('style');
    style.textContent = await selectReaderStyleRules(rule =>
      rule.selectors.some(selector => selector === ':root' || selector.startsWith('.theme-')),
    );
    harness.document.head.append(style);
    const body = harness.document.body;
    for (const theme of THEMES) {
      body.className = `theme-${theme}`;
      const computed = harness.window.getComputedStyle(body);
      const color = (token: string) => computed.getPropertyValue(token).trim();
      for (const seed of [
        DEFAULT_M3E_SEED,
        '#ff0000',
        '#00ff00',
        '#0000ff',
        '#000000',
        '#ffffff',
      ]) {
        const tokens = generateM3eTokens(seed, theme);
        for (const role of [
          'primary',
          'primary-container',
          'secondary-container',
          'tertiary-container',
        ] as const) {
          assert.ok(
            contrastRatio(tokens[`--m3e-on-${role}`], tokens[`--m3e-${role}`]) >= 4.5,
            `${theme}/${seed}/${role}`,
          );
        }
        for (const role of [
          '--m3e-surface-container-low',
          '--m3e-surface-container',
          '--m3e-surface-container-high',
        ] as const) {
          for (const fg of [
            tokens['--m3e-primary'],
            color('--m3e-on-surface'),
            color('--m3e-on-surface-variant'),
          ]) {
            assert.ok(contrastRatio(fg, tokens[role]) >= 4.5, `${theme}/${seed}/${role}/${fg}`);
          }
        }
      }
    }
  } finally {
    await harness.close();
  }
});

test('冷启动回放合法 hex 令牌，拒绝额外 CSS 属性并在关闭后清理动态覆写', async () => {
  const harness = await createDomHarness();
  try {
    const { style } = harness.document.body;
    const storage = harness.window.localStorage;
    const settings = { ...DEFAULT_SETTINGS, m3eDynamicEnabled: true };
    const options = { theme: settings.theme, seed: DEFAULT_M3E_SEED, followCover: false };
    const tokens = generateM3eTokens(options.seed, options.theme);
    for (const theme of THEMES) style.setProperty(`--color-${theme}-bg`, '#123456');
    style.setProperty('--m3e-shape-md', '16px');

    replayM3eTokens(settings);
    cacheM3eTokens(options, tokens);
    applyM3eTokens(style);
    replayM3eTokens(settings);
    for (const [name, hex] of Object.entries(tokens))
      assert.equal(style.getPropertyValue(name), hex);

    const key = storage.key(0);
    assert.ok(key);
    storage.setItem(
      key,
      JSON.stringify({ ...options, tokens: { ...tokens, '--color-paper-bg': '#ffffff' } }),
    );
    replayM3eTokens(settings);
    assert.equal(style.getPropertyValue('--m3e-primary'), '');
    cacheM3eTokens(options, tokens);
    assert.equal(style.getPropertyValue('--m3e-primary'), tokens['--m3e-primary']);
    replayM3eTokens(DEFAULT_SETTINGS);
    cacheM3eTokens(options, tokens);
    assert.equal(storage.getItem(key), null);
    for (const name of Object.keys(tokens)) assert.equal(style.getPropertyValue(name), '');
    for (const theme of THEMES)
      assert.equal(style.getPropertyValue(`--color-${theme}-bg`), '#123456');
    assert.equal(style.getPropertyValue('--m3e-shape-md'), '16px');
  } finally {
    await harness.close();
  }
});

test('旧 ReaderSettings 可载入，非法种子色与远程 EPUB 封面回退', async () => {
  assert.deepEqual(parseSettings({ theme: 'sepia' }), { theme: 'sepia' });
  assert.equal(
    readerSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, m3eSeed: 'red' }).success,
    false,
  );
  assert.equal(
    readerSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, m3eFollowCover: 'true' }).success,
    false,
  );
  assert.deepEqual(generateM3eTokens('red', 'paper'), generateM3eTokens(DEFAULT_M3E_SEED, 'paper'));
  const { signal } = new AbortController();
  for (const url of [undefined, 'https://example.test/cover.png', 'file:///cover.png']) {
    assert.equal(await seedFromEpubCover(url, signal), DEFAULT_M3E_SEED);
  }
});
