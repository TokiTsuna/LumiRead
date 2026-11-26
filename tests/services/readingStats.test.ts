import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getReadingInsights,
  loadReadingStats,
  recordReadingTime,
  READING_STATS_KEY,
} from '@/services/readingStats';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

test('阅读统计按本地日期分割午夜时段，汇总最近 365 天并计算连续天数', () => {
  const storage = memoryStorage();
  storage.setItem(
    READING_STATS_KEY,
    JSON.stringify({
      '2025-01-01': 100,
      '2026-02-06': 10,
      '2026-02-07': 60,
      '2026-02-08': -15,
      '2026-02-30': 60,
    }),
  );
  const start = new Date(2026, 1, 7, 23, 59, 40);
  const end = new Date(2026, 1, 8, 0, 0, 20);
  recordReadingTime(start.getTime(), end.getTime(), storage);
  const days = loadReadingStats(end, storage);
  assert.deepEqual({ ...days }, { '2026-02-06': 10, '2026-02-07': 80, '2026-02-08': 20 });
  const insights = getReadingInsights(days, end);
  assert.equal(insights.days.length, 84);
  assert.equal(insights.currentStreak, 3);
  assert.equal(insights.days.at(-1)?.date, '2026-02-08');
  assert.equal(getReadingInsights(days, new Date(2026, 1, 9)).currentStreak, 3);
  assert.equal(getReadingInsights(days, new Date(2026, 1, 10)).currentStreak, 0);
});

test('无效的本地统计与 localStorage 配额耗尽均可安全恢复', () => {
  const storage = memoryStorage();
  storage.setItem(READING_STATS_KEY, '{broken');
  const date = new Date(2026, 1, 8, 12);
  assert.deepEqual({ ...loadReadingStats(date, storage) }, {});
  const fullStorage = {
    ...storage,
    setItem() {
      throw new DOMException('quota exceeded', 'QuotaExceededError');
    },
  };
  assert.doesNotThrow(() => recordReadingTime(date.getTime() - 1000, date.getTime(), fullStorage));
});
