# How Orion looks for companies

Five short documents, kept true by the weekly review. They replace about 170 working notes, whose index alone was 20 KB in every session.

| Document | What it settles |
| --- | --- |
| [method.md](method.md) | The four stages, what each asks, when a company stops, how claims are checked. Every research session reads this. |
| [efficiency.md](efficiency.md) | Budgets, what the old way cost, and how to spend less for the same answer. |
| [lessons.md](lessons.md) | What went wrong before and the check that catches it. Read before a rough value and before deep research. |
| [sources.md](sources.md) | Where names and figures come from, which sites may never be opened, and how each source has done. |
| [changes.md](changes.md) | Every change to the above: why, what should get better, and whether it did. |

Rules for these files:

- **No company name beside a finding.** Writers of the independent case against a company can read them.
- A lesson replaces or sharpens an older one. Each file stays under about 9 KB; when one is full, the weakest lines go.
- Facts about companies live in Orion (`get_research_pipeline`, `list_first_looks`, research versions), never here.
- The numbers a program uses (limits, budgets, weights, the 60/40 split) live in `src/core/research/pipeline.ts`. Change them there and say so in changes.md.
