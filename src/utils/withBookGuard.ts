/**
 * withBookGuard.ts - Shared async mutation and re-fetch wrapper with bookId race guard.
 *
 * Ensures that state mutation and refetch only commit if the active bookId has not changed.
 */
export async function withBookGuard<T>(
  bookId: string,
  getCurrentBookId: () => string | undefined,
  mutateFn: () => Promise<void>,
  fetchFn: (bookId: string) => Promise<T>,
  setStateFn: (data: T) => void
): Promise<void> {
  await mutateFn();
  if (getCurrentBookId() !== bookId) return;

  const updated = await fetchFn(bookId);
  if (getCurrentBookId() !== bookId) return;

  setStateFn(updated);
}
