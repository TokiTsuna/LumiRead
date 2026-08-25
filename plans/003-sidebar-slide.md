# 003 — Sidebar slides instead of teleporting

- **Status**: DONE
- **Commit**: f24e760
- **Severity**: MEDIUM
- **Category**: Purpose & frequency (1) + Physicality & origin (3)
- **Estimated scope**: 1 component file + 1 CSS block

## Problem

The sidebar declares `transition-transform duration-150` on its `<aside>` but the component
unmounts when closed, so the transition never runs — the panel teleports in and out. The
declared-but-dead transition is proof the slide was intended and never materialized.

Evidence (current code):

```tsx
// src/components/Sidebar.tsx:274
if (!isSidebarOpen) return null;

return (
  <aside
    className="fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] bg-inherit border-r border-current/15 flex flex-col transition-transform duration-150 select-none md:relative font-sans"
  >
```

Note the `<aside>` is `fixed` on mobile and `md:relative` (a flex sibling) on desktop — this
changes how it can animate:

- **Mobile (`fixed`)**: a `translateX` slide is clean (transform-only, no layout thrash).
- **Desktop (`md:relative`)**: `translateX` would leave a blank flex gap; animating `width`
  is an anti-pattern (layout thrash). Use an opacity crossfade only.

## Target

Keep the aside mounted; toggle a `data-open` attribute; animate with CSS only.

```tsx
// src/components/Sidebar.tsx — replace the early return
const { shouldRender, isExiting } = usePresence(isSidebarOpen, 200); // from plan 002
if (!shouldRender) return null;

return (
  <aside
    data-open={isSidebarOpen || undefined}
    data-exiting={isExiting || undefined}
    className="sidebar ... existing layout classes ..."
  >
```

CSS (add to `src/index.css`):

```css
/* mobile: slide in from the left edge */
.sidebar {
  transition:
    transform 200ms var(--ease-drawer),
    opacity 200ms var(--ease-drawer);
  transform: translateX(-100%);
  opacity: 0;
}
.sidebar[data-open] {
  transform: translateX(0);
  opacity: 1;
}
.sidebar[data-exiting] {
  transform: translateX(-100%);
  opacity: 0;
}

/* desktop (flex sibling): transform would leave a gap, so crossfade only */
@media (min-width: 768px) {
  .sidebar {
    transform: none;
    transition: opacity 150ms var(--ease-out);
  }
  .sidebar[data-open],
  .sidebar[data-exiting] {
    opacity: 1; /* keep the flex child opaque; the slide lives on mobile only */
  }
}

@media (prefers-reduced-motion: reduce) {
  .sidebar {
    transition: opacity 120ms var(--ease-out);
    transform: none;
  }
  .sidebar[data-open] {
    opacity: 1;
  }
  .sidebar[data-exiting] {
    opacity: 0;
  }
}
```

`--ease-drawer` = `cubic-bezier(0.32, 0.72, 0, 1)` (established in plan 001). `translateX(-100%)`
uses the element's own width — no hardcoded pixel offsets.

## Repo conventions to follow

- The sidebar already carries `transition-transform duration-150` (`Sidebar.tsx:277`) — this
  plan replaces that dead utility with the working CSS above; remove `transition-transform
duration-150` from the aside className to avoid a conflicting Tailwind transition.
- Reuse `usePresence` from plan 002 rather than inventing a second presence mechanism.
  **Dependency**: this plan requires plan 002's `src/hooks/usePresence.ts` to exist.

## Steps

1. Ensure `src/hooks/usePresence.ts` exists (plan 002). Import it in `Sidebar.tsx`.
2. In `Sidebar.tsx`, replace `if (!isSidebarOpen) return null;` (`:274`) with the `usePresence`
   early-return shown in Target, and add `data-open` / `data-exiting` to the `<aside>` (`:277`).
3. In `Sidebar.tsx:277`, change the aside className: add `sidebar`, and remove
   `transition-transform duration-150` (the new CSS owns the transition).
4. Add the `.sidebar` CSS block from Target to `src/index.css`.

## Boundaries

- Do NOT animate `width`/`grid-template-columns` — that's layout thrash.
- Do NOT change the sidebar's children, tabs, or TOC rendering.
- Do NOT move the aside out of its flex position on desktop; the crossfade keeps layout stable.
- If the aside className differs from the excerpt (drift since `f24e760`), STOP and report.

## Verification

- **Mechanical**: `npm run type-check` (exit 0), `npm run lint` (no new errors), `npm test`
  (exit 0).
- **Feel check**: press `M` on a narrow window (<768px) → sidebar slides in from the left over
  200ms and slides back out on close. On a wide window (≥768px) → sidebar crossfades (no slide,
  no layout shift of the reading pane). Spam `M` → transition retargets from the current
  position, never teleports.
- DevTools → Animations panel → 10% playback → confirm `transform: translateX(-100%)` is the
  only moving property on mobile.
- Toggle `prefers-reduced-motion` → slide becomes an opacity fade.
- **Done when**: the sidebar no longer pops in/out instantly on either breakpoint.
