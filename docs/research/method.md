# Method and screening criteria

Goal: find exceptional companies **before** most people do, and spend effort only where the evidence earns it. Five companies understood well beat a hundred skimmed. Everything is a draft for ollie; nothing here trades.

Claude works in short, fresh sessions. Orion's database is the memory: start with `get_research_pipeline`, save with `save_leads`, end with `save_research_run`.

## The four stages

A company stops at the first stage it fails. Check `get_research_pipeline` with `securities` before reading anything about a name.

### 1. Discovery: did something change?
Up to 40 names a run, from lists and headlines, **without opening a page for each**. Record only the company, what happened, the date, the source and why it may matter. Look for:
- results with rising margins, cash or guidance; a development company's first real sales
- contracts, grants and government money that are large next to the company's sales
- approvals, trial results, permits, policy changes
- partnerships, takeovers, split-offs, buy-backs; directors buying with real money
- shortages and growing industries: ask who supplies them, not only who is famous
- sharp falls with a reason that can be checked by a date

An event is a reason to look, never a reason to buy: in Orion's own tests events alone did not beat the market (D-082, D-085, D-060). The edge has to come from value the price has not caught up with.

### 2. Screen: eight questions, two page reads
Up to 12 a run. First a price from the last week and the last 60 days' news, because these remove most names. Then:
1. What does it do, in one sentence? 2. What happened? 3. Is it a real catalyst, or a headline? 4. Are sales, margins or cash getting better? 5. Is it large enough to change what the company is worth? 6. Could the price plausibly rise a lot? 7. Any red flag? 8. Is it in the price already?

**Kill at once:** late accounts, an auditor leaving, figures withdrawn; cash for less than a year and no funded plan; one outside party able to end the profit, unless that is the whole bet and the price shows it; a live takeover bid; a rough middle value (one results release, ten lines of sums) less than **25% above the price**.

Companies with no profit yet are not killed for that alone. Value the cash, the odds and the prize, and ask what funding is needed before the answer comes.

Record rejects too, with the reason and what would reopen them. Orion refuses a second look unless something newer happened; the screen of a company on hold is accepted, to bring its wait up to date.

### 3. Assessment: is it worth a full case?
Up to 3 a run, ten page reads each. Growth and its market, advantage over rivals, balance sheet, who runs and controls it, the catalyst and its date, why the price is wrong, and whether others have noticed. Then bear, middle and bull values (`check_rough_value` does the sums), and the stress tests: profit 10% lower, trial or approval odds halved, the key commodity at a middling price.

- **full_case**: the middle value is at least **43% above** the price (a 30% margin of safety) **and** still above the price in every stress test.
- **on_hold**: good, but waits on a price or a dated event. Always give the price or the event.
- **set_aside**: the rest.

Save the values with `save_first_looks`, then the scores with `save_leads`. An exceptional company that misses a rule may still go on: say which rule and why in the reason.

### 4. Deep research: one company at a time
In its own session. The full file from `get_research_instructions`: accounts, forecasts, valuation, bear, base and bull with odds, expected return, margin of safety, dilution, how it fails. Save research, valuation and both score drafts. Then a **different** session writes the case against it, given only the name. Record the result with `save_leads` at stage deep: why it is interesting, what should lift the price, what could go wrong and what would prove it wrong. That puts it on the ranked shortlist.

**Companies ollie already owns** and nobody has researched come first (`owned` in the deep view). The question is whether the reasons to own it still hold, not whether it is a new bargain, so neither the 43% bar nor a stress test stops the work. Say plainly what would be a reason to hold, to add or to sell, and leave the choice to ollie. Record it at stage deep: advance only if it passes the bar for a new find, otherwise park, never reject, so that the case against it is still written.

Three tools help a full case, each in proportion to what it can change:
- **Does management keep its word?** Look at `list_management_promises`. If there is no record, take **one** older document that gives guidance, record every number and date in it with `save_management_promises`, then look up how each ended. Never choose only the kept or the broken ones, and say how many the answer rests on.
- **US companies: what peers sell for.** `compare_us_peers` with peers chosen by what they do, before looking at their prices. Keep a useful one with `save_us_peer_comparison`. It checks our value and never replaces it: if the two are far apart, explain why. If its figures look wrong next to the filing, trust the filing and say so in `missed`.
- **ASX companies that spend cash:** `quarterlyCash` in `get_company_figures` gives the quarterly cash reports Orion has read. Open the report itself only for what is missing there.

**Every week, in the Sunday review:** call `list_management_promises` without a company and record, with `save_management_promises`, how the promises past their date ended, where the company has published it. Two page reads each, five promises at most; leave the rest for the next week. Company reports in PDF read well with `read_report_pages`.

## Order of work
Priority is 0 to 100: room to rise 25, not in the price yet 20, likelihood 15, catalyst 15, quality 10, holds up if wrong 10, evidence 5. It orders reading only. Two scores stay separate and unchanged: **business quality** and **opportunity** (`get_score_instructions`). A great company at a full price is not an opportunity.

75 or more, or a last sensible day within ten days, goes straight to deep research without waiting for the next session.

## Checking claims in proportion
| Stage | What is checked |
| --- | --- |
| Discovery | The event is real and dated. One source. |
| Screen | Price and its date, share count, and the one figure the answer rests on. |
| Assessment | Share count with options, net debt, what happened after the balance day, one-offs in profit: in the filing itself. |
| Deep | Every claim the verdict or a value rests on, in its primary source, before the draft is saved. The rest: a sample of one in five, all of them if one is wrong. |
| New version | Only claims that are new or changed, and any the newest results replace. |

Say plainly when something could not be checked. Never mark a claim supported without reading the passage. Label each: reported fact, company guidance, analyst estimate, our assumption, inference, speculation.

## Australia and America
About 60% of screened companies Australian, 40% American; `get_research_pipeline` says which is next. The same bar for both: the split decides where to look, never what passes. Ignore it for an exceptional company.

Extra questions for small ASX companies:
- **Cash:** months left from the newest quarterly cash report (4C or 5B). A raising is likely under about 12 months; value it after the new shares.
- **Dilution:** options, convertible notes, performance rights, and the 15% (or 25%) a year a company can issue without asking.
- **Trading:** can a few thousand dollars be bought and sold near the price? Say so when not.
- **Miners:** grade and size, study stage (scoping, pre-feasibility, feasibility), funding still to find, permits, and the value at a middling price. A resource is not a reserve.
- **Drug and device makers:** approval path, trial size, and who pays (PBS, Medicare, US insurers).
- **Reports come twice a year:** February and August for most, so a contract or a quarterly is often the first sign. Trading updates come at annual meetings in October and November.
