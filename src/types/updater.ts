import type {
  BuildInfo,
  PostUpdateNotice,
  UpdateBranchSummary,
  UpdateCheckResult,
  UpdateCiBuildInfo,
  UpdateDownloadProgress,
  UpdaterConfig,
} from '../../shared/updateContract';

export type UpdateMachineStatus =
  | 'unsupported'
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'branch-switch'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'ready'
  | 'installing'
  | 'channel-deleted'
  | 'error';

export type UpdateCandidate = Extract<
  UpdateCheckResult,
  { status: 'update-available' | 'branch-switch' }
>;

export type UpdateBackup =
  | { status: 'idle' | 'saving' | 'saved' }
  | { status: 'error'; code: 'too-large' | 'write-failed'; message: string };

export interface UpdateMachineState {
  status: UpdateMachineStatus;
  buildInfo?: BuildInfo;
  config?: UpdaterConfig;
  branches: UpdateBranchSummary[];
  branchesLoading: boolean;
  branchesError?: string;
  configError?: string;
  result?: UpdateCheckResult;
  candidate?: UpdateCandidate;
  ciBuild?: UpdateCiBuildInfo;
  progress?: UpdateDownloadProgress;
  postUpdateNotice?: PostUpdateNotice;
  confirmation?: 'download' | 'install';
  previewBranch?: string;
  backup: UpdateBackup;
  error?: string;
  snoozedCommitSha?: string;
}

export function hasNewUpdate(state: UpdateMachineState): boolean {
  const candidate = state.candidate;
  return (
    !!candidate &&
    !(candidate.status === 'branch-switch' && candidate.zeroDownload) &&
    !state.previewBranch &&
    state.status !== 'installing' &&
    state.status !== 'extracting' &&
    candidate.target.commitSha !== state.config?.skippedCommitSha
  );
}

export function shouldShowUpdateNotice(state: UpdateMachineState): boolean {
  return hasNewUpdate(state) && state.candidate?.target.commitSha !== state.snoozedCommitSha;
}
