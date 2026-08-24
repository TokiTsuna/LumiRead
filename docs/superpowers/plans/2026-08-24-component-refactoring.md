# Large Component Refactoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Refactor `MarkdownViewer.tsx` (~1047 lines), `EpubViewer.tsx` (~550 lines), and `SettingsModal.tsx` (~1064 lines) by extracting event delegation, Mermaid rendering, section folding, task list, footnotes, scroll/progress, text selection, and settings-tab logic into focused custom hooks and subcomponents, with no behavior change.

**Architecture:**

- Create `src/hooks/` hooks for cross-cutting interactive behavior (timers, toast, text selection, scroll/progress, folding, task list, Mermaid hydration, EPUB navigation, settings voice/playback).
- Create `src/components/markdown/`, `src/components/epub/`, and `src/components/settings/` subcomponent directories for presentational pieces.
- Each extraction keeps the component’s public props identical; the parent components become composition layers that wire hooks + subcomponents together.

**Tech Stack:** React 19, TypeScript, Tailwind CSS, existing utilities (`readerNavigation`, `documentStream`, `mermaidService`, `tts`).

**Spec:** No separate spec exists; this plan is the executable refactoring spec derived from the current component implementations.

## Global Constraints

- Public component props must remain unchanged: `MarkdownViewerProps`, `EpubViewerProps`, `SettingsModalProps`.
- Existing behavior must be preserved exactly; all current tests must keep passing (currently 81/81).
- No new runtime dependencies.
- Each task must leave the app buildable (`npm run build`) and testable (`npm test`).
- Hooks must be pure React hooks: no side effects outside effects/callbacks, cleanup on unmount.
- Follow existing naming/patterns in `src/hooks/` and `src/components/`.

---

### Task 1: Extract shared timer/toast utilities and `FrontmatterPropertiesCard`

**Files:**

- Create: `src/hooks/useSafeTimeout.ts`
- Create: `src/hooks/useToast.ts`
- Create: `src/components/markdown/FrontmatterPropertiesCard.tsx`
- Modify: `src/components/MarkdownViewer.tsx`

**Interfaces:**

- `useSafeTimeout(): { safeSetTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout> }`
  - Auto-clears all pending timers on unmount.
- `useToast(): { toastMessage: string | null; showToast(msg: string): void }`
  - Internally uses `useSafeTimeout`, auto-dismisses after 2500ms.
- `FrontmatterPropertiesCard({ frontmatter }: { frontmatter: Record<string, any> })`
  - Moves the existing `FrontmatterPropertiesCard` component verbatim.

- [x] **Step 1:** Create `src/hooks/useSafeTimeout.ts` by extracting `safeSetTimeout` + `timersRef` cleanup from `MarkdownViewer.tsx`.
- [x] **Step 2:** Create `src/hooks/useToast.ts` using `useSafeTimeout`; move `toastMessage` state, `showToast`, and the 2500ms timer.
- [x] **Step 3:** Create `src/components/markdown/FrontmatterPropertiesCard.tsx`; move the existing component body and props.
- [x] **Step 4:** In `MarkdownViewer.tsx`, replace local timer/toast logic with the hooks and replace the inline frontmatter card with the subcomponent.
- [x] **Step 5:** Run `npm test` and `npm run build`; commit.

```bash
git add src/hooks/useSafeTimeout.ts src/hooks/useToast.ts src/components/markdown/FrontmatterPropertiesCard.tsx src/components/MarkdownViewer.tsx
git commit -m "refactor: extract safe timeout, toast, and frontmatter card"
```

---

### Task 2: Extract Markdown section folding hook

**Files:**

- Create: `src/hooks/useMarkdownFolding.ts`
- Modify: `src/components/MarkdownViewer.tsx`

**Interfaces:**

```ts
export interface UseMarkdownFoldingOptions {
  contentRef: React.RefObject<HTMLElement | null>;
  resetKey?: string | number;
}

export function useMarkdownFolding(options: UseMarkdownFoldingOptions): {
  applyFoldToHeading(headingEl: HTMLElement, isFolded: boolean): void;
  restoreFoldAndTaskState(): void;
  toggleFold(headingEl: HTMLElement): void;
};
```

- Internal state: `foldedSectionsRef: Map<string, boolean>`.
- `resetKey` clears the map when the active book changes.
- `toggleFold` reads `data-section-folded`, flips it, stores it, and calls `applyFoldToHeading`.
- `restoreFoldAndTaskState` restores only folded headings (task restoration is owned by Task 3).

