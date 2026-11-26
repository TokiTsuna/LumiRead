import { useEffect, useEffectEvent } from 'react';
import { accumulateBookReadingTime, recordReadingTime } from '@/services/readingStats';

const IDLE_MS = 60_000;
const FLUSH_MS = 15_000;
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

export function useReadingTimer(bookId?: string, baselineSeconds = 0): void {
  const getBaseline = useEffectEvent(() => baselineSeconds);
  useEffect(() => {
    if (!bookId) return;
    const book = bookId;
    let available = true;
    let lastActivity = Date.now();
    let startedAt: number | undefined = document.hidden ? undefined : lastActivity;
    const baseline = getBaseline();

    function flush(now = Date.now()): void {
      if (startedAt === undefined) return;
      const end = Math.min(now, lastActivity + IDLE_MS);
      if (end > startedAt) {
        recordReadingTime(startedAt, end);
        accumulateBookReadingTime(book, baseline, (end - startedAt) / 1000);
      }
      startedAt = now < lastActivity + IDLE_MS ? now : undefined;
    }

    function activity(): void {
      if (document.hidden || !available) return;
      const now = Date.now();
      if (now - lastActivity >= IDLE_MS || now < lastActivity) {
        flush(now);
        startedAt = now;
      }
      startedAt ??= now;
      lastActivity = now;
    }

    function pause(): void {
      flush();
      startedAt = undefined;
    }

    function visibility(): void {
      if (document.hidden) pause();
      else activity();
    }

    function hidePage(): void {
      available = false;
      pause();
    }

    function showPage(): void {
      available = true;
      activity();
    }

    const timer = window.setInterval(() => flush(), FLUSH_MS);
    for (const event of ACTIVITY_EVENTS)
      window.addEventListener(event, activity, { passive: true });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hidePage);
    window.addEventListener('pageshow', showPage);
    return () => {
      pause();
      window.clearInterval(timer);
      for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, activity);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hidePage);
      window.removeEventListener('pageshow', showPage);
    };
  }, [bookId]);
}
