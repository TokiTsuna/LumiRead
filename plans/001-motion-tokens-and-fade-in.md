# 001 — Establish motion tokens & fix the dead `animate-fadeIn`/`animate-fade-in`

- **Status**: DONE
- **Commit**: f24e760
- **Severity**: HIGH
- **Category**: Cohesion & tokens (7) + Missed opportunities (8)
- **Estimated scope**: 1 CSS file + 6 component files (class rename only)

## Problem

Six-plus components declare an entrance animation via `animate-fadeIn` (camelCase) or
`animate-fade-in` (kebab), but **neither keyframe exists** anywhere in the repo. The only
keyframe is `swissFadeIn` (used solely by `.selection-toolbar`). Result: modals, the four
settings tabs, and the wiki-link toast all appear with **zero** entrance motion, despite the
code clearly intending a fade. There is also no shared easing/duration token — every motion
value is a hand-typed Tailwind default.

Evidence (current code):

```css
/* src/index.css:333 — the ONLY working animation in the repo */
.selection-toolbar {
  animation: swissFadeIn 0.12s cubic-bezier(0.16, 1, 0.3, 1);
}
/* src/index.css:338 */
@keyframes swissFadeIn {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
```

```tsx
// src/components/SettingsModal.tsx:69 — camelCase, undefined
className="fixed inset-0 ... font-sans animate-fadeIn"
// src/components/MermaidModal.tsx:136 — camelCase, undefined
className="fixed inset-0 ... font-sans animate-fadeIn"
// src/components/MarkdownViewer.tsx:163 — kebab, undefined
className="fixed bottom-16 ... animate-fade-in"
// src/components/settings/SettingsAppearanceTab.tsx:15
<div className="space-y-6 animate-fadeIn">
// src/components/settings/SettingsSpeechTab.tsx:29
<div className="space-y-6 animate-fadeIn">
// src/components/settings/SettingsShortcutsTab.tsx:5
<div className="space-y-5 animate-fadeIn">
// src/components/settings/SettingsTypographyTab.tsx:140
<div className="space-y-6 animate-fadeIn">
```

## Target

Add shared tokens and one keyframe to `src/index.css`, and unify every usage onto the kebab
class `animate-fade-in`.

```css
/* src/index.css — add inside the existing :root block */
:root {
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  --ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
  --duration-fast: 120ms;
  --duration-base: 200ms;
  --duration-slow: 320ms;
}

/* src/index.css — add near the existing @keyframes swissFadeIn */
@keyframes fadeIn {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
.animate-fade-in {
  animation: fadeIn 200ms var(--ease-out) both;
}

/* Reduced motion: drop movement, keep a gentler opacity-only fade */
@keyframes fadeOpacity {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .animate-fade-in {
    animation: fadeOpacity 120ms var(--ease-out) both;
  }
}
```

The 4px `translateY` matches the existing `swissFadeIn` so the new fades are visually
continuous with the selection toolbar. Curve is the strong ease-out from the repo's motion
playbook (`cubic-bezier(0.23, 1, 0.32, 1)`), not a bare `ease`.

## Repo conventions to follow

- Keyframes already live in `src/index.css` (see `swissFadeIn` at `src/index.css:338`). Keep
  the new keyframe in the same file, no separate CSS file.
- Tailwind utility classes are kebab-case (`animate-fade-in`), matching every other Tailwind
  class in the codebase — that's why the unification target is kebab, not camelCase.

## Steps

1. In `src/index.css`, add the six `--ease-*` / `--duration-*` tokens to the existing `:root`
   block (it starts at `src/index.css:5`).
2. In `src/index.css`, after `@keyframes swissFadeIn` (ends at `src/index.css:347`), add
   `@keyframes fadeIn`, `.animate-fade-in`, `@keyframes fadeOpacity`, and the
   `@media (prefers-reduced-motion: reduce)` block — verbatim from the Target section above.
3. Rename the class in each of these files from `animate-fadeIn` → `animate-fade-in`:
   - `src/components/SettingsModal.tsx:69`
   - `src/components/MermaidModal.tsx:136`
   - `src/components/settings/SettingsAppearanceTab.tsx:15`
   - `src/components/settings/SettingsSpeechTab.tsx:29`
   - `src/components/settings/SettingsShortcutsTab.tsx:5`
   - `src/components/settings/SettingsTypographyTab.tsx:140`
4. `src/components/MarkdownViewer.tsx:163` already uses `animate-fade-in` — leave it; it now
   resolves.

## Boundaries

- Do NOT touch `swissFadeIn` or `.selection-toolbar` — they are already correct.
- Do NOT change any markup or component logic; this plan is CSS tokens + a class-name rename.
- Do NOT add any dependency.
- If a listed `animate-fadeIn` occurrence is missing at the cited line (drift since `f24e760`),
  STOP and report instead of guessing.

## Verification

- **Mechanical**: `npm run type-check` (exit 0) and `npm run build` (exit 0).
- **Feel check**: run the dev app, open Settings (sliders icon) → overlay and panel fade in over
  200ms starting from 4px below. Switch settings tabs → each tab content fades in. Trigger a
  wiki-link/toast → toast fades in.
- DevTools → Animations panel → set playback to 10% → confirm `fadeIn` runs once on open and
  starts at `opacity: 0; translateY(4px)`.
- Toggle `prefers-reduced-motion` (Rendering panel) → confirm the fade becomes opacity-only
  (no vertical movement) and is slightly faster.
- **Done when**: every `animate-fadeIn`/`animate-fade-in` in `src/` resolves to the new
  `fadeIn` keyframe (grep `animate-fadeIn` returns zero results), and Settings/Mermaid/settings
  tabs visibly fade in.
