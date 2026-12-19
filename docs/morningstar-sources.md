# Morningstar and library sources

Two sources give Orion free ASX company data and an outside analyst view (issue #255). Both are for ollie's personal use and are typed in by hand. Orion never logs in to them or scrapes them.

## 1. Morningstar DatAnalysis Premium, through State Library Victoria

What it is: financial statements, annual reports, directors' and substantial holder details for every ASX-listed company, plus delisted companies back to 1989. You need a free State Library Victoria membership (you have one), and you can use it from home. ([SLV guide](https://guides.slv.vic.gov.au/az/morningstar-datanalysis-premium), [Companies in Australia guide](https://guides.slv.vic.gov.au/companies/records))

Limits: only one person in the whole state can use it at a time. If it says the licence is busy, try again later. Saved searches and alerts don't work.

How to use it for Orion's statements file:

1. Go to the SLV guide page above and click the database link. Sign in with your SLV membership number and password.
2. Search for the company by its ASX code.
3. Open its financials and choose the **as-reported** statements, not the standardised ones.
4. In Orion, open the page "Financial statements from annual reports" (`/research/statements`) and make the instructions for the company.
5. Paste the instructions into a Claude chat. Then copy in the as-reported income statement, balance sheet and cash flow for the years you want. A table copy or screenshots both work.
6. Claude writes the file with `"copiedVia": "morningstar_datanalysis"`. The file's source is still the company's annual report, so Claude needs that report's web address and publication date. DatAnalysis links to the reports.
7. Import the file. Orion shows a warning that asks you to check a few totals against the annual report. Do that check before you rely on the numbers.

## 2. Morningstar analyst reports inside CommSec, and IBISWorld company profiles

CommSec shows Morningstar research for many ASX companies: a fair value, a moat rating and a written view. SLV also offers IBISWorld AU & NZ Enterprise Profiles from home.

These are other people's opinions. In a research file they are always:

- source type `broker_research`;
- evidence category `external_opinion` (category 5), never `verified_fact` or `company_reported`.

Use them to record what analysts think, so the research can say where Orion's view differs and why. To use one in a research chat, download or copy the report from CommSec and give it to Claude together with the research instructions. The research instructions already tell Claude how to label it.

## Rules

- Personal use only. Don't share the data, and don't put real company figures from these sources in the repository.
- If a figure matters to a decision, check it against the company's own annual report.
