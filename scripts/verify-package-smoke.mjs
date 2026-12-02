#!/usr/bin/env node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { listPackage } from '@electron/asar';
import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses';

const platform = process.argv[2] ?? process.env.TARGET_PLATFORM;
let binaryPaths;
if (platform === 'linux') {
  binaryPaths = [path.resolve('release/linux-unpacked/lumiread')];
} else if (platform === 'win') {
  binaryPaths = [path.resolve('release/win-unpacked/LumiRead.exe')];
} else if (platform === 'mac') {
  binaryPaths = fs
    .readdirSync('release', { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith('mac'))
    .map(entry => path.resolve('release', entry.name, 'LumiRead.app'));
  assert.ok(binaryPaths.length > 0, 'Expected mac unpacked directories in release/');
} else {
  throw new Error(`Unsupported target platform: ${String(platform)}`);
}

function verifyMacDocumentIcons(binaryPath) {
  const contents = path.join(binaryPath, 'Contents');
  const plist = path.join(contents, 'Info.plist');
  const documentTypes = JSON.parse(
    execFileSync('plutil', ['-extract', 'CFBundleDocumentTypes', 'json', '-o', '-', plist], {
      encoding: 'utf8',
    }),
  );
  const icons = new Map(
    documentTypes.flatMap(({ CFBundleTypeExtensions, CFBundleTypeIconFile }) =>
      CFBundleTypeExtensions.map(ext => [ext, CFBundleTypeIconFile]),
    ),
  );
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const { ext, icon } of pkg.build.mac.fileAssociations) {
    const expected = `${path.basename(icon, '.png')}.icns`;
    assert.equal(icons.get(ext), expected, `Document icon for .${ext}`);
    const resource = fs.readFileSync(path.join(contents, 'Resources', expected));
    assert.equal(resource.toString('ascii', 0, 4), 'icns', expected);
    assert.equal(resource.readUInt32BE(4), resource.length, expected);
  }
}

for (const binaryPath of binaryPaths) {
  const asarPath =
    platform === 'mac'
      ? path.join(binaryPath, 'Contents', 'Resources', 'app.asar')
      : path.join(path.dirname(binaryPath), 'resources', 'app.asar');
  assert.ok(fs.existsSync(binaryPath), `Packaged binary missing: ${binaryPath}`);
  assert.ok(fs.existsSync(asarPath), `app.asar missing: ${asarPath}`);
  if (platform === 'mac') verifyMacDocumentIcons(binaryPath);

  const entries = listPackage(asarPath);
  const leakedNodeModules = entries.filter(entry => /^[\\/]?node_modules([\\/]|$)/.test(entry));
  assert.deepEqual(leakedNodeModules, [], 'app.asar must not contain production node_modules');

  const wire = await getCurrentFuseWire(binaryPath);
  const expectedFuses = {
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  };
  for (const [option, enabled] of Object.entries(expectedFuses)) {
    assert.equal(wire[option], enabled ? 49 : 48, `Fuse mismatch: ${FuseV1Options[option]}`);
  }

  console.log(
    `package-smoke OK (${binaryPath}): ${entries.length} asar entries, 0 node_modules, fuses verified`,
  );
}
