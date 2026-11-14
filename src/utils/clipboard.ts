function saveSelectionRanges(selection: Selection | null): Range[] {
  if (!selection) return [];
  const ranges: Range[] = [];
  for (let i = 0; i < selection.rangeCount; i += 1) {
    ranges.push(selection.getRangeAt(i).cloneRange());
  }
  return ranges;
}

function restoreSelectionRanges(selection: Selection | null, ranges: readonly Range[]): void {
  if (!selection) return;
  try {
    selection.removeAllRanges();
    for (const range of ranges) {
      selection.addRange(range);
    }
  } catch (error) {
    console.error('Failed to restore DOM selection after clipboard fallback:', error);
  }
}

function createOffscreenTextarea(text: string): HTMLTextAreaElement {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute('aria-hidden', 'true');
  textarea.tabIndex = -1;
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  return textarea;
}

function copyViaExecCommandFallback(text: string, primaryError: unknown): boolean {
  if (typeof document === 'undefined' || !document.body) {
    console.error('Clipboard copy failed: document.body unavailable for fallback.', primaryError);
    return false;
  }

  const selection = document.getSelection();
  const savedRanges = saveSelectionRanges(selection);
  const previousActive =
    typeof HTMLElement !== 'undefined' &&
    document.activeElement instanceof HTMLElement &&
    typeof document.activeElement.focus === 'function'
      ? document.activeElement
      : null;

  const textarea = createOffscreenTextarea(text);
  try {
    document.body.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);

    const copied = typeof document.execCommand === 'function' && document.execCommand('copy');
    if (!copied) {
      console.error(
        'Clipboard copy failed: execCommand("copy") returned false or is unavailable.',
        primaryError,
      );
    }
    return copied;
  } catch (fallbackError) {
    console.error('Clipboard copy failed:', { primaryError, fallbackError });
    return false;
  } finally {
    textarea.remove();
    if (previousActive && previousActive.isConnected) {
      previousActive.focus({ preventScroll: true });
    }
    restoreSelectionRanges(selection, savedRanges);
  }
}

/**
 * Copies plain text to the system clipboard.
 *
 * Primary path uses `navigator.clipboard.writeText`. When unavailable or rejected
 * (e.g., permission denied / restricted context), falls back to a temporary
 * offscreen read-only `<textarea>` + `document.execCommand('copy')` while
 * preserving the caller's active selection ranges and focus.
 *
 * Returns `true` only when a copy path succeeds; never fakes success.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  let primaryError: unknown = null;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) {
    primaryError = error;
  }

  return copyViaExecCommandFallback(text, primaryError);
}
