import type { BuildInfo, UpdaterConfig } from '../../shared/updateContract';
import type { UpdateCandidate } from '@/types/updater';

export const updaterConfig: UpdaterConfig = {
  branch: null,
  autoCheckOnLaunch: false,
  checkIntervalHours: 24,
  mirrorBaseUrl: null,
  mirrorMode: 'direct',
  skippedCommitSha: null,
  hasGitHubToken: false,
  lastCheckedAt: null,
};

export const buildInfo: BuildInfo = {
  appVersion: '1.4.0',
  codename: 'Saga',
  branch: 'main',
  commitSha: 'a'.repeat(40),
  shortSha: 'aaaaaaaa',
  buildTime: '2026-12-02T00:00:00Z',
  repo: 'TokiTsuna/LumiRead',
  electronVersion: '43',
  platform: 'win32',
  arch: 'x64',
  distributionKind: 'nsis',
  canCheckAndDownload: true,
  installMode: 'restart-now',
  dbSchemaVersion: 3,
  backupSchemaVersion: 1,
};

export function makeCandidate(branch = 'main', schemaDowngradeRequired = false): UpdateCandidate {
  return {
    status: branch === 'main' ? 'update-available' : 'branch-switch',
    target: {
      ...buildInfo,
      branch,
      slug: branch.toLowerCase(),
      tier: branch === 'main' ? 'stable' : branch === 'EXP' ? 'experimental' : 'dev',
      commitSha: 'b'.repeat(40),
      shortSha: 'bbbbbbbb',
      asset: {
        platform: 'win32',
        arch: 'x64',
        kind: 'nsis',
        relativePath: 'setup.exe',
        sha512: 'a'.repeat(128),
        size: 100,
      },
    },
    schemaDowngradeRequired,
    changelogSource: 'manifest-recent',
    changelog: [],
  };
}