- [x] **Step 1:** Create `useMarkdownFolding.ts` by moving `foldedSectionsRef`, `applyFoldToHeading`, and the fold-related part of `restoreFoldAndTaskState`.
- [x] **Step 2:** In `MarkdownViewer.tsx`, replace local fold state and handlers with the hook.
- [x] **Step 3:** Add a focused regression test under `tests/components/components.test.ts` that calls `toggleFold`/`applyFoldToHeading` against a JSDOM heading tree (same assertions as existing test 62).
- [x] **Step 4:** Run `npm test` and `npm run build`; commit.

```bash
git add src/hooks/useMarkdownFolding.ts src/components/MarkdownViewer.tsx tests/components/components.test.ts
git commit -m "refactor: extract markdown section folding hook"
```

---

### Task 3: Extract Markdown task list hook

**Files:**

- Create: `src/hooks/useMarkdownTaskList.ts`
- Modify: `src/components/MarkdownViewer.tsx`

**Interfaces:**

```ts
export interface UseMarkdownTaskListOptions {
  contentRef: React.RefObject<HTMLElement | null>;
  resetKey?: string | number;
}

export function useMarkdownTaskList(options: UseMarkdownTaskListOptions): {
  restoreTaskState(): void;
  handleTaskChange(e: Event): void;
};
```

- Internal state: `taskStateRef: Map<number, boolean>` keyed by checkbox index in DOM order.
- `restoreTaskState` reapplies checked state + line-through classes.
- `handleTaskChange` updates the map and toggles the `.task-content` classes.

- [x] **Step 1:** Create `useMarkdownTaskList.ts` by moving `taskStateRef`, `restoreTaskState`, and `handleTaskChange`.
- [x] **Step 2:** In `MarkdownViewer.tsx`, replace local task state and change listener with the hook.
- [x] **Step 3:** Add a focused regression test (reuse test 55/68 assertions) under `tests/components/components.test.ts`.
- [x] **Step 4:** Run `npm test` and `npm run build`; commit.

```bash
git add src/hooks/useMarkdownTaskList.ts src/components/MarkdownViewer.tsx tests/components/components.test.ts
git commit -m "refactor: extract markdown task list hook"
```

---

### Task 4: Extract Mermaid hydration and modal hooks

**Files:**

- Create: `src/hooks/useMermaidHydration.ts`
- Create: `src/hooks/useMermaidModal.ts`
- Modify: `src/components/MarkdownViewer.tsx`

**Interfaces:**

```ts
export interface UseMermaidHydrationOptions {
  contentRef: React.RefObject<HTMLElement | null>;
  settings: { enableMermaid: boolean; theme: string };
}

export function useMermaidHydration(options: UseMermaidHydrationOptions): {
  hydrateMermaidContainers(): Promise<void>;
};

export interface MermaidModalState {
  isOpen: boolean;
  svgHtml: string;
  code: string;
}

export function useMermaidModal(): {
  modalDiagram: MermaidModalState | null;
  openMermaidModal(svgHtml: string, code: string): void;
  closeMermaidModal(): void;
};
```

- `useMermaidHydration` owns `hydrateMermaidContainers`, cache/theme checks, error fallback, MutationObserver lifecycle.
- `useMermaidModal` owns `modalDiagram` state and passes `svgHtml`/`code` to `<MermaidModal>`.

- [x] **Step 1:** Create `useMermaidHydration.ts` by moving the `hydrateMermaidContainers` callback and its MutationObserver effect.
- [x] **Step 2:** Create `useMermaidModal.ts` by moving `modalDiagram` state and open/close logic.
- [x] **Step 3:** In `MarkdownViewer.tsx`, replace local Mermaid logic with both hooks.
- [x] **Step 4:** Add a focused regression test for `useMermaidModal` (open/close) and a JSDOM smoke test for hydration disabled mode (reuse test 51 assertions).
- [x] **Step 5:** Run `npm test` and `npm run build`; commit.

```bash
git add src/hooks/useMermaidHydration.ts src/hooks/useMermaidModal.ts src/components/MarkdownViewer.tsx tests/components/components.test.ts
git commit -m "refactor: extract mermaid hydration and modal hooks"
```

---

### Task 5: Extract Markdown content event delegation hook

**Files:**

