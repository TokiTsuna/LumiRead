# Runtime Library Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Add `yaml` and `zod` as runtime dependencies to make Frontmatter parsing robust and protect persisted IndexedDB data from invalid shapes. EPUB full-text search candidate chapter filtering with MiniSearch is deferred (see Task 3).

**Architecture:**

- Replace the hand-rolled YAML subset in `extractFrontmatter` with the `yaml` package while keeping the existing public API.
- Introduce a new `src/schemas/reader.ts` module containing Zod schemas and safe-parse helpers; use them in `StorageService` read paths so invalid persisted records degrade gracefully.
- MiniSearch per-book EPUB chapter candidate filtering — deferred; not part of this plan's active implementation (see Task 3).

**Tech Stack:** TypeScript, Node Test Runner, `yaml`, `zod` (`minisearch` deferred).

**Spec:** This plan implements the runtime-library recommendations from the project audit discussion. No separate spec document exists yet; this plan is the executable spec.

## Global Constraints

- Only add `yaml` and `zod` as new runtime dependencies; `minisearch` is deferred.
- Must preserve existing public APIs: `extractFrontmatter`, `parseMarkdown`, `searchDocument`, `StorageService`, `getCachedChapterPlainText`, `clearChapterSearchCache`.
- All existing tests must continue to pass (currently 79/79).
- All new code must pass `npm test` and `npm run build`.
- Keep the app offline-first: no network calls, no telemetry.
- Follow existing project patterns: pure functions in `services`/`utils`, tests appended to `tests/unit.test.ts` (or split later, not in this plan).

---

### Task 1: Full YAML Frontmatter Parsing

**Files:**

- Modify: `src/services/markdownParser.ts`
- Test: `tests/unit.test.ts`

**Interfaces:**

- Consumes: nothing new.
- Produces: `extractFrontmatter(markdown: string): { content: string; frontmatter: Record<string, any> | null }` — same signature as today, but now supports full YAML.
- `parseMarkdown` continues to consume `extractFrontmatter` unchanged.

- [x] **Step 1: Write the failing test**

Append to `tests/unit.test.ts` before `test.after`:

```ts
test('80. Frontmatter 完整 YAML 解析（多行字符串/嵌套/复杂类型）', async () => {
  const { parseMarkdown } = await import('../src/services/markdownParser.ts');

  const md = `---
title: 复杂文档
description: |
  第一行
  第二行
tags:
  - a
  - b
meta:
  author: Lumi
  nested:
    enabled: true
---
正文`;

  const res = parseMarkdown(md);
  assert.equal(res.frontmatter?.title, '复杂文档');
  assert.equal(res.frontmatter?.description, '第一行\n第二行\n');
  assert.deepEqual(res.frontmatter?.tags, ['a', 'b']);
  assert.equal(res.frontmatter?.meta.author, 'Lumi');
  assert.equal(res.frontmatter?.meta.nested.enabled, true);
});
```

- [x] **Step 2: Run the test to verify it fails**

Run: `npm test -- --test-name-pattern="80\."` or `npm test`
Expected: the new test fails because the current parser cannot parse block scalars or nested objects correctly.

- [x] **Step 3: Add the `yaml` dependency**

```bash
npm install yaml
```

- [x] **Step 4: Replace the Frontmatter parser body**

In `src/services/markdownParser.ts`, add the import:

```ts
import { parse as parseYaml } from 'yaml';
```

Replace the body of `extractFrontmatter` with:

```ts
export function extractFrontmatter(markdown: string): {
  content: string;
  frontmatter: Record<string, any> | null;
} {
  const frontmatterRegex = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
  const match = markdown.match(frontmatterRegex);

  if (!match) {
    return { content: markdown, frontmatter: null };
  }

  const rawYaml = match[1];
  const content = markdown.slice(match[0].length);

  let parsed: unknown;
  try {
    parsed = parseYaml(rawYaml);
  } catch {
    return { content, frontmatter: null };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { content, frontmatter: null };
  }

  const record = parsed as Record<string, any>;
  return {
    content,
    frontmatter: Object.keys(record).length > 0 ? record : null,
  };
}
```

