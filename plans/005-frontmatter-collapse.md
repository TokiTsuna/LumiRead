# 005 — Frontmatter properties card expands/collapses smoothly

- **Status**: DONE
- **Commit**: f24e760
- **Severity**: LOW
- **Category**: Missed opportunities (8) + Interruptibility (4)
- **Estimated scope**: 1 component file + 1 CSS block

## Problem

The Obsidian-style properties card rotates its chevron when toggled, but the body snaps
open/closed because it is conditionally rendered. The chevron implies a reveal; the content
should follow.

Evidence (current code):

```tsx
// src/components/markdown/FrontmatterPropertiesCard.tsx:26-29
const [isOpen, setIsOpen] = useState(true);
const keys = Object.keys(frontmatter);
if (keys.length === 0) return null;

// :57-58 — chevron rotates (works)
<svg className={`w-4 h-4 transform transition-transform duration-200 opacity-60 ${isOpen ? 'rotate-180' : ''}`} ...>

// :67-68 — body is conditional; snaps
{isOpen && (
  <div className="p-3.5 divide-y divide-current/10 space-y-2">
```

## Target

Keep the body mounted; collapse it with a `grid-template-rows: 0fr → 1fr` technique plus
opacity, so height is interpolated without animating `height` (layout-thrash free).

```tsx
// src/components/markdown/FrontmatterPropertiesCard.tsx — replace the conditional
<div className={`frontmatter-body ${isOpen ? 'frontmatter-body--open' : ''}`}>
  <div className="frontmatter-body__inner p-3.5 divide-y divide-current/10 space-y-2">
    {/* existing keys.map(...) content unchanged */}
  </div>
</div>
```

CSS (add to `src/index.css`):

```css
.frontmatter-body {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 200ms var(--ease-out),
    opacity 150ms var(--ease-out);
}
.frontmatter-body--open {
  grid-template-rows: 1fr;
  opacity: 1;
}
.frontmatter-body__inner {
  overflow: hidden;
  min-height: 0;
}
@media (prefers-reduced-motion: reduce) {
  .frontmatter-body {
    transition: opacity 120ms var(--ease-out);
  }
}
```

`grid-template-rows: 0fr ↔ 1fr` on a grid with a single `min-height: 0; overflow: hidden`
child animates the height on the compositor-friendly track; the inner wrapper is what clips.
Never animate `height`/`max-height` directly.

## Repo conventions to follow

- The card already uses Tailwind `transition-all` on its outer container
  (`FrontmatterPropertiesCard.tsx:32`); leave that alone — the new CSS only targets the
  collapsible body, not the outer card.
- `--ease-out` = `cubic-bezier(0.23, 1, 0.32, 1)` from plan 001.

## Steps

1. Ensure plan 001's tokens exist.
2. In `FrontmatterPropertiesCard.tsx`, replace the `{isOpen && (…)}` wrapper (`:67-124`) with
   the two-div `frontmatter-body` / `frontmatter-body__inner` structure from Target, moving the
   existing `keys.map(...)` markup inside `__inner` unchanged.
3. Add the `.frontmatter-body` CSS block from Target to `src/index.css`.

## Boundaries

- Do NOT change the `keys.map(...)` rendering, the tag/array/boolean styling, or the chevron.
- Do NOT animate `height`/`max-height`/`margin`.
- Do NOT add dependencies.
- If the conditional block differs from the excerpt (drift since `f24e760`), STOP and report.

## Verification

- **Mechanical**: `npm run type-check` (exit 0), `npm run lint` (no new errors), `npm test`
  (exit 0 — note `tests/components/FrontmatterPropertiesCard.test.ts` exists; the collapse is
  still driven by the same `isOpen` state, so tests should pass, but re-run to confirm).
- **Feel check**: open a markdown doc with frontmatter → the card is open by default; click the
  header → body collapses over 200ms while fading; click again → expands. Rapidly toggle → the
  grid track retargets smoothly (CSS transition, no restart-from-zero).
- DevTools → Animations panel → 10% playback → confirm only `grid-template-rows` + `opacity`
  animate.
- Toggle `prefers-reduced-motion` → collapse becomes opacity-only.
- **Done when**: the properties body no longer snaps open/closed.
