import { isoDateSchema } from '@/schemas/reader';
import { DEFAULT_READING_SPEED_CPM } from '@/utils/readingTime';

const MS_PER_DAY = 86_400_000;
const QUOTA_BASELINE_PREFIX = 'lumiread:quota-baseline:';

export interface ReadingQuotaInput {
  currentProgress: number;
  targetFinishDate: string;
  totalWords?: number;
  readingSpeedCpm?: number;
  startOfDayProgress?: number;
  today?: Date | string;
}

export interface ReadingQuotaResult {
  targetFinishDate: string;
  daysRemaining: number;
  isOverdue: boolean;
  isTodayMet: boolean;
  isFinished: boolean;
  todayDeltaPercent: number;
  todayTargetPercent: number;
  todayMinutes?: number;
  todayWords?: number;
}

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

function roundPercent(value: number): number {
  return Math.round(value * 10) / 10;
}

export function getLocalIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysToIsoDate(days: number, from: Date = new Date()): string {
  const next = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  return getLocalIsoDate(next);
}

export function parseLocalIsoDate(iso: string): Date | null {
  const parsed = isoDateSchema.safeParse(iso);
  if (!parsed.success) return null;
  const [year, month, day] = parsed.data.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function calculateReadingQuota(input: ReadingQuotaInput): ReadingQuotaResult | null {
  const targetDate = parseLocalIsoDate(input.targetFinishDate);
  if (!targetDate) return null;

  const todayIso = typeof input.today === 'string' ? input.today : getLocalIsoDate(input.today);
  const todayDate = parseLocalIsoDate(todayIso);
  if (!todayDate) return null;

  const dayDiff = Math.round((targetDate.getTime() - todayDate.getTime()) / MS_PER_DAY);
  const daysRemaining = Math.max(1, dayDiff + 1);
  const progress = clampProgress(input.currentProgress);
  const isFinished = progress >= 100;
  const isOverdue = dayDiff < 0 && !isFinished;

  const baseline =
    input.startOfDayProgress !== undefined ? clampProgress(input.startOfDayProgress) : progress;

  let isTodayMet = false;
  let rawDelta = 0;
  let rawTarget = progress;

  if (isFinished) {
    isTodayMet = true;
    rawDelta = 0;
    rawTarget = 100;
  } else if (progress < baseline) {
    rawDelta = (100 - progress) / daysRemaining;
    rawTarget = Math.min(100, progress + rawDelta);
  } else {
    const plannedTarget = Math.min(100, baseline + (100 - baseline) / daysRemaining);
    if (input.startOfDayProgress !== undefined && progress >= plannedTarget - 0.05) {
      isTodayMet = true;
      rawDelta = 0;
      rawTarget = plannedTarget;
    } else {
      rawDelta = Math.max(0, plannedTarget - progress);
      rawTarget = plannedTarget;
    }
  }

  const todayDeltaPercent = roundPercent(rawDelta);
  const todayTargetPercent = roundPercent(rawTarget);
  const cpm =
    input.readingSpeedCpm && Number.isFinite(input.readingSpeedCpm) && input.readingSpeedCpm > 0
      ? input.readingSpeedCpm
      : DEFAULT_READING_SPEED_CPM;

  let todayWords: number | undefined;
  let todayMinutes: number | undefined;
  if (input.totalWords !== undefined && Number.isFinite(input.totalWords) && input.totalWords > 0) {
    todayWords = isTodayMet ? 0 : Math.ceil(input.totalWords * (rawDelta / 100));
    todayMinutes = isTodayMet ? 0 : Math.max(1, Math.ceil(todayWords / cpm));
  }

  return {
    targetFinishDate: input.targetFinishDate,
    daysRemaining,
    isOverdue,
    isTodayMet,
    isFinished,
    todayDeltaPercent,
    todayTargetPercent,
    ...(todayMinutes !== undefined ? { todayMinutes, todayWords } : {}),
  };
}

export function formatReadingQuotaLabel(quota: ReadingQuotaResult): string {
  if (quota.isTodayMet) return '今日达标 ✓';
  if (quota.todayMinutes !== undefined) {
    return `今日需读 ${quota.todayMinutes} 分钟（约 +${quota.todayDeltaPercent}% / 进度到 ${quota.todayTargetPercent}%）`;
  }
  return `今日目标 +${quota.todayDeltaPercent}%（进度到 ${quota.todayTargetPercent}%）`;
}

export function formatCompactReadingQuotaLabel(quota: ReadingQuotaResult): string {
  if (quota.isFinished) return '已读完';
  if (quota.isTodayMet) return '今日达标 ✓';
  if (quota.todayMinutes !== undefined) return `目标 ${quota.todayMinutes}m`;
  return `目标 +${quota.todayDeltaPercent}%`;
}

export function readDailyQuotaBaseline(
  bookId: string,
  date = getLocalIsoDate(),
): number | undefined {
  if (!bookId || typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(`${QUOTA_BASELINE_PREFIX}${bookId}`);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'date' in parsed &&
        'progress' in parsed &&
        parsed.date === date &&
        typeof parsed.progress === 'number' &&
        Number.isFinite(parsed.progress)
      ) {
        return clampProgress(parsed.progress);
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function readOrInitDailyQuotaBaseline(
  bookId: string,
  currentProgress: number,
  today: Date = new Date(),
): number {
  const progress = clampProgress(currentProgress);
  if (!bookId || typeof window === 'undefined') return progress;
  const date = getLocalIsoDate(today);
  const baseline = readDailyQuotaBaseline(bookId, date);
  if (baseline !== undefined) return baseline;
  try {
    window.localStorage.setItem(
      `${QUOTA_BASELINE_PREFIX}${bookId}`,
      JSON.stringify({ date, progress }),
    );
  } catch {
    return progress;
  }
  return progress;
}