Remove the now-unused `stripComment`, `parseScalar`, `stack`, and `currentArray` parsing code inside `extractFrontmatter`.

- [x] **Step 5: Run all tests to verify they pass**

Run: `npm test`
Expected: all tests pass, including existing Frontmatter tests 7, 75, 76, 77 and the new test 80.

- [x] **Step 6: Commit**

```bash
git add src/services/markdownParser.ts tests/unit.test.ts package.json package-lock.json
git commit -m "feat: parse Frontmatter with full YAML support"
```

---

### Task 2: Zod Schemas and Safe Persisted-Data Validation

**Files:**

- Create: `src/schemas/reader.ts`
- Modify: `src/services/storage.ts`
- Test: `tests/unit.test.ts`

**Interfaces:**

- Consumes: `ReaderSettings`, `BookMetadata`, `Highlight`, `Bookmark` from `src/types/reader.ts`.
- Produces:
  - `settingsSchema`
  - `bookMetadataSchema`
  - `highlightSchema`
  - `bookmarkSchema`
  - `parseSettings(value: unknown): Partial<ReaderSettings>`
  - `parseBookMetadata(value: unknown): BookMetadata | null`
  - `parseHighlight(value: unknown): Highlight | null`
  - `parseBookmark(value: unknown): Bookmark | null`
- `StorageService` consumes these helpers in `getSettings`, `getAllBooks`, `getHighlights`, and `getBookmarks`.

- [x] **Step 1: Write the failing test**

Append to `tests/unit.test.ts`:

```ts
test('81. Zod 校验设置与持久化模型', async () => {
  const { parseSettings, parseBookMetadata, parseHighlight, parseBookmark } =
    await import('../src/schemas/reader.ts');

  assert.deepEqual(parseSettings({ theme: 'dark' }), { theme: 'dark' });
  assert.deepEqual(parseSettings({ theme: 'neon' }), {});

  const validMeta = parseBookMetadata({
    id: 'b-1',
    title: 'Test',
    format: 'markdown',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  });
  assert.equal(validMeta?.id, 'b-1');
  assert.equal(parseBookMetadata({ id: 'b-1' }), null);

  assert.equal(
    parseHighlight({ id: 'h-1', bookId: 'b-1', text: 'x', color: 'red', createdAt: 1 }),
    null,
  );
  assert.equal(
    parseBookmark({ id: 'bm-1', bookId: 'b-1', title: 't', location: '10', createdAt: 1 })
      ?.location,
    '10',
  );
});
```

- [x] **Step 2: Run the test to verify it fails**

Run: `npm test`
Expected: the new test fails because `src/schemas/reader.ts` does not exist.

- [x] **Step 3: Add the `zod` dependency**

```bash
npm install zod
```

- [x] **Step 4: Create `src/schemas/reader.ts`**