- Create: `src/hooks/useMarkdownContentEvents.ts`
- Modify: `src/components/MarkdownViewer.tsx`

**Interfaces:**

```ts
export interface UseMarkdownContentEventsOptions {
  contentRef: React.RefObject<HTMLElement | null>;
  books: BookMetadata[];
  currentBook: BookMetadata | null;
  onSelectBook: (bookId: string, opts?: { keepPendingAnchor?: boolean }) => Promise<void>;
  setPendingAnchor: (anchor: string | null) => void;
  settings: { theme: string; enableMermaid: boolean };
  hydrateMermaidContainers(): Promise<void>;
  openMermaidModal(svgHtml: string, code: string): void;
  showToast(msg: string): void;
  toggleFold(headingEl: HTMLElement): void;
  handleTaskChange(e: Event): void;
}

export function useMarkdownContentEvents(options: UseMarkdownContentEventsOptions): void;
```

- Attaches one `click` listener and one `change` listener to `contentRef.current`.
- Handles: copy-code buttons, Mermaid copy/zoom/retry, fold buttons, WikiLinks, footnotes/backrefs, task checkbox changes.
- The existing standard anchor-link effect is also moved here (`handleLinkClick`).

- [x] **Step 1:** Create `useMarkdownContentEvents.ts` by moving `handleClick`, `handleTaskChange`, and `handleLinkClick` effects.
- [x] **Step 2:** In `MarkdownViewer.tsx`, replace the three event effects with one `useMarkdownContentEvents` call.
- [x] **Step 3:** Run existing component tests (55, 60, 62, 68) plus full `npm test`; build.
- [x] **Step 4:** Commit.

```bash
git add src/hooks/useMarkdownContentEvents.ts src/components/MarkdownViewer.tsx
git commit -m "refactor: extract markdown content event delegation hook"
```

---

### Task 6: Extract Markdown scroll/progress/ScrollSpy hook

**Files:**

- Create: `src/hooks/useMarkdownScrollProgress.ts`
- Modify: `src/components/MarkdownViewer.tsx`

**Interfaces:**

```ts
export interface UseMarkdownScrollProgressOptions {
  containerRef: React.RefObject<HTMLElement | null>;
  contentRef: React.RefObject<HTMLElement | null>;
  onScrollProgress(progress: number): void;
  persistProgress(progress: number, currentLocation?: string): void;
  onActiveHeadingChange(headingId: string): void;
}

export function useMarkdownScrollProgress(options: UseMarkdownScrollProgressOptions): void;
```

- Owns `rafPendingRef`, `handleScroll`, scroll event binding, ScrollSpy heading detection, and initial scroll restore.
- Accepts `initialScrollPosition?: string` and `isInitialScrollAppliedRef`? To keep interface simple, the hook can own `isInitialScrollApplied` internally and expose `restoreInitialScroll(initialScrollPosition: string | undefined)`.

- [x] **Step 1:** Create `useMarkdownScrollProgress.ts` by moving `handleScroll`, the rAF cleanup effect, and the initial scroll restore effect.
- [x] **Step 2:** In `MarkdownViewer.tsx`, replace scroll/progress/ScrollSpy logic with the hook.
- [x] **Step 3:** Run existing navigation/progress tests (6, 67, 78, 79) plus full suite; build.
- [x] **Step 4:** Commit.

```bash
git add src/hooks/useMarkdownScrollProgress.ts src/components/MarkdownViewer.tsx
git commit -m "refactor: extract markdown scroll progress and scrollspy hook"
```

---

### Task 7: Extract Markdown text selection hook

**Files:**

- Create: `src/hooks/useMarkdownTextSelection.ts`
- Modify: `src/components/MarkdownViewer.tsx`

**Interfaces:**

```ts
export interface UseMarkdownTextSelectionOptions {
  contentRef: React.RefObject<HTMLElement | null>;
  onTextSelected(selection: TextSelectionData): void;
}

export function useMarkdownTextSelection(options: UseMarkdownTextSelectionOptions): void;
```

- Moves the `mouseup` listener, container boundary check, protected-block exclusion, occurrence index calculation, and native selection re-assertion.

- [x] **Step 1:** Create `useMarkdownTextSelection.ts` by moving the `handleMouseUp` effect.
- [x] **Step 2:** In `MarkdownViewer.tsx`, replace the inline selection effect with the hook.
- [x] **Step 3:** Run existing selection/highlight tests (16, 25, 34, 43, 60) plus full suite; build.
- [x] **Step 4:** Commit.

