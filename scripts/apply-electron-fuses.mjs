import assert from 'node:assert/strict';
import path from 'node:path';
import { statFile } from '@electron/asar';
import { flipFuses, FuseV1Options, FuseVersion, getCurrentFuseWire } from '@electron/fuses';

export default async function applyElectronFuses(context) {
  const { appOutDir, electronPlatformName, packager } = context;
  const name = packager.appInfo.productFilename;
  const mac = electronPlatformName === 'darwin' || electronPlatformName === 'mas';
  const binary = path.join(
    appOutDir,
    mac
      ? `${name}.app`
      : electronPlatformName === 'win32'
        ? `${name}.exe`
        : packager.executableName,
  );
  const archive = path.join(
    mac ? path.join(binary, 'Contents', 'Resources') : path.join(appOutDir, 'resources'),
    'app.asar',
  );
  for (const file of [
    'dist/index.html',
    'dist-electron/main.js',
    'dist-electron/preload.cjs',
    'build/icon.png',
    'build/icon.ico',
  ]) {
    assert.ok(statFile(archive, file).size > 0, `Missing packaged file: ${file}`);
  }

  const settings = {
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  };
  await flipFuses(binary, { version: FuseVersion.V1, ...settings });
  const wire = await getCurrentFuseWire(binary);
  for (const [option, enabled] of Object.entries(settings)) {
    assert.equal(wire[option], enabled ? 49 : 48, FuseV1Options[option]);
  }
  console.info('Verified app.asar contents and Electron fuses');
}
