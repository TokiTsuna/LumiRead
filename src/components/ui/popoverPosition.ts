export interface PopoverRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface PopoverPosition {
  top: number;
  left: number;
}

export type PopoverAlign = 'start' | 'end';

const MENU_GAP = 6;
const VIEWPORT_MARGIN = 8;

/** Place a menu below its anchor when possible, otherwise flip it above or clamp it. */
export function computePopoverPosition(
  anchorRect: PopoverRect,
  viewportW: number,
  viewportH: number,
  menuW: number,
  menuH: number,
  align: PopoverAlign = 'end',
): PopoverPosition {
  const belowTop = anchorRect.bottom + MENU_GAP;
  const aboveTop = anchorRect.top - MENU_GAP - menuH;
  const maxTop = viewportH - menuH - VIEWPORT_MARGIN;
  let top: number;
  if (belowTop <= maxTop) {
    top = belowTop;
  } else if (aboveTop >= VIEWPORT_MARGIN) {
    top = aboveTop;
  } else {
    top = Math.max(VIEWPORT_MARGIN, maxTop);
  }

  const preferredLeft = align === 'end' ? anchorRect.right - menuW : anchorRect.left;
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewportW - menuW - VIEWPORT_MARGIN);
  const left = Math.max(VIEWPORT_MARGIN, Math.min(maxLeft, preferredLeft));
  return { top, left };
}
