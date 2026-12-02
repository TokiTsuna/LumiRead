import { existsSync } from 'node:fs';
import path from 'node:path';

interface PortableLaunchOptions {
  env: NodeJS.ProcessEnv;
  execDir: string;
  hasPortableFlag?: (flagPath: string) => boolean;
}

interface PortableUserDataOptions extends PortableLaunchOptions {
  probeWritable: (dataDir: string) => boolean;
}

export function getPortableRoot({
  env,
  execDir,
  hasPortableFlag = existsSync,
}: PortableLaunchOptions): string | null {
  const launcherDir = env.PORTABLE_EXECUTABLE_DIR;
  if (launcherDir && path.isAbsolute(launcherDir)) return launcherDir;
  return hasPortableFlag(path.join(execDir, 'lumiread-portable.flag')) ? execDir : null;
}

export function getPortableLauncher(env: NodeJS.ProcessEnv, root: string | null): string | null {
  const launcher = env.PORTABLE_EXECUTABLE_FILE;
  if (!root || !launcher || !/^[a-z]:[\\/]/i.test(launcher) || !/\.exe$/i.test(launcher))
    return null;
  const relative = path.win32.relative(root, launcher);
  return relative && relative === path.win32.basename(launcher) && !relative.includes(':')
    ? path.win32.normalize(launcher)
    : null;
}

export function resolvePortableUserDataDir({
  probeWritable,
  ...launch
}: PortableUserDataOptions): string | null {
  const root = getPortableRoot(launch);
  if (!root) return null;
  const dataDir = path.join(root, 'LumiRead-Data');
  try {
    return probeWritable(dataDir) ? dataDir : null;
  } catch {
    return null;
  }
}
