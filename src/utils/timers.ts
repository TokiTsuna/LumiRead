/** Detach background watchdogs from Node's event loop; browser timer IDs are unchanged. */
export function unrefTimer(
  timer: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>,
): void {
  const handle = timer as unknown as { unref?: () => void };
  if (typeof handle?.unref === 'function') handle.unref();
}
