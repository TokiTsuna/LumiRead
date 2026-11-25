import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadWindowState, saveWindowState } from '../../electron/windowState';

test('窗口状态持久化主题与最大化，并在拔掉副屏后将边界移回可见区域', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lumi-window-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'window-state.json');
  const primary = { x: 0, y: 0, width: 1600, height: 900 };
  const secondary = { x: -1920, y: -500, width: 1920, height: 1080 };
  const state = {
    bounds: { x: -1600, y: -320, width: 1200, height: 800 },
    maximized: true,
    backgroundColor: '#09090b',
  };
  saveWindowState(file, state);
  assert.deepEqual(loadWindowState(file, primary, [primary, secondary]), state);
  assert.deepEqual(loadWindowState(file, primary, [primary]), {
    ...state,
    bounds: { x: 200, y: 50, width: 1200, height: 800 },
  });
  await writeFile(file, '{invalid');
  assert.equal(loadWindowState(file, primary, [primary]).maximized, false);
});
