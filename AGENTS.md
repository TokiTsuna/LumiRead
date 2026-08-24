# Agent Guidelines

## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical 5-state triage vocabulary. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`CONTEXT.md` + `docs/adr/`). Read `CONTEXT.md` at the repo root before exploring the codebase. See `docs/agents/domain.md` for the full reading workflow and ADR handling rules.

### Engineering Skills

Adapted from [Matt Pocock's skills](https://github.com/mattpocock/skills) for the LumiRead project. These live under `docs/agents/skills/`:

- **TypeScript & React Best Practices** (`docs/agents/skills/typescript-react-best-practices.md`): Type safety, React 19 patterns, component structure, hooks rules, and LumiRead-specific conventions. Model-invoked: apply automatically when writing TypeScript/React code.
- **TDD** (`docs/agents/skills/tdd.md`): Red-green-refactor loop with Node Test Runner + vite-node. Defines test seams, anti-patterns, and domain vocabulary rules.
- **Code Review** (`docs/agents/skills/code-review.md`): Two-axis review (Standards + Spec) with Fowler smell baseline and LumiRead-specific security checks.
- **Diagnosing Bugs** (`docs/agents/skills/diagnosing-bugs.md`): Structured 6-phase debugging discipline with feedback loop construction, hypothesis ranking, and LumiRead-specific debugging tips.

Global AI coding rules are in `.cursorrules` at the repo root.

## Harness tooling

The agent workflows referenced above (SDD plans, brainstorm sessions) run on [opencode](https://opencode.ai) with the `superpowers` plugin, declared in the tracked `opencode.json`. Local-only artifacts (task briefs, review diffs, SDD ledgers) live under the gitignored `.superpowers/`; their durable conclusions must be archived back into `docs/superpowers/plans/` (see the "Execution result" sections) so the audit trail stays in-repo.
