import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { loadCalendar } from "@/core/catalysts/load";
import { providerResponsesRepository } from "@/core/db/repositories/provider-responses";
import { secReportDates } from "@/core/db/repositories/sec-report-dates";
import { plainDate } from "@/core/finance";
import { createTestDatabase, createUser } from "./test-database";

// Made-up company and filings.
const ALICE = "00000000-0000-4000-8000-00000000000a";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let usa: string;
let other: string;

const list = (rows: [form: string, filed: string, reported: string, items: string][]) =>
  JSON.stringify({ cik: 42, filings: { recent: { form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), reportDate: rows.map((r) => r[2]), items: rows.map((r) => r[3]) } } });

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('NYSE', 'XNYS', 'NYSE', 'US', 'USD', 'America/New_York') on conflict do nothing`);
  const rows = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, t, t, 'stock', 'USD' from exchanges, (values ('AAAA'), ('BBBB')) v(t) where code = 'NYSE' order by t returning id`);
  [usa, other] = rows.rows.map((r) => r.id) as [string, string];
  await client.query(`insert into security_identifiers (security_id, provider, symbol, valid_from) values ($1, 'sec-edgar', '42', '2020-01-01')`, [usa]);
  const store = providerResponsesRepository(db);
  const save = (body: string, at: string) => store.save({ provider: "sec-edgar", requestKey: "submissions/0000000042", request: "GET", contentType: "application/json", body, licence: "public", retrievedAt: new Date(at) });
  await save(list([["8-K", "2026-01-05", "2026-01-05", "2.02"]]), "2026-06-01T00:00:00Z");
  await save(
    list([
      ["8-K", "2026-12-01", "2026-12-01", "5.02,9.01"],
      ["10-Q", "2026-11-02", "2026-09-30", ""],
      ["8-K", "2026-10-28", "2026-10-28", "2.02,9.01"],
      ["10-K", "2026-02-12", "2025-12-31", ""],
      ["8-K", "2026-01-28", "2026-01-28", "2.02, 9.01"],
      ["8-K", "2024-01-30", "2024-01-30", "2.02"],
    ]),
    "2026-12-20T00:00:00Z",
  );
});

describe("secReportDates", () => {
  it("reads results announcements and reports from the newest list only", async () => {
    expect(await secReportDates(db, [usa, other], plainDate("2025-06-01"))).toEqual([
      { securityId: usa, kind: "earnings", date: "2026-01-28", reportDate: "2026-01-28" },
      { securityId: usa, kind: "annual_filing", date: "2026-02-12", reportDate: "2025-12-31" },
      { securityId: usa, kind: "earnings", date: "2026-10-28", reportDate: "2026-10-28" },
      { securityId: usa, kind: "quarterly_filing", date: "2026-11-02", reportDate: "2026-09-30" },
    ]);
    expect(await secReportDates(db, [], plainDate("2025-06-01"))).toEqual([]);
  });

  it("puts the coming results on the calendar", async () => {
    const got = await loadCalendar(db, ALICE, plainDate("2026-12-29"), plainDate("2026-12-29"), plainDate("2027-03-31"), { securityIds: [usa] });
    expect(got.map((e) => [e.kind, e.eventDate, e.title])).toEqual([["results", "2027-01-27", "Results, period ended 31 December 2026 (expected)"]]);
  });
});