```bash
git add src/hooks/useMarkdownTextSelection.ts src/components/MarkdownViewer.tsx
git commit -m "refactor: extract markdown text selection hook"
```

---

### Task 8: Compose slim `MarkdownViewer` from hooks and subcomponents

**Files:**

- Modify: `src/components/MarkdownViewer.tsx`
- Maybe create: `src/components/markdown/MarkdownViewerContent.tsx` (optional)

**Interfaces:**

- `MarkdownViewerProps` unchanged.
- The component now only:
  - resolves props/context defaults
  - creates refs
  - calls hooks: `useSafeTimeout`, `useToast`, `useMarkdownFolding`, `useMarkdownTaskList`, `useMermaidHydration`, `useMermaidModal`, `useMarkdownContentEvents`, `useMarkdownScrollProgress`, `useMarkdownTextSelection`
  - renders `FrontmatterPropertiesCard`, `<article dangerouslySetInnerHTML>`, `<MermaidModal>`, toast.

- [x] **Step 1:** Remove all extracted logic from `MarkdownViewer.tsx`; compose hooks in order.
- [x] **Step 2:** Ensure no dead imports remain.
- [x] **Step 3:** Run `npm test` (81/81) and `npm run build`; verify component file is below ~400 lines.
- [x] **Step 4:** Commit.

```bash
git add src/components/MarkdownViewer.tsx
git commit -m "refactor: compose slim MarkdownViewer from hooks"
```

---

### Task 9: Extract EPUB viewer hooks and subcomponents

**Files:**

- Create: `src/hooks/useEpubScrollProgress.ts`
- Create: `src/hooks/useEpubNavigation.ts`
- Create: `src/hooks/useEpubTextSelection.ts`
- Create: `src/components/epub/EpubChapterHeader.tsx`
- Create: `src/components/epub/EpubChapterPagination.tsx`
- Modify: `src/components/EpubViewer.tsx`

**Interfaces:**

```ts
export interface UseEpubScrollProgressOptions {
  containerRef: React.RefObject<HTMLElement | null>;
  chapters: EpubChapter[];
  currentChapterIndex: number;
  onScrollProgress(progress: number): void;
  persistProgress(progress: number, currentLocation?: string, chapterIndex?: number): void;
  initialLocation?: string;
}

export function useEpubScrollProgress(options: UseEpubScrollProgressOptions): {
  chapterLengths: number[];
  totalBookLength: number;
  restoreInitialScroll(): void;
};

export interface UseEpubNavigationOptions {
  containerRef: React.RefObject<HTMLElement | null>;
  contentRef: React.RefObject<HTMLElement | null>;
  chapters: EpubChapter[];
  currentChapter: EpubChapter | undefined;
  currentChapterIndex: number;
  onChapterChange(index: number): void;
  pendingAnchor: string | null;
  setPendingAnchor(anchor: string | null): void;
}

export function useEpubNavigation(options: UseEpubNavigationOptions): void;

export function useEpubTextSelection(options: {
  contentRef: React.RefObject<HTMLElement | null>;
  currentChapter: EpubChapter | undefined;
  onTextSelected(selection: TextSelectionData): void;
}): void;
```

- `EpubChapterHeader` renders the chapter title + `current / total` meta.
- `EpubChapterPagination` renders prev/next buttons with disabled states.
- `EpubViewer` composes the three hooks and two subcomponents, keeping its public props unchanged.

- [x] **Step 1:** Extract `useEpubScrollProgress` (rAF scroll, weighted progress, initial restore, chapter-change progress).
- [x] **Step 2:** Extract `useEpubNavigation` (link click interception, hash polling, pendingAnchor).
- [x] **Step 3:** Extract `useEpubTextSelection`.
- [x] **Step 4:** Extract `EpubChapterHeader` and `EpubChapterPagination`.
- [x] **Step 5:** Slim `EpubViewer.tsx` by composing hooks/subcomponents.
- [x] **Step 6:** Run existing EPUB tests (1, 9, 13, 16, 21, 22, 26, 36, 43, 45, 47, 54, 66) plus full suite; build.
- [x] **Step 7:** Commit.

