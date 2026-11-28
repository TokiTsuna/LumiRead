import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { BottomBar } from '@/components/BottomBar';
import { useProgressSetter } from '@/hooks/useProgress';
import { bookMetadataSchema, isoDateSchema } from '@/schemas/reader';
import { StorageService } from '@/services/storage';
import type { BookMetadata } from '@/types/reader';
import {
  calculateReadingQuota,
  formatCompactReadingQuotaLabel,
  formatReadingQuotaLabel,
  getLocalIsoDate,
  readOrInitDailyQuotaBaseline,
} from '@/utils/readingQuota';
import { createAppHarness } from '../helpers/appHarness';
import { flushAsyncWork } from '../helpers/async';
import { libraryWriteQueue } from '@/utils/writeQueue';

test('bookMetadataSchema 校验丛书小数序号与合法 ISO 目标完成日期', () => {
  assert.equal(isoDateSchema.safeParse('2026-12-31').success, true);
  assert.equal(isoDateSchema.safeParse('2026-02-30').success, false);
  assert.equal(isoDateSchema.safeParse('2026/12/31').success, false);

  const valid = bookMetadataSchema.safeParse({
    id: 'b-1',
    title: '编译原理',
    format: 'epub',
    fileSize: 10,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 10,
    series: '计算机经典',
    seriesIndex: 2.5,
    targetFinishDate: '2026-12-31',
  });
  assert.equal(valid.success, true);

  assert.equal(
    bookMetadataSchema.safeParse({
      id: 'b-2',
      title: 'Test',
      format: 'epub',
      fileSize: 10,
      addedAt: 1,
      lastReadAt: 1,
      readingProgress: 10,
      seriesIndex: -1,
    }).success,
    false,
  );
  assert.equal(
    bookMetadataSchema.safeParse({
      id: 'b-3',
      title: 'Test',
      format: 'epub',
      fileSize: 10,
      addedAt: 1,
      lastReadAt: 1,
      readingProgress: 10,
      targetFinishDate: '2026-02-30',
    }).success,
    false,
  );
});

test('calculateReadingQuota 计算每日需读分钟/进度并在达标或落后时动态更新', () => {
  const initial = calculateReadingQuota({
    currentProgress: 20,
    targetFinishDate: '2026-12-01',
    today: '2026-11-28',
    totalWords: 60_000,
    readingSpeedCpm: 300,
    startOfDayProgress: 20,
  })!;
  assert.ok(initial);
  assert.equal(initial.daysRemaining, 4);
  assert.equal(initial.isTodayMet, false);
  assert.equal(initial.todayDeltaPercent, 20);
  assert.equal(initial.todayTargetPercent, 40);
  assert.equal(initial.todayMinutes, 40);
  assert.equal(formatReadingQuotaLabel(initial), '今日需读 40 分钟（约 +20% / 进度到 40%）');

  // 当天推进到目标 40% 以上 -> 达标
  const met = calculateReadingQuota({
    currentProgress: 42,
    targetFinishDate: '2026-12-01',
    today: '2026-11-28',
    totalWords: 60_000,
    readingSpeedCpm: 300,
    startOfDayProgress: 20,
  })!;
  assert.equal(met.isTodayMet, true);
  assert.equal(formatReadingQuotaLabel(met), '今日达标 ✓');

  // 隔天仅从 25% 起步（落后原计划 40%）：按剩余 3 天动态重算每日配额
  const behind = calculateReadingQuota({
    currentProgress: 25,
    targetFinishDate: '2026-12-01',
    today: '2026-11-29',
    totalWords: 60_000,
    readingSpeedCpm: 300,
    startOfDayProgress: 25,
  })!;
  assert.equal(behind.daysRemaining, 3);
  assert.equal(behind.todayDeltaPercent, 25);
  assert.equal(behind.todayTargetPercent, 50);
  assert.equal(behind.todayMinutes, 50);

  // 已逾期：收口为剩余 1 天并给出剩余全部配额
  const overdue = calculateReadingQuota({
    currentProgress: 80,
    targetFinishDate: '2026-11-27',
    today: '2026-11-28',
    totalWords: 30_000,
    readingSpeedCpm: 300,
    startOfDayProgress: 80,
  })!;
  assert.equal(overdue.isOverdue, true);
  assert.equal(overdue.daysRemaining, 1);
  assert.equal(overdue.todayTargetPercent, 100);
  assert.equal(overdue.todayMinutes, 20);
});

