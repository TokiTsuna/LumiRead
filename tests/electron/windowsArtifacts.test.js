import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { afterAllArtifactBuild } from '../../scripts/windows-artifacts.mjs';

function mandatoryLabel(file) {
  // Query only the mandatory label; reading the audit SACL would require elevation.
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class ArtifactLabel {
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
  public static extern uint GetNamedSecurityInfoW(string path, int type, uint info,
    IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl, out IntPtr descriptor);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(
    IntPtr descriptor, uint revision, uint info, out IntPtr text, out uint length);
  [DllImport("kernel32.dll")]
  public static extern IntPtr LocalFree(IntPtr pointer);
}
'@
$descriptor = [IntPtr]::Zero
$text = [IntPtr]::Zero
try {
  $status = [ArtifactLabel]::GetNamedSecurityInfoW($env:LUMIREAD_TEST_ARTIFACT, 1, 16,
    [IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero, [ref]$descriptor)
  if ($status -ne 0) { throw "GetNamedSecurityInfo failed: $status" }
  $length = [uint32]0
  if (-not [ArtifactLabel]::ConvertSecurityDescriptorToStringSecurityDescriptorW(
    $descriptor, 1, 16, [ref]$text, [ref]$length)) { throw 'Cannot read mandatory label' }
  [Runtime.InteropServices.Marshal]::PtrToStringUni($text)
} finally {
  if ($text -ne [IntPtr]::Zero) { [void][ArtifactLabel]::LocalFree($text) }
  if ($descriptor -ne [IntPtr]::Zero) { [void][ArtifactLabel]::LocalFree($descriptor) }
}
`;
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, LUMIREAD_TEST_ARTIFACT: file },
  }).trim();
}

test(
  'Windows 安装产物恢复普通用户完整性，不改写内容或其他产物',
  {
    skip: process.platform !== 'win32',
  },
  () => {
    const directory = mkdtempSync(join(tmpdir(), 'LumiRead-artifact-'));
    try {
      const installer = join(directory, 'LumiRead 安装包.exe');
      const portable = join(directory, 'LumiRead-Portable.EXE');
      const blockmap = join(directory, 'LumiRead.exe.blockmap');
      for (const file of [installer, portable, blockmap]) {
        writeFileSync(file, 'unchanged artifact bytes');
        execFileSync('icacls.exe', [file, '/setintegritylevel', 'L'], { windowsHide: true });
      }
      assert.match(mandatoryLabel(installer), /;;;LW\)/, '前提：产物带有低完整性标签');

      assert.deepEqual(
        afterAllArtifactBuild({ artifactPaths: [installer, portable, blockmap] }),
        [],
      );

      assert.match(mandatoryLabel(installer), /;;;ME\)/, '安装包应以普通用户完整性启动');
      assert.match(mandatoryLabel(portable), /;;;ME\)/, '便携版产物也应修正标签');
      assert.match(mandatoryLabel(blockmap), /;;;LW\)/, '非 EXE 产物不应修改标签');
      for (const file of [installer, portable, blockmap]) {
        assert.equal(readFileSync(file, 'utf8'), 'unchanged artifact bytes');
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test(
  'Windows 安装产物标签修复失败时阻止构建成功',
  {
    skip: process.platform !== 'win32',
  },
  () => {
    const directory = mkdtempSync(join(tmpdir(), 'LumiRead-missing-artifact-'));
    try {
      assert.throws(() =>
        afterAllArtifactBuild({ artifactPaths: [join(directory, 'missing.exe')] }),
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
