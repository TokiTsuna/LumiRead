# 004 — TTS player fades and rises in instead of popping

- **Status**: DONE
- **Commit**: f24e760
- **Severity**: LOW
- **Category**: Missed opportunities (8)
- **Estimated scope**: 1 component file + 1 CSS block

## Problem

The text-to-speech floating bar renders only while playing/paused and unmounts otherwise, so
it pops into existence at `bottom-10 center` with no bridge. It's an occasional surface (start
TTS), so a small entrance is warranted.

Evidence (current code):

```tsx
// src/components/TtsPlayer.tsx:29
if (!ttsState.isPlaying && !ttsState.isPaused) return null;

return (
  <div className="fixed bottom-10 left-1/2 -translate-x-1/2 z-40 w-11/12 max-w-lg bg-neutral-950 ...">
```

Note the bar already uses `-translate-x-1/2` for centering — the entrance transform must not
clobber that; it must compose with it.

## Target

Enter via `@starting-style` (no JS), combining a small rise with the existing horizontal
centering. Exit mirrors it.

```tsx
// src/components/TtsPlayer.tsx — add a class, keep the existing -translate-x-1/2
<div className="tts-player fixed bottom-10 left-1/2 -translate-x-1/2 z-40 w-11/12 max-w-lg bg-neutral-950 ...">
```

CSS (add to `src/index.css`):

```css
.tts-player {
  opacity: 0;
  translate: 0 8px;
  transition:
    opacity 200ms var(--ease-out),
    translate 200ms var(--ease-out),
    display 200ms allow-discrete;
}
@starting-style {
  .tts-player {
    opacity: 1;
    translate: 0 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .tts-player {
    translate: none;
    transition:
      opacity 120ms var(--ease-out),
      display 120ms allow-discrete;
  }
}
```

`translate` (the CSS property, not `transform`) composes with `-translate-x-1/2` (which is
`transform: translateX(-50%)`) without overwriting it — that's why `translate` is used here
instead of adding `translateY` into the `transform` string.

## Repo conventions to follow

- The bar is a fixed-position overlay like the toast (`MarkdownViewer.tsx:163`); follow the
  same "add a class, animate opacity + translate, honor reduced-motion" shape.
- `--ease-out` = `cubic-bezier(0.23, 1, 0.32, 1)` from plan 001.

## Steps

1. Ensure plan 001's tokens exist (`--ease-out`, `--duration-*`).
2. In `src/components/TtsPlayer.tsx:32`, add the `tts-player` class to the root `div`
   (keep `-translate-x-1/2` and all other classes unchanged).
3. Add the `.tts-player` CSS block from Target to `src/index.css`.

## Boundaries

- Do NOT change the bar's position, width, or the `-translate-x-1/2` centering.
- Do NOT add a presence hook here — `@starting-style` + `display: allow-discrete` handles
  enter/exit without JS; if the browser support matrix (Electron 43, Chromium) is in doubt,
  fall back to a `usePresence` wrapper instead of hand-rolling timers.
- Do NOT add dependencies.

## Verification

- **Mechanical**: `npm run type-check` (exit 0), `npm run build` (exit 0).
- **Feel check**: start TTS → the bar rises 8px and fades in over 200ms while staying
  horizontally centered. Stop TTS → it fades/descends out. Rapidly start/stop → no jump.
- DevTools → Animations panel → 10% playback → confirm only `opacity` and `translate` animate
  (no `transform`/`left`/`width`).
- Toggle `prefers-reduced-motion` → rise is removed, opacity fade remains.
- **Done when**: the TTS bar no longer snaps into existence.
