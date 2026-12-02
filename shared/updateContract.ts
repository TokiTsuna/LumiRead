export const UPDATE_REPOSITORY = 'TokiTsuna/LumiRead';
export const UPDATE_DOCUMENT_VERSION = 1;

export type DistributionKind = 'nsis' | 'portable' | 'mac-dmg' | 'mac-zip' | 'dev';
export type UpdateInstallMode = 'restart-now' | 'open-installer' | 'manual-dmg' | 'manual-reveal';
export type UpdateBranchTier = 'stable' | 'dev' | 'experimental' | 'other';
export type MirrorMode = 'direct' | 'hybrid-assets-only' | 'full-mirror';

export interface BuildInfo {
  appVersion: string;
  codename: string;
  commitSha: string;
  shortSha: string;
  branch: string;
  buildTime: string;
  repo: typeof UPDATE_REPOSITORY;
  electronVersion: string;
  platform: string;
  arch: string;
  distributionKind: DistributionKind;
  canCheckAndDownload: boolean;
  installMode: UpdateInstallMode;
  selfUpdateDisabledReason?: string;
  dbSchemaVersion: number;
  backupSchemaVersion: number;
}

export interface UpdaterConfig {
  branch: string | null;
  autoCheckOnLaunch: boolean;
  checkIntervalHours: 6 | 24 | 168;
  mirrorBaseUrl: string | null;
  mirrorMode: MirrorMode;
  skippedCommitSha: string | null;
  hasGitHubToken: boolean;
  lastCheckedAt: string | null;
}

export type UpdaterConfigPatch = Partial<Omit<UpdaterConfig, 'hasGitHubToken' | 'lastCheckedAt'>>;

export interface UpdateCheckOptions {
  forceRefresh?: boolean;
  branch?: string;
  background?: boolean;
  localDbVersion?: number;
}

export interface UpdateInstallOptions {
  rollback?: boolean;
  skipBackup?: boolean;
  localDbVersion?: number;
}

export type UpdateErrorCode =
  | 'network'
  | 'signature-invalid'
  | 'invalid-metadata'
  | 'invalid-url'
  | 'insufficient-space'
  | 'integrity'
  | 'cancelled'
  | 'storage'
  | 'install';

interface UpdateFailure {
  status: 'error';
  code?: UpdateErrorCode;
  message: string;
  retryable?: boolean;
}

interface UpdateChannel {
  branch: string;
  slug: string;
  tier: UpdateBranchTier;
}

export interface ChannelsIndex {
  schemaVersion: typeof UPDATE_DOCUMENT_VERSION;
  repo: typeof UPDATE_REPOSITORY;
  generatedAt: string;
  branches: UpdateBranchSummary[];
}

export type UpdateBranchSummary = UpdateChannel &
  (
    | {
        latestCommitSha: string;
        publishedAt: string;
        manifestSha512: string;
        ciBuild?: UpdateCiBuildInfo;
      }
    | {
        latestCommitSha?: never;
        publishedAt?: never;
        manifestSha512?: never;
        ciBuild: UpdateCiBuildInfo;
      }
  );

export interface ChannelManifest extends UpdateChannel {
  schemaVersion: typeof UPDATE_DOCUMENT_VERSION;
  repo: typeof UPDATE_REPOSITORY;
  commitSha: string;
  shortSha: string;
  appVersion: string;
  codename: string;
  buildTime: string;
  dbSchemaVersion: number;
  backupSchemaVersion: number;
  assets: UpdateAssetInfo[];
  recentCommits: UpdateCommitEntry[];
}

interface UpdateAssetFile {
  relativePath: string;
  sha512: string;
  size: number;
}

export type UpdateAssetInfo = UpdateAssetFile &
  (
    | { platform: 'win32'; arch: 'x64'; kind: 'nsis' | 'portable' }
    | { platform: 'darwin'; arch: 'arm64' | 'x64'; kind: 'mac-dmg' | 'mac-zip' }
  );

export interface UpdateCommitEntry {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  committedAt: string;
  url: string;
}

export interface UpdateCiBuildInfo {
  status: 'building' | 'failed';
  headSha: string;
  shortHeadSha: string;
  runUrl?: string;
  startedAt?: string;
}

export interface UpdateTargetInfo extends UpdateChannel {
  commitSha: string;
  shortSha: string;
  appVersion: string;
  codename: string;
  buildTime: string;
  dbSchemaVersion: number;
  backupSchemaVersion: number;
  asset: UpdateAssetInfo;
}

interface UpdateChangeDetails {
  target: UpdateTargetInfo;
  ciBuild?: UpdateCiBuildInfo;
  changelog: UpdateCommitEntry[];
  changelogSource: 'manifest-slice' | 'github-compare' | 'manifest-recent';
  compareUrl?: string;
  schemaDowngradeRequired: boolean;
}

export type UpdateCheckResult =
  | { status: 'up-to-date'; ciBuild?: UpdateCiBuildInfo }
  | ({ status: 'update-available' } & UpdateChangeDetails)
  | ({ status: 'branch-switch'; zeroDownload?: boolean } & UpdateChangeDetails)
  | { status: 'channel-deleted'; branch: string; fallbackBranch: 'main' }
  | { status: 'unsupported'; reason: string }
  | UpdateFailure;

export interface UpdateDownloadProgress {
  receivedBytes: number;
  totalBytes: number;
  bytesPerSecond: number;
}

export type UpdateStateSnapshot =
  | { status: 'idle' | 'checking' }
  | { status: 'checked'; result: UpdateCheckResult }
  | { status: 'downloading'; target: UpdateTargetInfo; progress: UpdateDownloadProgress }
  | { status: 'staged' | 'verifying' | 'extracting' | 'installing'; target: UpdateTargetInfo }
  | UpdateFailure;

export type PreUpdateBackupResult =
  | { ok: true; fileName: string }
  | { ok: false; message: string; code?: 'too-large' | 'write-failed' };

export interface PostUpdateNotice {
  status: 'succeeded' | 'crash-loop-detected' | 'rolled-back';
  rollbackAvailable?: boolean;
  previousBuild: BuildInfo;
  currentBuild: BuildInfo;
  pendingBackup: { fileName: string; createdAt: string } | null;
}