```ts
import { z } from 'zod';
import { Bookmark, BookMetadata, Highlight, ReaderSettings } from '../types/reader';

export const settingsSchema = z
  .object({
    theme: z.enum(['paper', 'sepia', 'dark', 'forest', 'amber']).optional(),
    fontFamily: z.enum(['sans', 'serif', 'mono', 'kaiti']).optional(),
    fontSize: z.number().min(12).max(36).optional(),
    lineHeight: z.number().min(1.2).max(2.5).optional(),
    letterSpacing: z.number().min(0).max(4).optional(),
    paragraphSpacing: z.number().min(0.5).max(2.5).optional(),
    maxWidth: z.number().min(600).max(1400).optional(),
    textAlign: z.enum(['left', 'justify']).optional(),
    readingMode: z.enum(['scroll', 'paginated']).optional(),
    enableMermaid: z.boolean().optional(),
    ttsRate: z.number().min(0.5).max(2.5).optional(),
    ttsPitch: z.number().min(0.5).max(1.5).optional(),
    ttsVoice: z.string().optional(),
  })
  .passthrough();

export const bookMetadataSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    author: z.string().optional(),
    description: z.string().optional(),
    sourcePath: z.string().optional(),
    format: z.enum(['markdown', 'epub', 'txt']),
    fileSize: z.number(),
    coverUrl: z.string().optional(),
    addedAt: z.number(),
    lastReadAt: z.number(),
    readingProgress: z.number().min(0).max(100),
    totalChapters: z.number().optional(),
    currentChapterIndex: z.number().optional(),
    currentLocation: z.string().optional(),
    wordCount: z.number().optional(),
  })
  .passthrough();

export const highlightSchema = z
  .object({
    id: z.string(),
    bookId: z.string(),
    text: z.string(),
    color: z.enum(['yellow', 'green', 'blue', 'pink', 'purple']),
    note: z.string().optional(),
    chapterHref: z.string().optional(),
    targetId: z.string().optional(),
    occurrenceIndex: z.number().optional(),
    range: z
      .object({
        startOffset: z.number().optional(),
        endOffset: z.number().optional(),
        occurrenceIndex: z.number().optional(),
        containerId: z.string().optional(),
      })
      .optional(),
    createdAt: z.number(),
  })
  .passthrough();

export const bookmarkSchema = z
  .object({
    id: z.string(),
    bookId: z.string(),
    title: z.string(),
    chapterTitle: z.string().optional(),
    location: z.string(),
    chapterIndex: z.number().optional(),
    chapterLocalPercent: z.number().optional(),
    createdAt: z.number(),
  })
  .passthrough();

export function parseSettings(value: unknown): Partial<ReaderSettings> {
  const result = settingsSchema.safeParse(value);
  return result.success ? result.data : {};
}

export function parseBookMetadata(value: unknown): BookMetadata | null {
  const result = bookMetadataSchema.safeParse(value);
  return result.success ? (result.data as BookMetadata) : null;
}

export function parseHighlight(value: unknown): Highlight | null {
  const result = highlightSchema.safeParse(value);
  return result.success ? (result.data as Highlight) : null;
}

export function parseBookmark(value: unknown): Bookmark | null {
  const result = bookmarkSchema.safeParse(value);
  return result.success ? (result.data as Bookmark) : null;
}
```

- [x] **Step 5: Wire schemas into `StorageService`**

In `src/services/storage.ts`, add imports:

```ts
import { parseBookmark, parseBookMetadata, parseHighlight, parseSettings } from '../schemas/reader';
```

Modify `getSettings`:

```ts
async getSettings(): Promise<ReaderSettings> {
  try {
    const db = await getDB();
    const saved = await db.get('settings', 'current');
    return saved ? { ...DEFAULT_SETTINGS, ...parseSettings(saved) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}
```

Modify `getAllBooks` so both the `bookMeta` path and lazy migration filter invalid records:

```ts
async getAllBooks(): Promise<BookMetadata[]> {
  const db = await getDB();
  const metas = await db.getAllFromIndex('bookMeta', 'by-lastRead');
  if (metas.length > 0) {
    return metas
      .reverse()
      .map(parseBookMetadata)
      .filter((b): b is BookMetadata => b !== null);
  }

  const books = await db.getAllFromIndex('books', 'by-lastRead');
  const legacy = books
    .reverse()
    .map(({ rawContent, epubBlob, coverUrl, ...meta }) =>
      coverUrl && !coverUrl.startsWith('blob:') ? { ...meta, coverUrl } : meta
    )
    .map(parseBookMetadata)
    .filter((b): b is BookMetadata => b !== null);
  for (const meta of legacy) {
    await db.put('bookMeta', meta);
  }
  return legacy;
}
```

Modify `getHighlights`:

```ts
async getHighlights(bookId: string): Promise<Highlight[]> {
  const db = await getDB();
  const rows = await db.getAllFromIndex('highlights', 'by-bookId', bookId);
  return rows.map(parseHighlight).filter((h): h is Highlight => h !== null);
}
```

Modify `getBookmarks`:

