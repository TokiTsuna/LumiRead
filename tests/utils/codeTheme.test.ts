import test from 'node:test';
import assert from 'node:assert/strict';
import type { ThemeMode } from '../../src/types/reader';

test('codeThemeForTheme 浅色主题用 github，暗色主题用 github-dark', async () => {
  const { codeThemeForTheme } = await import('../../src/utils/codeTheme.ts');

  assert.equal(codeThemeForTheme('paper'), 'github');
  assert.equal(codeThemeForTheme('sepia'), 'github');
  assert.equal(codeThemeForTheme('dark'), 'github-dark');
  assert.equal(codeThemeForTheme('forest'), 'github-dark');
  assert.equal(codeThemeForTheme('amber'), 'github-dark');
});

test('codeThemeForTheme 对未知主题按暗色兜底为 github-dark', async () => {
  const { codeThemeForTheme } = await import('../../src/utils/codeTheme.ts');

  assert.equal(codeThemeForTheme('unknown' as ThemeMode), 'github-dark');
});
