import path from 'node:path';
import type { BuildInfo } from '../shared/updateContract';

type BuildMetadata = Pick<
  BuildInfo,
  | 'appVersion'
  | 'codename'
  | 'commitSha'
  | 'branch'
  | 'buildTime'
  | 'repo'
  | 'dbSchemaVersion'
  | 'backupSchemaVersion'
>;

interface BuildRuntime {
  isPackaged: boolean;
  platform: string;
  arch: string;
  electronVersion: string;
  executablePath: string;
  portableRoot: string | null;
  portableLauncher?: string | null;
  fileExists: (file: string) => boolean;
  isDirectoryWritable: (dir: string) => boolean;
}

type Distribution = Pick<
  BuildInfo,
  'distributionKind' | 'installMode' | 'selfUpdateDisabledReason'
>;

declare const __LUMIREAD_BUILD_META__: BuildMetadata;

export function getInjectedBuildMetadata(): BuildMetadata {
  return __LUMIREAD_BUILD_META__;
}

function classifyDistribution(runtime: BuildRuntime): Distribution {
  if (!runtime.isPackaged) {
    return {
      distributionKind: 'dev',
      installMode: 'manual-reveal',
      selfUpdateDisabledReason: 'development-build',
    };
  }
  if (runtime.platform === 'win32' && runtime.arch === 'x64') {
    const installDir = path.win32.dirname(runtime.executablePath);
    if (
      runtime.portableRoot !== null ||
      !runtime.fileExists(path.win32.join(installDir, 'Uninstall LumiRead.exe'))
    ) {
      const launcher = runtime.portableLauncher;
      const canSwap =
        launcher &&
        runtime.fileExists(launcher) &&
        runtime.isDirectoryWritable(path.win32.dirname(launcher));
      return {
        distributionKind: 'portable',
        installMode: canSwap ? 'restart-now' : 'manual-reveal',
      };
    }
    return {
      distributionKind: 'nsis',
      installMode: runtime.isDirectoryWritable(installDir) ? 'restart-now' : 'open-installer',
    };
  }
  if (runtime.platform === 'darwin' && (runtime.arch === 'x64' || runtime.arch === 'arm64')) {
    const executable = runtime.executablePath;
    if (executable.startsWith('/Volumes/') || executable.includes('/AppTranslocation/')) {
      return { distributionKind: 'mac-dmg', installMode: 'manual-dmg' };
    }
    const bundle = getMacAppBundle(executable);
    const writable =
      bundle !== undefined && runtime.isDirectoryWritable(path.posix.dirname(bundle));
    return { distributionKind: 'mac-zip', installMode: writable ? 'restart-now' : 'manual-dmg' };
  }
  return {
    distributionKind: 'dev',
    installMode: 'manual-reveal',
    selfUpdateDisabledReason: 'unsupported-platform',
  };
}

export function getMacAppBundle(executable: string): string | undefined {
  return /^(.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(executable)?.[1];
}

export function resolveBuildInfo(meta: BuildMetadata, runtime: BuildRuntime): BuildInfo {
  const { arch, electronVersion, platform } = runtime;
  const distribution = classifyDistribution(runtime);
  const disabledReason =
    distribution.selfUpdateDisabledReason ?? (meta.commitSha ? undefined : 'missing-build-commit');
  return {
    ...meta,
    ...distribution,
    shortSha: meta.commitSha.slice(0, 8),
    arch,
    electronVersion,
    platform,
    canCheckAndDownload: disabledReason === undefined,
    ...(disabledReason && { selfUpdateDisabledReason: disabledReason }),
  };
}