```ts
async getBookmarks(bookId: string): Promise<Bookmark[]> {
  const db = await getDB();
  const rows = await db.getAllFromIndex('bookmarks', 'by-bookId', bookId);
  return rows.map(parseBookmark).filter((b): b is Bookmark => b !== null);
}
```

- [x] **Step 6: Run all tests to verify they pass**

Run: `npm test`
Expected: all tests pass, including new test 81 and all existing storage/search tests.

- [x] **Step 7: Commit**

```bash
git add src/schemas/reader.ts src/services/storage.ts tests/unit.test.ts package.json package-lock.json
git commit -m "feat: add Zod validation for persisted reader data"
```

---

### Task 3: MiniSearch Candidate Filtering for EPUB Search

> **Execution ruling:** This task is **deferred**. The hard candidate filter changes existing substring search semantics (e.g. query `alpha` would miss a chapter containing `alphabetic`). Correctness wins over the planned performance gain; do not implement this task as written without a substring-safe index design.

**Files:**

- Modify: `src/services/search.ts`
- Test: `tests/unit.test.ts`

**Interfaces:**

- Consumes: `EpubChapter`, `getCachedChapterPlainText`, `clearChapterSearchCache`.
- Produces:
  - `clearChapterSearchCache()` — now also clears the MiniSearch chapter index cache.
  - `getChapterSearchIndex(bookId: string, chapters: EpubChapter[]): MiniSearch` — internal helper exported for tests.
- `searchDocument` keeps its exact public signature and return type.

- [ ] **Step 1: Write the failing test**

Append to `tests/unit.test.ts`:

```ts
test('82. MiniSearch 候选章节过滤不改变 EPUB 搜索语义', async () => {
  const { searchDocument, clearChapterSearchCache } = await import('../src/services/search.ts');

  const book = {
    id: 'mini-search-book',
    title: 'Mini Search Book',
    format: 'epub' as const,
    fileSize: 100,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
  };

  const chapters = [
    {
      id: 'ch-1',
      title: 'Alpha',
      href: 'OEBPS/ch1.xhtml',
      htmlContent: '<p>The quick brown fox jumps over the lazy dog.</p>',
      order: 0,
    },
    {
      id: 'ch-2',
      title: 'Beta',
      href: 'OEBPS/ch2.xhtml',
      htmlContent: '<p>Quantum entanglement is a fascinating topic.</p>',
      order: 1,
    },
  ];

  clearChapterSearchCache();
  const fox = searchDocument(book, undefined, chapters, 'fox');
  assert.equal(fox.length, 1);
  assert.equal(fox[0].chapterIndex, 0);

  const quantum = searchDocument(book, undefined, chapters, 'quantum');
  assert.equal(quantum.length, 1);
  assert.equal(quantum[0].chapterIndex, 1);

  const missing = searchDocument(book, undefined, chapters, 'nonexistent');
  assert.equal(missing.length, 0);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm test`
Expected: this test may pass with the current linear search, so it is a **characterization test** that must continue passing after the MiniSearch refactor. To prove the new code path is exercised, also run existing EPUB search tests (tests 4, 19, 44, 82).

- [ ] **Step 3: Add the `minisearch` dependency**

```bash
npm install minisearch
```

- [ ] **Step 4: Add MiniSearch index cache to `src/services/search.ts`**

Add imports:

```ts
import MiniSearch from 'minisearch';
```

Add a new module-level cache after `chapterPlainTextCache`:

```ts
const chapterSearchIndexCache = new Map<string, MiniSearch>();
const MAX_SEARCH_INDEX_CACHE_SIZE = 20;
```

Add a tokenizer that handles both Latin words and CJK characters:

```ts
function searchTokenizer(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+|[\u4e00-\u9fa5]/g) || [];
}
```

Add the index getter:

