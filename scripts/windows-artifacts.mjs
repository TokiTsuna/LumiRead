import { execFileSync } from 'node:child_process';

/** @param {{ artifactPaths: string[] }} buildResult */
export function afterAllArtifactBuild({ artifactPaths }) {
  if (process.platform !== 'win32') return [];

  for (const artifact of artifactPaths) {
    if (!/\.exe$/i.test(artifact)) continue;

    // A workspace can carry an inherited Low label. Distributed executables
    // must run at the user's normal integrity level to write to their TEMP.
    execFileSync('icacls.exe', [artifact, '/setintegritylevel', 'M'], {
      windowsHide: true,
      stdio: 'pipe',
    });
    console.info(`Windows artifact integrity normalized: ${artifact}`);
  }
  return [];
}
