import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolvePortableUserDataDir } from '../../electron/portableMode';

test('便携启动器目录优先，标记文件支持解包后的可执行文件', t => {
  const execDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumiread-portable-'));
  t.after(() => fs.rmSync(execDir, { recursive: true, force: true }));
  const launcherDir = path.join(execDir, 'launcher');
  const probeWritable = t.mock.fn(() => true);
  assert.equal(resolvePortableUserDataDir({ env: {}, execDir, probeWritable }), null);
  assert.equal(probeWritable.mock.callCount(), 0);

  fs.writeFileSync(path.join(execDir, 'lumiread-portable.flag'), '');
  assert.equal(
    resolvePortableUserDataDir({ env: {}, execDir, probeWritable }),
    path.join(execDir, 'LumiRead-Data'),
  );
  assert.equal(
    resolvePortableUserDataDir({
      env: { PORTABLE_EXECUTABLE_DIR: launcherDir },
      execDir,
      probeWritable,
    }),
    path.join(launcherDir, 'LumiRead-Data'),
  );
  assert.deepEqual(
    probeWritable.mock.calls.map(call => call.arguments),
    [[path.join(execDir, 'LumiRead-Data')], [path.join(launcherDir, 'LumiRead-Data')]],
  );
});

test('只读或无法探测的便携数据目录回退到系统路径', () => {
  const execDir = os.tmpdir();
  const env = { PORTABLE_EXECUTABLE_DIR: execDir };
  assert.equal(resolvePortableUserDataDir({ env, execDir, probeWritable: () => false }), null);
  assert.equal(
    resolvePortableUserDataDir({
      env,
      execDir,
      probeWritable() {
        throw new Error('EROFS');
      },
    }),
    null,
  );
  assert.equal(
    resolvePortableUserDataDir({
      env: { PORTABLE_EXECUTABLE_DIR: './relative' },
      execDir,
      hasPortableFlag: () => false,
      probeWritable: () => true,
    }),
    null,
  );
});