```ts
export function getChapterSearchIndex(bookId: string, chapters: EpubChapter[]): MiniSearch {
  const cached = chapterSearchIndexCache.get(bookId);
  if (cached) return cached;

  const mini = new MiniSearch({
    fields: ['title', 'text'],
    storeFields: ['index'],
    tokenize: searchTokenizer,
    processTerm: term => term,
  });

  const docs = chapters.map((ch, index) => ({
    id: String(index),
    title: ch.title,
    text: getCachedChapterPlainText(ch, bookId),
    index,
  }));
  mini.addAll(docs);

  if (chapterSearchIndexCache.size >= MAX_SEARCH_INDEX_CACHE_SIZE) {
    const oldestKey = chapterSearchIndexCache.keys().next().value;
    if (oldestKey) chapterSearchIndexCache.delete(oldestKey);
  }
  chapterSearchIndexCache.set(bookId, mini);
  return mini;
}
```

Modify `clearChapterSearchCache`:

```ts
export function clearChapterSearchCache(): void {
  chapterPlainTextCache.clear();
  chapterSearchIndexCache.clear();
}
```

- [ ] **Step 5: Use the index as a candidate filter in `searchDocument`**

In the `else if (book.format === 'epub' && chapters)` branch, before the chapter loop:

```ts
const mini = getChapterSearchIndex(book.id, chapters);
const miniHits = mini.search(cleanQuery);
// Fall back to scanning all chapters when MiniSearch returns no candidate hits
// (e.g. punctuation-only queries) so the linear search semantics stay unchanged.
const candidateChapters = miniHits.length > 0 ? new Set(miniHits.map(r => Number(r.id))) : null;
```

Then wrap the chapter loop with the filter:

```ts
for (let chIdx = 0; chIdx < chapters.length; chIdx++) {
  if (candidateChapters && !candidateChapters.has(chIdx)) continue;
  // ... existing per-chapter linear search ...
}
```

Keep the existing linear search inside each candidate chapter unchanged so snippets and `matchIndex` semantics stay identical.

- [ ] **Step 6: Run all tests to verify they pass**

Run: `npm test`
Expected: all tests pass, including the new test 82 and all existing EPUB search tests.

- [ ] **Step 7: Run the production build**

Run: `npm run build`
Expected: TypeScript compiles and Vite build succeeds.

- [ ] **Step 8: Commit**

```bash
git add src/services/search.ts tests/unit.test.ts package.json package-lock.json
git commit -m "feat: add MiniSearch candidate filtering for EPUB search"
```

---

## Out of Scope / Future Separate Plans

- MiniSearch EPUB search indexing — deferred: hard candidate filtering breaks substring search semantics; needs a substring-safe index design before revisiting.
- `electron-updater` automatic updates — deployment/ops concern, separate plan.
- `electron-log` production logging — small standalone task, can be folded into a future release-hardening plan.
- Splitting `tests/unit.test.ts` — test infrastructure refactor, separate plan.
- Elysia sync server — already explored in `docs/elysia-exploration.md`, separate initiative if pursued.

---

## 执行结果（归档）

> 2026-08-25 归档自本地 SDD ledger（`.superpowers/sdd/2026-08-24-runtime-library-hardening/progress.md`）。

- **状态**：Task 1 / Task 2 完成；Task 3（MiniSearch 候选过滤）**parked** —— 硬候选过滤会破坏子串搜索语义（查询 `alpha` 漏掉 `alphabetic`），实现提交 `15d6c86` 已被 `2e97bc9` revert，待子串安全索引设计后另立计划（其 8 个 checkbox 保持未勾）。
- **提交范围**：`796706a`..`5e8e613`；Task 1 `d015fd5`（完整 YAML Frontmatter）、Task 2 `2dcb97a`（Zod 持久化校验）、fix wave `5e8e613`（`getAllBooks` 全部 bookMeta 无效时回退 legacy migration）。
- **测试基线**：计划撰写时 79/79 → 完成时 81/81（新增用例 80、81）。
- **遗留事项（deferred minors，均不阻塞）**：无效 YAML 静默剥离 frontmatter 返回 null（按 brief 约定，未测试）；frontmatter 分隔符正则遇块标量内未缩进 `---` 可能提前截断（沿袭问题）；schema parse helpers 使用 `as` 断言而非 z.infer 派生类型（有漂移风险）；`getAllBooks` 过滤无效 bookMeta 行但未隔离或删除。