```bash
git add src/hooks/useEpubScrollProgress.ts src/hooks/useEpubNavigation.ts src/hooks/useEpubTextSelection.ts src/components/epub/EpubChapterHeader.tsx src/components/epub/EpubChapterPagination.tsx src/components/EpubViewer.tsx
git commit -m "refactor: extract epub hooks and subcomponents"
```

---

### Task 10: Refactor `SettingsModal` into tab subcomponents and hooks

**Files:**

- Create: `src/hooks/useSettingsTts.ts`
- Create: `src/hooks/useSettingsReset.ts`
- Create: `src/components/settings/SettingsTypographyTab.tsx`
- Create: `src/components/settings/SettingsAppearanceTab.tsx`
- Create: `src/components/settings/SettingsSpeechTab.tsx`
- Create: `src/components/settings/SettingsShortcutsTab.tsx`
- Modify: `src/components/SettingsModal.tsx`

**Interfaces:**

```ts
export function useSettingsTts(): {
  voices: SpeechSynthesisVoice[];
  ttsState: TtsState;
  loadVoices(): void;
};
export function useSettingsReset(): {
  resetToast: boolean;
  handleReset(): void;
};
```

- Each tab subcomponent receives explicit props:
  - `SettingsTypographyTab({ settings, onUpdateSettings })`
  - `SettingsAppearanceTab({ settings, onUpdateSettings })`
  - `SettingsSpeechTab({ settings, onUpdateSettings, voices, ttsState, onTestTts })`
  - `SettingsShortcutsTab()`
- `SettingsModal` keeps modal shell, tab switching, header/footer, and delegates body rendering to the tab components.

- [x] **Step 1:** Extract `useSettingsTts` (voices loading, `ttsState` subscription, voice/rate/pitch sync).
- [x] **Step 2:** Extract `useSettingsReset` (reset toast timer).
- [x] **Step 3:** Extract `SettingsTypographyTab` from the typography JSX block.
- [x] **Step 4:** Extract `SettingsAppearanceTab` from the appearance JSX block.
- [x] **Step 5:** Extract `SettingsSpeechTab` from the speech JSX block.
- [x] **Step 6:** Extract `SettingsShortcutsTab` from the shortcuts/about JSX block.
- [x] **Step 7:** Slim `SettingsModal.tsx` to a shell composing hooks and tabs.
- [x] **Step 8:** Run full `npm test` and `npm run build`; commit.

```bash
git add src/hooks/useSettingsTts.ts src/hooks/useSettingsReset.ts src/components/settings/ src/components/SettingsModal.tsx
git commit -m "refactor: split settings modal into tab components and hooks"
```

---

### Task 11: Final verification and cleanup

**Files:**

- Whole repo (no production behavior changes).

- [x] **Step 1:** Run `npm test` and confirm 81/81.
- [x] **Step 2:** Run `npm run build` and confirm success.
- [x] **Step 3:** Run `git diff --stat` and confirm the three target components are substantially smaller.
- [x] **Step 4:** Check for dead imports/exports with `grep` (e.g. unused `safeDecode` if moved).
- [x] **Step 5:** Commit any cleanup.

```bash
git add -A
git commit -m "chore: final cleanup after component refactoring"
```

---

## Out of Scope / Future

- Adding new UI features.
- Changing `MarkdownViewerProps`, `EpubViewerProps`, or `SettingsModalProps`.
- Introducing state management libraries.
- Splitting `tests/index.test.ts` further (already done in a prior task).

---

## 执行结果（归档）

> 2026-08-25 归档自本地 SDD ledger（`.superpowers/sdd/2026-08-24-component-refactoring/progress.md`）。

- **状态**：11/11 任务完成（含 final fix wave），全量测试通过。
- **提交范围**：`a6e5190`..`1088ce4`；fix wave `1088ce4`（滚动恢复内容依赖项修复）。
- **产物**：`MarkdownViewer.tsx` 1047 → 193 行；`EpubViewer.tsx` 550 → 163 行；`SettingsModal.tsx` 1064 → 243 行；新增 9 个 hooks 与 `components/markdown|epub|settings/` 子组件目录。
- **遗留事项（deferred minors，均不阻塞）**：`useToast` 不清除前一条 toast 的计时器（快速连续调用时计时器累积）；事件委托 effect 依赖数组省略 `toggleFold` / `safeSetTimeout`（沿袭原实现）；`useSafeTimeout` 手动清理后残留过期 timer id（仅轻微内存滞留）；部分 hook 接口签名超出计划零参约定（向后兼容）。
