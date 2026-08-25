# Test-Driven Development

Adapted from Matt Pocock's TDD skill for the LumiRead project.
Model-invoked: use when building features or fixing bugs test-first.

## The Loop

TDD is: **Red → Green → Refactor** (refactor happens at code-review, not during the loop).

1. **Red**: Write a failing test that describes the desired behavior.
2. **Green**: Write the minimum code to make the test pass.
3. **Repeat**: One vertical slice at a time.

## Test Setup in LumiRead

- Framework: **Node Test Runner** + `vite-node`
- Test files: `tests/` directory, mirroring `src/` structure
  - `src/utils/linkUtils.ts` → `tests/utils/linkUtils.test.ts`
  - `src/services/search.ts` → `tests/services/search.test.ts`
- **Registration guard**: New source files MUST be registered in `tests/index.test.ts`. The guard compares disk files against registered list and fails if any are missing.
- Run single test: `npx vite-node tests/path/to/test.test.ts`
- Run all tests: `npm test`

## What Makes a Good Test

Tests verify **behavior through public interfaces**, not implementation details.

**Good**: "sanitizeFactory strips script tags from EPUB chapter HTML"
**Bad**: "sanitizeFactory calls DOMPurify.sanitize with correct config"

A good test reads like a specification. It survives refactors because it doesn't care about internal structure.

### Anti-Patterns to Avoid

- **Implementation-coupled**: Mocking internal collaborators, testing private methods. Tell: test breaks on refactor but behavior hasn't changed.
- **Tautological**: Assertion recomputes the expected value the same way the code does. Expected values must come from an independent source.
- **Horizontal slicing**: Writing all tests first, then all implementation. Work in **vertical slices**: one test → one implementation → repeat.

## Seams: Where Tests Go

A **seam** is the public boundary you test at. Tests live at seams, never against internals.

In LumiRead, key seams include:

- `services/markdownParser.ts`: parsing Markdown to HTML
- `services/epubParser.ts`: extracting chapters and TOC from EPUB
- `services/search.ts`: finding text matches across chapters
- `utils/sanitizeFactory.ts`: HTML sanitization
- `utils/htmlUtils.ts`: HTML manipulation utilities
- `utils/exporter.ts`: annotation/highlight export
- `hooks/useTocNavigation.ts`: TOC navigation logic
- `hooks/useProgress.ts`: reading progress calculation

Before writing tests, identify the seam. Ask: "What public interface am I testing?"

## Rules

- **Red before green.** Write the failing test first, then only enough code to pass it.
- **One slice at a time.** One seam, one test, one minimal implementation per cycle.
- **Test names use domain vocabulary** from `CONTEXT.md` glossary (e.g., `BookFormat`, `Highlight`, `Bookmark`, `SearchMatch`).
- **Test evidence reference**: Cite tests as "file + test name" (e.g., `tests/utils/linkUtils.test.ts` > 'URI scheme case normalization'), never by sequential number.
- **No `any` in tests** when avoidable. ESLint allows it, but prefer explicit types.
- **Refactoring is not part of the loop.** It belongs to the code-review stage.
