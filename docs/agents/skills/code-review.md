# Code Review

Adapted from Matt Pocock's code-review skill for the LumiRead project.
Use when reviewing changes: a branch, a PR, or work-in-progress.

## Two-Axis Review

1. **Standards**: Does the code conform to this project's documented coding standards?
2. **Spec**: Does the code faithfully implement what was requested?

## Process

### 1. Understand Intent First

Read the diff / changes. Understand what problem is being solved before examining details.

### 2. Correctness

- Does it solve the stated problem?
- Edge cases: null/undefined, empty strings, concurrent access, error paths.
- Electron boundary: does it respect `contextIsolation`? Any Node.js API leaking into `src/`?
- Sanitization: does new HTML content pass through `sanitizeFactory`?

### 3. Standards Compliance

Check against these standards sources (in priority order):

1. `CONTEXT.md` — domain glossary and architecture principles
2. `docs/adr/` — architectural decisions
3. `.cursorrules` — coding standards and conventions
4. `tsconfig.json` — TypeScript strict mode settings
5. `eslint.config.js` — lint rules

#### Fowler Smell Baseline (applies on top of repo standards)

Repo standards always override the baseline. Each smell is a heuristic, not a hard violation:

- **Mysterious Name**: variable/function whose name doesn't reveal intent → rename it
- **Duplicated Code**: same logic in multiple hunks → extract shared shape
- **Feature Envy**: function reaching into another module's data more than its own → move the method
- **Data Clumps**: same fields travelling together → bundle into a type
- **Primitive Obsession**: string/number standing in for a domain concept → give it a type
- **Shotgun Surgery**: one change requires edits across many files → gather into one module
- **Divergent Change**: one file edited for several unrelated reasons → split by responsibility
- **Speculative Generality**: abstraction added for needs that don't exist yet → inline it

### 4. Maintainability

- Naming: does it use domain glossary terms from `CONTEXT.md`?
- Structure: is it in the right directory? (components/hooks/services/utils/contexts)
- Comments: are they explaining _why_, not _what_?
- Is the code simple enough that a new contributor can understand it?

### 5. Performance

- Unnecessary re-renders: new object/function references in render body?
- Unnecessary loops or allocations in hot paths (parsing, search, sanitization)?
- Memory: are event listeners and intervals properly cleaned up?

### 6. Testing

- Are new public APIs covered by tests?
- Do tests verify behavior, not implementation?
- Is the new test file registered in `tests/index.test.ts`?
- Do test names use domain vocabulary?

## Severity Levels

- **HIGH**: Bug, data loss risk, security vulnerability, Electron sandbox escape
- **MEDIUM**: Maintainability concern, missing edge case, ADR violation
- **LOW**: Style nit, minor suggestion

## Output Format

```
**[Severity: HIGH/MEDIUM/LOW]** title
- What's wrong
- Why it matters
- Concrete fix suggestion
```

## LumiRead-Specific Checks

- [ ] No `nodeIntegration: true` or `contextIsolation: false` introduced
- [ ] No direct Node.js API imports in `src/`
- [ ] HTML content passes through sanitization
- [ ] IndexedDB writes go through `SerializedWriteQueue`
- [ ] Domain terms match `CONTEXT.md` glossary
- [ ] ADR decisions are respected (especially ADR-0002: separate Viewers)
- [ ] New test files registered in `tests/index.test.ts`
