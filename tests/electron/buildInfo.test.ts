import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveBuildInfo } from '../../electron/buildInfo';

const commitSha = '0123456789abcdef'.repeat(2) + '01234567';
const meta = {
  appVersion: '1.4.0-beta.3',
  codename: 'Saga',
  commitSha,
  branch: 'EXP',
  buildTime: '2026-12-02T08:00:00Z',
  dbSchemaVersion: 3,
  backupSchemaVersion: 1,
  repo: 'TokiTsuna/LumiRead',
} as const;
const winRuntime = {
  isPackaged: true,
  electronVersion: '42.0.0',
  platform: 'win32',
  arch: 'x64',
  executablePath: 'C:\\Apps\\LumiRead\\LumiRead.exe',
  portableRoot: null,
  fileExists: (file: string) => file === 'C:\\Apps\\LumiRead\\Uninstall LumiRead.exe',
  isDirectoryWritable: (dir: string) => dir === 'C:\\Apps\\LumiRead',
};

test('reports injected build metadata and disables updates for an unpackaged build', () => {
  const info = resolveBuildInfo(meta, { ...winRuntime, isPackaged: false });
  assert.equal(info.distributionKind, 'dev');
  assert.equal(info.canCheckAndDownload, false);
  assert.equal(info.installMode, 'manual-reveal');
  assert.equal(info.shortSha, '01234567');
  assert.deepEqual({ ...info, ...meta }, info);
  assert.equal(info.electronVersion, '42.0.0');
  assert.ok(info.selfUpdateDisabledReason);
});

test('writable NSIS installs can restart and read-only NSIS installs open the installer', () => {
  const writable = resolveBuildInfo(meta, winRuntime);
  assert.equal(writable.distributionKind, 'nsis');
  assert.equal(writable.canCheckAndDownload, true);
  assert.equal(writable.installMode, 'restart-now');
  const readOnly = resolveBuildInfo(meta, { ...winRuntime, isDirectoryWritable: () => false });
  assert.equal(readOnly.distributionKind, 'nsis');
  assert.equal(readOnly.canCheckAndDownload, true);
  assert.equal(readOnly.installMode, 'open-installer');
});

test('portable wrapper and unwrapped Windows copies download for manual replacement', () => {
  for (const runtime of [
    { ...winRuntime, portableRoot: 'D:\\Portable' },
    { ...winRuntime, fileExists: () => false },
  ]) {
    const info = resolveBuildInfo(meta, runtime);
    assert.equal(info.distributionKind, 'portable');
    assert.equal(info.canCheckAndDownload, true);
    assert.equal(info.installMode, 'manual-reveal');
  }
});

test('allows a writable portable wrapper with a known launcher to swap on restart', () => {
  const portableLauncher = 'D:\\Portable\\LumiRead-Portable.exe';
  const info = resolveBuildInfo(meta, {
    ...winRuntime,
    portableRoot: 'D:\\Portable',
    portableLauncher,
    fileExists: file => file === portableLauncher,
    isDirectoryWritable: dir => dir === 'D:\\Portable',
  });
  assert.equal(info.distributionKind, 'portable');
  assert.equal(info.installMode, 'restart-now');
});

test('macOS distinguishes mounted or translocated apps from installed copies', () => {
  const macRuntime = { ...winRuntime, platform: 'darwin', arch: 'arm64' };
  for (const mount of ['/Volumes/LumiRead', '/private/var/folders/path/AppTranslocation/id/d']) {
    const info = resolveBuildInfo(meta, {
      ...macRuntime,
      executablePath: `${mount}/LumiRead.app/Contents/MacOS/LumiRead`,
    });
    assert.equal(info.distributionKind, 'mac-dmg');
    assert.equal(info.canCheckAndDownload, true);
    assert.equal(info.installMode, 'manual-dmg');
  }

  const installed = {
    ...macRuntime,
    executablePath: '/Applications/LumiRead.app/Contents/MacOS/LumiRead',
  };
  const writable = resolveBuildInfo(meta, {
    ...installed,
    isDirectoryWritable: dir => dir === '/Applications',
  });
  assert.equal(writable.distributionKind, 'mac-zip');
  assert.equal(writable.canCheckAndDownload, true);
  assert.equal(writable.installMode, 'restart-now');
  const readOnly = resolveBuildInfo(meta, { ...installed, isDirectoryWritable: () => false });
  assert.equal(readOnly.distributionKind, 'mac-zip');
  assert.equal(readOnly.canCheckAndDownload, true);
  assert.equal(readOnly.installMode, 'manual-dmg');
});
