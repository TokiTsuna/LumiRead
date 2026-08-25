# Diagnosing Bugs

Adapted from Matt Pocock's diagnosing-bugs skill for the LumiRead project.
Use when investigating hard bugs, unexpected behavior, or performance regressions.

## Discipline

A structured loop for hard bugs. Skip phases only when explicitly justified.

Before starting, read `CONTEXT.md` to get a clear mental model of the relevant modules. Check `docs/adr/` for decisions in the area you're touching.

## Phase 1: Build a Feedback Loop

**This is the skill.** If you have a tight pass/fail signal for the bug, you will find the cause. If you don't, no amount of staring at code will save you.

### Ways to Construct a Feedback Loop (in order of preference)

1. **Failing test** at the seam that reaches the bug (unit or integration in `tests/`)
2. **Vite dev server** reproduction with specific file input
3. **CLI invocation**: run a parser/service directly with fixture input
4. **Electron dev mode**: `npm run dev` with a specific test file loaded
5. **Throwaway harness**: minimal subset of the system exercising the bug path

### Tighten the Loop

- Can it run faster? (Skip unrelated init, narrow scope)
- Is the signal sharper? (Assert on the specific symptom, not "didn't crash")
- Is it deterministic? (Pin inputs, isolate state)

### Completion Criterion

Phase 1 is done when you can name **one command** that:

- [ ] Goes red on this specific bug
- [ ] Is deterministic (same result every run)
- [ ] Runs in seconds, not minutes
- [ ] Can run unattended

If you catch yourself reading code to build a theory before this command exists, **stop**. No red-capable command, no Phase 2.

## Phase 2: Reproduce + Minimize

- [ ] The loop produces the failure mode the **user** described, not a different nearby failure
- [ ] The failure is reproducible across multiple runs
- [ ] You have captured the exact symptom (error message, wrong output, slow timing)

### Minimize

Shrink to the **smallest scenario that still goes red**. Cut inputs, callers, config, and steps one at a time, re-running after each cut. Keep only what's load-bearing.

Done when **every remaining element is load-bearing**: removing any one makes the loop go green.

## Phase 3: Hypothesize

Generate **3-5 ranked hypotheses** before testing any. Each must be falsifiable:

> "If X is the cause, then changing Y will make the bug disappear."

Show the ranked list to the user before testing. They often have domain knowledge that re-ranks instantly.

## Phase 4: Instrument

Each probe maps to a specific prediction from Phase 3. **Change one variable at a time.**

Tool preference:

1. **Debugger / DevTools** inspection. One breakpoint beats ten logs.
2. **Targeted `console.debug`** at boundaries that distinguish hypotheses.
3. Never "log everything and grep".

Tag every debug log with a unique prefix: `[DEBUG-a4f2]`. Clean up at the end with a single grep.

### Performance Regressions

For performance issues, logs are usually wrong. Instead:

1. Establish a baseline measurement (`performance.now()`, profiler)
2. Bisect to find the regression point
3. Measure first, fix second

## Phase 5: Fix + Regression Test

Write the regression test **before the fix** at the correct seam.

1. Turn the minimized repro into a failing test
2. Watch it fail
3. Apply the fix
4. Watch it pass
5. Re-run the Phase 1 loop against the original scenario

## Phase 6: Cleanup

Required before declaring done:

- [ ] Original repro no longer reproduces
- [ ] Regression test passes
- [ ] All `[DEBUG-...]` instrumentation removed
- [ ] Throwaway prototypes deleted
- [ ] The correct hypothesis is documented (commit message or comment)

## LumiRead-Specific Debugging Tips

- **EPUB parsing issues**: Check `services/epubParser.ts` first; most bugs are encoding-related. See `utils/encodingUtils.ts`.
- **Markdown rendering**: Check `services/markdownParser.ts` and the sanitize pipeline (`utils/sanitizeFactory.ts`).
- **Progress tracking**: Check `hooks/useMarkdownScrollProgress.ts` or `hooks/useEpubScrollProgress.ts` depending on format.
- **Electron IPC**: Check `electron/main.ts` and `electron/preload.ts`; verify `window.electronAPI` type in `src/types/electron.d.ts`.
- **IndexedDB race conditions**: Verify writes go through `utils/writeQueue.ts`.
- **Mermaid rendering**: Check `hooks/useMermaidHydration.ts` and `services/mermaidService.ts`.
