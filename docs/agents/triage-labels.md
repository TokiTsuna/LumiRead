# Triage Labels

Agent skills in this repo speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in our local markdown issue tracker (`.scratch/`, see `docs/agents/issue-tracker.md`).

| Role in agent skills | Label in our tracker | Meaning                                  |
| -------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`       | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`         | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`    | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`    | `ready-for-human`    | Requires human implementation            |
| `wontfix`            | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

Usage notes for this repo:

- Labels are written as a `Status:` line near the top of each issue file under `.scratch/<feature-slug>/issues/`.
- A minimal working example of the directory layout lives at `.scratch/harness-conventions-example/`.
- If a future external tracker (e.g. GitHub Issues) replaces `.scratch/`, update the right-hand column here only; agent skills keep referencing the canonical roles.
