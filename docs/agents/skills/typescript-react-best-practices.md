# TypeScript & React Best Practices

Adapted from Matt Pocock's engineering skills for the LumiRead project.
Model-invoked: the agent should apply these practices automatically when writing or modifying TypeScript/React code.

## TypeScript Rules

### Type Safety

- `strict: true` is always on. Never weaken tsconfig strict options.
- `any` is forbidden in `src/`. In `tests/` and `electron/` boundary adapters, `any` is permitted only with a justification comment explaining why a proper type is not feasible.
- Prefer `interface` for object shapes that consumers may extend. Use `type` for unions, intersections, mapped types, and utility types.
- All public API functions must declare explicit return types. Internal helpers may rely on inference when the return type is obvious.
- Generic constraints must be explicit: `T extends Record<string, unknown>` over `T extends object`.
- Use `as const` for literal types that need to be preserved. Avoid `as` type assertions; prefer type guards and narrowing.
- Branded types for domain IDs: `type BookId = string & { readonly __brand: 'BookId' }` when identity matters.

### Module System

- Use named exports exclusively. No `export default`.
- Use `@/*` path alias for `src/` imports.
- One component per file. One context provider per file. Co-locate types with their domain module.
- Re-export public types from barrel files only when the module has a clear boundary; avoid re-exporting everything.

### Error Handling

- Use `try/catch` with typed error narrowing (`instanceof`, custom error classes).
- Never silently swallow errors. At minimum, log to console in development; surface to UI in production.
- Custom error classes extend `Error` with a `name` property for stack trace clarity.

## React 19 Rules

### Component Structure

```tsx
interface ComponentNameProps {
  // Props with TypeScript types, no `any`
  title: string;
  onAction: () => void;
  children?: React.ReactNode;
}

export function ComponentName({ title, onAction, children }: ComponentNameProps) {
  // ...
}
```

- Function components only. No class components, ever.
- Props interface at the top of the file, before the component.
- Destructure props in the function signature.
- Use `React.ReactNode` for `children` type.

### Hooks

- Never call hooks inside conditions, loops, or nested functions.
- `useEffect` always has an explicit dependency array. If you need run-once behavior, use `[]` with a comment explaining why.
- Custom hooks: `use` prefix, placed in `src/hooks/`, return a stable interface.
- `useMemo` / `useCallback`: only when there is a measurable performance benefit (passing to memoized children, expensive computations). Do not use preemptively.
- Avoid creating new object/array/function references in render body unless they are passed to a ref or consumed immediately.

### State Management

- Domain state lives in Context providers (`src/contexts/`), not in component-local state, unless the state is truly UI-only and ephemeral.
- Settings are persisted via `schemas/reader.ts` Zod models and loaded through `storage.ts`.
- Never duplicate state that already exists in a Context provider.

### Performance

- Prefer CSS containment (`contain: layout`) for heavy reading view sections.
- Virtualize long lists only when measured to be slow; do not preemptively virtualize.
- `React.memo` only when a component re-renders excessively with the same props.

## LumiRead-Specific Patterns

- Viewer components (`MarkdownViewer`, `EpubViewer`) are format-specific and never merged (ADR-0002).
- Shared pure functions (parsing, search, highlight injection, sanitization, progress, storage, fingerprint, export) live in `services/` or `utils/`.
- All HTML content passes through `sanitizeFactory` / `sanitizeConfig` (DOMPurify) before rendering.
- IndexedDB writes are serialized through `SerializedWriteQueue` to prevent concurrent write races.
- Use domain glossary terms from `CONTEXT.md` in code, tests, and comments.
