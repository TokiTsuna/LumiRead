# 002 — Symmetric exit for modals and the toast

- **Status**: DONE
- **Commit**: f24e760
- **Severity**: MEDIUM
- **Category**: Interruptibility (4) + Purpose & frequency (1)
- **Estimated scope**: 1 new hook + 3 modal files + 1 toast hook + 1 CSS block

## Problem

The modals and the toast will fade **in** (after plan 001), but they all disappear by unmounting
on `return null` — an instant teleport with no exit. Asymmetric enter/exit reads as a glitch:
the panel fades in but snaps out.

Evidence (current code):

```tsx
// src/components/SettingsModal.tsx:64
if (!isOpen) return null;
// src/components/MermaidModal.tsx:131
if (!isOpen) return null;
// src/components/HelpModal.tsx:7
if (!isHelpOpen) return null;
```

```tsx
// src/components/MarkdownViewer.tsx:162 — toast renders only while a message exists
{toastMessage && (
  <div className="fixed bottom-16 ... animate-fade-in ...">
```

```ts
// src/hooks/useToast.ts:24-35 — dismiss is a hard setState(null)
const showToast = useCallback(
  (msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = safeSetTimeout(() => {
      toastTimerRef.current = null;
      setToastMessage(null);
    }, TOAST_DURATION_MS);
  },
  [safeSetTimeout],
);
```

## Target

Exit = `opacity 1→0` + `translateY 0→4px` over **120ms** with an ease-in curve (exit faster
than enter; movement reverses the 4px entrance). Use a tiny shared `usePresence` hook so the
component stays mounted for the exit phase, then unmounts.

New hook `src/hooks/usePresence.ts`:

```ts
import { useEffect, useRef, useState } from 'react';

/** Keeps a child mounted for `exitMs` after `isOpen` flips false, exposing an `isExiting` flag. */
export function usePresence(isOpen: boolean, exitMs = 120) {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isExiting, setIsExiting] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      setIsExiting(false);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    setIsExiting(true);
    timerRef.current = setTimeout(() => {
      setShouldRender(false);
      setIsExiting(false);
    }, exitMs);
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, [isOpen, exitMs]);

  return { shouldRender, isExiting };
}
```

CSS (add to `src/index.css` after plan 001's `fadeIn`):

```css
@keyframes fadeOut {
  from {
    opacity: 1;
    transform: translateY(0);
  }
  to {
    opacity: 0;
    transform: translateY(4px);
  }
}
[data-modal][data-exiting='true'] {
  animation: fadeOut 120ms cubic-bezier(0.4, 0, 1, 1) both;
}
@media (prefers-reduced-motion: reduce) {
  [data-modal][data-exiting='true'] {
    animation: fadeOpacityReverse 120ms cubic-bezier(0.4, 0, 1, 1) both;
  }
}
@keyframes fadeOpacityReverse {
  from {
    opacity: 1;
  }
  to {
    opacity: 0;
  }
}
```

## Repo conventions to follow

- Modals already carry `data-modal` on their overlay (`SettingsModal.tsx:68`, `MermaidModal.tsx:135`,
  `HelpModal.tsx:11`); the search hotkey guard keys off `[data-modal]` (`Sidebar.tsx:64`). Keep
  `data-modal` on the overlay — the exit selector above reuses it.
- The toast has no `data-modal`; give its exit a dedicated class (below).

## Steps

1. Create `src/hooks/usePresence.ts` with the hook above.
2. Add the `fadeOut` / `[data-exiting]` / reduced-motion CSS from Target to `src/index.css`.
3. **SettingsModal**: replace `if (!isOpen) return null;` with
   `const { shouldRender, isExiting } = usePresence(isOpen); if (!shouldRender) return null;`,
   and set `data-exiting={isExiting || undefined}` on the overlay `div` (`SettingsModal.tsx:67`).
4. **MermaidModal**: same change at `MermaidModal.tsx:131` / overlay at `:134`.
5. **HelpModal**: same change at `HelpModal.tsx:7` / overlay at `:10`. (`isHelpOpen` is the
   `isOpen` input.)
6. **Toast exit**: in `src/hooks/useToast.ts`, add a `leaving` state. On timer fire, set
   `leaving = true` (keep `toastMessage`), then after 120ms set `toastMessage = null` and
   `leaving = false`. Return `isLeaving` from the hook. In `MarkdownViewer.tsx:163`, add
   `data-leaving={toastResult.isLeaving || undefined}` to the toast `div`, and add CSS:
   `.toast[data-leaving='true'] { animation: fadeOut 120ms cubic-bezier(0.4,0,1,1) both; }`
   (add a `toast` class to the div). Clear the extra timer on unmount via `useSafeTimeout`.

## Boundaries

- Do NOT change modal layout, z-index, or the `data-modal` attribute name — the search guard
  in `Sidebar.tsx:64` depends on it.
- Do NOT animate the modal panel separately from its overlay; one fade on the overlay is enough.
- Do NOT add a dependency (no Framer Motion / Headless UI).
- If `useToast` differs from the excerpt above (drift since `f24e760`), STOP and report.

## Verification

- **Mechanical**: `npm run type-check` (exit 0), `npm run lint` (no new errors in changed
  files), `npm test` (exit 0 — the toast hook is exercised indirectly; ensure no regression).
- **Feel check**: open/close Settings → close is a 120ms fade-out that reverses the 4px
  entrance. Spam open/close rapidly → the presence hook retargets cleanly, no flash of an
  empty overlay. Trigger a wiki-link toast → it fades in, holds ~2.5s, fades out.
- DevTools → Animations panel → 10% playback → confirm `fadeOut` runs on close and `fadeIn`
  on open, no overlap.
- Toggle `prefers-reduced-motion` → exit becomes opacity-only.
- **Done when**: closing Settings/Mermaid/Help shows a fade-out instead of an instant vanish,
  and the toast fades out rather than popping off.
