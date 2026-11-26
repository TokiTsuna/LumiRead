import { useEffectEvent, useLayoutEffect, useRef, type ReactElement } from 'react';
import { useUISelector } from '@/hooks/useUI';
import { DEFAULT_SETTINGS } from '@/services/storage';

const KEYBOARD_CONTROLS =
  'input, textarea, select, [contenteditable], [role="slider"], [role="tablist"], [role="menu"], [role="listbox"], [role="tree"], [role="grid"]';
const DEFAULT_HEIGHT = DEFAULT_SETTINGS.focusRulerHeight ?? 48;
const DEFAULT_OPACITY = DEFAULT_SETTINGS.focusRulerDimOpacity ?? 0.35;

export function FocusRulerOverlay(): ReactElement | null {
  const enabled = useUISelector(
    state => state.settings.focusRulerEnabled ?? false,
    undefined,
    false,
  );
  const height = useUISelector(
    state => state.settings.focusRulerHeight ?? DEFAULT_HEIGHT,
    undefined,
    DEFAULT_HEIGHT,
  );
  const opacity = useUISelector(
    state => state.settings.focusRulerDimOpacity ?? DEFAULT_OPACITY,
    undefined,
    DEFAULT_OPACITY,
  );
  const modalOpen = useUISelector(state => state.isAnyModalOpen, undefined, false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const center = useRef<number | undefined>(undefined);

  const keyboardStep = useEffectEvent((event: KeyboardEvent): number => {
    if (
      modalOpen ||
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.target instanceof Element && event.target.closest(KEYBOARD_CONTROLS))
    )
      return 0;
    if (event.key === 'ArrowUp') return -height / 2;
    if (event.key === 'ArrowDown') return height / 2;
    return 0;
  });

  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    const viewport = overlay?.parentElement;
    const view = overlay?.ownerDocument.defaultView;
    if (!enabled || !overlay || !viewport || !view) return;

    let frame: number | undefined;
    let clientY: number | undefined;
    let step = 0;
    const paint = () => {
      frame = undefined;
      const bounds = viewport.getBoundingClientRect();
      const halfBand = Math.min(height, bounds.height) / 2;
      const position =
        clientY === undefined ? (center.current ?? bounds.height / 2) : clientY - bounds.top;
      const top = Math.max(0, Math.min(position + step - halfBand, bounds.height - 2 * halfBand));
      if (bounds.height > 0) center.current = top + halfBand;
      clientY = undefined;
      step = 0;
      overlay.style.setProperty('--focus-ruler-top', `${top}px`);
    };
    const schedule = () => {
      frame ??= view.requestAnimationFrame(paint);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      clientY = event.clientY;
      step = 0;
      schedule();
    };
    const keydown = (event: KeyboardEvent) => {
      const delta = keyboardStep(event);
      if (!delta) return;
      event.preventDefault();
      step += delta;
      schedule();
    };

    overlay.style.setProperty('--focus-ruler-height', `${height}px`);
    overlay.style.setProperty('--focus-ruler-opacity', String(opacity));
    paint();
    const resize =
      typeof view.ResizeObserver === 'function' ? new view.ResizeObserver(schedule) : undefined;
    resize?.observe(viewport);
    view.addEventListener('resize', schedule);
    viewport.addEventListener('pointermove', move, { passive: true });
    overlay.ownerDocument.addEventListener('keydown', keydown);
    return () => {
      if (frame !== undefined) view.cancelAnimationFrame(frame);
      resize?.disconnect();
      view.removeEventListener('resize', schedule);
      viewport.removeEventListener('pointermove', move);
      overlay.ownerDocument.removeEventListener('keydown', keydown);
    };
  }, [enabled, height, opacity]);

  return enabled ? (
    <div
      ref={overlayRef}
      data-focus-ruler
      data-print-hide
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    >
      <div className="focus-ruler-mask focus-ruler-mask-top" />
      <div className="focus-ruler-mask focus-ruler-mask-bottom" />
    </div>
  ) : null;
}
