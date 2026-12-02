import { z } from 'zod';

export const READING_STATS_KEY = 'lumiread:reading-stats';
const READING_STATS_CHANGED = 'lumiread:reading-stats-changed';
const BOOK_TIME_PREFIX = 'lumiread:reading-time:';
const DAYS_RETAINED = 365;
const HEATMAP_DAYS = 12 * 7;
const secondsSchema = z.number().nonnegative();
const dateSchema = z.iso.date();
const storedStatsSchema = z.record(z.string(), z.unknown());
const bookTimes = new Map<string, number>();

type StatsStorage = Pick<Storage, 'getItem' | 'setItem'>;
type ReadingStats = Readonly<Record<string, number>>;

function dayStart(date: Date, offset = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

function localDateKey(date: Date): string {
  return [
    date.getFullYear().toString().padStart(4, '0'),
    (date.getMonth() + 1).toString().padStart(2, '0'),
    date.getDate().toString().padStart(2, '0'),
  ].join('-');
}

export function loadReadingStats(now = new Date(), storage?: StatsStorage): ReadingStats {
  const stats: Record<string, number> = {};
  try {
    const raw = (storage ?? window.localStorage).getItem(READING_STATS_KEY);
    const data: unknown = JSON.parse(raw ?? '{}');
    const entries = storedStatsSchema.safeParse(data).data;
    const oldest = localDateKey(dayStart(now, 1 - DAYS_RETAINED));
    const today = localDateKey(now);
    for (const [date, seconds] of Object.entries(entries ?? {})) {
      if (date < oldest || date > today || !dateSchema.safeParse(date).success) continue;
      const parsed = secondsSchema.safeParse(seconds);
      if (parsed.success) stats[date] = parsed.data;
    }
  } catch (error) {
    console.warn('LumiRead reading stats: failed to load daily totals', error);
  }
  return stats;
}

/** Use local midnight boundaries, including when a DST transition changes the day length. */
export function recordReadingTime(startMs: number, endMs: number, storage?: StatsStorage): void {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return;
  const now = new Date(endMs);
  if (!Number.isFinite(now.getTime())) return;
  const stats = { ...loadReadingStats(now, storage) };
  let cursor = Math.max(startMs, dayStart(now, 1 - DAYS_RETAINED).getTime());
  while (cursor < endMs) {
    const date = new Date(cursor);
    const end = Math.min(endMs, dayStart(date, 1).getTime());
    const key = localDateKey(date);
    stats[key] = (Math.round((stats[key] ?? 0) * 1000) + (end - cursor)) / 1000;
    cursor = end;
  }
  try {
    (storage ?? window.localStorage).setItem(READING_STATS_KEY, JSON.stringify(stats));
    if (!storage) window.dispatchEvent(new window.Event(READING_STATS_CHANGED));
  } catch (error) {
    console.warn('LumiRead reading stats: failed to save daily totals', error);
  }
}

export function subscribeReadingStats(onChange: () => void): () => void {
  window.addEventListener(READING_STATS_CHANGED, onChange);
  return () => window.removeEventListener(READING_STATS_CHANGED, onChange);
}

export function getReadingInsights(stats: ReadingStats, now = new Date()) {
  const days = Array.from({ length: HEATMAP_DAYS }, (_, index) => {
    const date = localDateKey(dayStart(now, index - HEATMAP_DAYS + 1));
    return { date, seconds: stats[date] ?? 0 };
  });
  let offset = (stats[localDateKey(now)] ?? 0) > 0 ? 0 : -1;
  let currentStreak = 0;
  while (currentStreak < DAYS_RETAINED && (stats[localDateKey(dayStart(now, offset))] ?? 0) > 0) {
    currentStreak++;
    offset--;
  }
  return {
    days,
    currentStreak,
    totalSeconds: days.reduce((total, day) => total + day.seconds, 0),
  };
}

/** An absolute total makes the next metadata write idempotent after a crash or retry. */
export function getPendingBookReadingSeconds(bookId: string): number {
  let stored = 0;
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(BOOK_TIME_PREFIX + bookId);
      if (raw !== null) stored = secondsSchema.safeParse(Number(raw)).data ?? 0;
    } catch (error) {
      console.warn('LumiRead reading stats: failed to load book total', error);
    }
  }
  return Math.max(bookTimes.get(bookId) ?? 0, stored);
}

export function accumulateBookReadingTime(
  bookId: string,
  baselineSeconds: number,
  seconds: number,
): void {
  const total = Math.max(baselineSeconds, getPendingBookReadingSeconds(bookId)) + seconds;
  try {
    window.localStorage.setItem(BOOK_TIME_PREFIX + bookId, String(total));
    bookTimes.delete(bookId);
  } catch (error) {
    bookTimes.set(bookId, total);
    console.warn('LumiRead reading stats: failed to stage book total', error);
  }
}

export function clearBookReadingTime(bookId: string): void {
  bookTimes.delete(bookId);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(BOOK_TIME_PREFIX + bookId);
  } catch (error) {
    console.warn('LumiRead reading stats: failed to clear book total', error);
  }
}

export function clearAllBookReadingTimes(): void {
  bookTimes.clear();
  if (typeof window === 'undefined') return;
  try {
    const storage = window.localStorage;
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key?.startsWith(BOOK_TIME_PREFIX)) storage.removeItem(key);
    }
  } catch (error) {
    console.warn('LumiRead reading stats: failed to clear book totals', error);
  }
}
