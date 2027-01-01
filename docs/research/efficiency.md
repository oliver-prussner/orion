# Spending: budgets and what saves tokens

Figures are Claude's own estimates at list prices. They come out of ollie's plan and are not a bill, but the plan has limits.

## What the old way cost (29 December 2026 to 2 January 2027)
| | |
| --- | --- |
| Four research conversations | about US$2,378 in under four days |
| Spent on rereading their own long conversations | about 90% of all tokens |
| Companies looked at | 2,943 (85% outside Australia), 128 of the looks repeats |
| Worth a full case | 15: 7 of 454 ASX looks (1.5%), 8 of 2,617 others (0.3%) |
| Each company worth a full case | about US$158 |
| Claims checked | about 3,360; 3 contradicted, 30 not found |

## Budgets
| Session | At most | Takes |
| --- | --- | --- |
| Daily research | US$10 | 40 names, 12 screens, 3 assessments |
| Deep research | US$30 | one company |
| Case against | US$10 | one company |
| Weekly review | US$10 | figures, a sample of checks, one or two changes |
| A week in all | US$150 | |

- Aim: under US$50 for each company worth a full case.
- A company at priority 75 or more may take twice the budget. Say so in the run's summary. Budgets never stop an exceptional company; they stop an ordinary one from taking its place.
- Orion warns when a week or a run goes over, three daily runs find nothing, a company costs too much, the market split drifts or costs are missing. Act on a warning in the same session.
- Spare budget is not a target. Stop when what is left is not promising.

## First run of the new way (2 January 2027)
About US$6.40: 29 new names, 12 screened, 1 valued, none worth a full case. Part of it went on faults that are now fixed. One run proves nothing about quality.

## What saves most
1. **Short sessions.** Never keep one conversation going for days, and never wake an old one to do new work. The register carries everything over.
2. Ask the cheapest question that can end it: price, then news, then one results release, then the rough value.
3. One call for many companies: `get_us_fact_sheets` (25), `get_asx_closes` (60), `get_us_closes` (20). About US$0.06 a company this way against about US$0.80 by hand.
4. Ask `read_web_page` for terms, not whole documents. Do not read a page twice.
5. No second value for a company far under the bar, and no check of claims that did not change.
6. Load only method.md, then lessons.md at the stage that needs it. Do not load old logs.
7. Do not write a file that repeats what was saved in Orion.