test('formatCompactReadingQuotaLabel 生成用于底栏的紧凑微标', () => {
  const inProgress = calculateReadingQuota({
    currentProgress: 20,
    targetFinishDate: '2026-12-01',
    today: '2026-11-28',
    totalWords: 60_000,
    readingSpeedCpm: 300,
    startOfDayProgress: 20,
  })!;
  assert.equal(formatCompactReadingQuotaLabel(inProgress), '目标 40m');

  const noWords = calculateReadingQuota({
    currentProgress: 20,
    targetFinishDate: '2026-12-01',
    today: '2026-11-28',
    startOfDayProgress: 20,
  })!;
  assert.equal(formatCompactReadingQuotaLabel(noWords), '目标 +20%');

  const met = calculateReadingQuota({
    currentProgress: 42,
    targetFinishDate: '2026-12-01',
    today: '2026-11-28',
    totalWords: 60_000,
    readingSpeedCpm: 300,
    startOfDayProgress: 20,
  })!;
  assert.equal(formatCompactReadingQuotaLabel(met), '今日达标 ✓');

  const finished = calculateReadingQuota({
    currentProgress: 100,
    targetFinishDate: '2026-12-01',
    today: '2026-11-28',
    totalWords: 60_000,
    readingSpeedCpm: 300,
    startOfDayProgress: 20,
  })!;
  assert.equal(formatCompactReadingQuotaLabel(finished), '已读完');
});

test('BottomBar 与 ReadingQuotaPopover 支持设定、达标徽标展示、持久化与清除目标完成日期', async () => {
  const app = await createAppHarness();
  const today = new Date();
  const threeDaysLater = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3);
  const targetIso = getLocalIsoDate(threeDaysLater);

  const book: BookMetadata = {
    id: 'quota-book-1',
    title: '配额测试书',
    format: 'markdown',
    fileSize: 200,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 20,
    wordCount: 60_000,
  };

  let setReadingProgress!: (progress: number) => void;
  function BottomBarHarness() {
    setReadingProgress = useProgressSetter();
    return createElement(BottomBar);
  }

  try {
    await StorageService.saveBook({ ...book, rawContent: '正文' });
    await app.render(createElement(BottomBarHarness));
    await app.run(async () => {
      app.reader.setCurrentBook(book);
      await flushAsyncWork();
    });

    const trigger = app.container.querySelector<HTMLButtonElement>(
      'button[aria-label="设定目标完成日期"]',
    )!;
    assert.ok(trigger);
    assert.equal(trigger.dataset.quotaBadge, 'unset');
    assert.equal(trigger.textContent?.trim(), '');
    assert.equal(app.container.querySelector('[style]'), null, 'BottomBar 不得包含内联样式');

    // 打开弹框并设定 4 天后目标（含今日共 4 天）
    await app.run(() => trigger.click());
    const dialog = app.document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    assert.ok(dialog);
    const dateInput = dialog.querySelector<HTMLInputElement>('input[type="date"]')!;
    const setValue = Object.getOwnPropertyDescriptor(
      app.window.HTMLInputElement.prototype,
      'value',
    )?.set;
    await app.run(() => {
      setValue?.call(dateInput, targetIso);
      dateInput.dispatchEvent(new app.window.Event('input', { bubbles: true }));
      dateInput.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    });
    await app.run(async () => {
      dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
      await libraryWriteQueue.flushBarrier();
      await flushAsyncWork();
    });

    const storedAfterSave = await StorageService.getBookMeta(book.id);
    assert.equal(storedAfterSave?.targetFinishDate, targetIso, '目标日期必须经 saveBookMeta 落库');
    assert.equal(app.container.querySelector('[data-quota-badge="pending"]') !== null, true);
    assert.equal(trigger.textContent?.trim(), '目标 40m');
    assert.match(
      trigger.getAttribute('aria-label') ?? '',
      /今日需读 40 分钟（约 \+20% \/ 进度到 40%）/,
    );
    assert.match(trigger.getAttribute('title') ?? '', /今日需读 40 分钟（约 \+20% \/ 进度到 40%）/);
    assert.equal(app.container.querySelector('[style]'), null);

    // 重新打开 ReadingQuotaPopover 验证完整详细文案与零内联样式（关闭后）
    await app.run(() => trigger.click());
    const detailDialog = app.document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    assert.ok(detailDialog);
    assert.match(detailDialog.textContent ?? '', /今日需读 40 分钟（约 \+20% \/ 进度到 40%）/);
    await app.run(() => {
      detailDialog.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!.click();
    });
    assert.equal(app.container.querySelector('[style]'), null);

    // 推进阅读进度至 45%（高于今日基线 20% 下的目标 40%）-> 显示今日达标 ✓
    assert.equal(readOrInitDailyQuotaBaseline(book.id, 20), 20);
    await app.run(async () => {
      setReadingProgress(45);
      await flushAsyncWork();
    });
    assert.equal(app.container.querySelector('[data-quota-badge="met"]') !== null, true);
    assert.match(trigger.textContent ?? '', /今日达标 ✓/);

    // 打开弹框清除目标
    await app.run(() => trigger.click());
    const clearBtn = Array.from(
      app.document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ).find(button => button.textContent?.includes('清除目标'))!;
    assert.ok(clearBtn);
    await app.run(async () => {
      clearBtn.click();
      await libraryWriteQueue.flushBarrier();
      await flushAsyncWork();
    });

    const storedAfterClear = await StorageService.getBookMeta(book.id);
    assert.equal(storedAfterClear?.targetFinishDate, undefined);
    assert.equal(app.container.querySelector('[data-quota-badge="unset"]') !== null, true);
    assert.equal(trigger.textContent?.trim(), '');
  } finally {
    await app.close();
  }
});
