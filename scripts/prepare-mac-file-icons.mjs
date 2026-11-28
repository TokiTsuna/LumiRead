import assert from 'node:assert/strict';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

export default async function prepareMacFileIcons({ electronPlatformName, outDir, packager }) {
  if (electronPlatformName !== 'darwin' && electronPlatformName !== 'mas') return;

  const options = packager.platformSpecificBuildOptions;
  const associations = options.fileAssociations;
  if (!associations?.some(({ icon }) => icon?.endsWith('.png'))) return;

  const iconDir = path.resolve(outDir, '.file-association-icons');
  await mkdir(iconDir, { recursive: true });
  const converted = new Map();
  const documentTypes = new Map();
  for (const association of associations) {
    const { ext, ...metadata } = association;
    if (metadata.icon?.endsWith('.png')) {
      const png = metadata.icon;
      if (!converted.has(png)) {
        // electron-builder converts the app icon but copies document icons verbatim.
        // Save each conversion before the next one reuses its temporary icon.icns.
        const [result] = await packager.resolveIcon([png], [], 'icns');
        assert.ok(result, `Could not convert document icon: ${png}`);
        const icns = path.join(iconDir, `${path.basename(png, '.png')}.icns`);
        await copyFile(result.file, icns);
        converted.set(png, icns);
      }
      metadata.icon = converted.get(png);
    }

    // Aliases share one bundle resource and one CFBundleDocumentTypes entry.
    const key = JSON.stringify(metadata);
    if (!documentTypes.has(key)) documentTypes.set(key, { ...metadata, ext: [] });
    documentTypes.get(key).ext.push(...[ext].flat());
  }
  options.fileAssociations = [...documentTypes.values()];
}
