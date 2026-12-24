import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { buildPdf } from "@/core/sources/testing/build-pdf";
import { syntheticStatement } from "@/modules/portfolio/import/fixtures/synthetic-statement";
import { syntheticNote } from "@/modules/portfolio/import/fixtures/synthetic-trade-confirmation";
import { accountState } from "@/modules/portfolio/services/account-state";
import {
  commitCommsecImport,
  ImportRefusedError,
  newSecurityFromPrintedName,
  previewCommsecImport,
} from "@/modules/portfolio/services/commsec-import";
import { createTestDatabase, createUser } from "./test-database";

// Synthetic documents with made-up values only.
const ALICE = "00000000-0000-4000-8000-0000000000a1";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
});

const deps = () => ({ portfolio: portfolioRepository(db, ALICE), securities: securityMasterRepository(db) });

describe("CommSec PDF import", () => {
  it("previews, commits, and refuses duplicates across statements and contract notes", async () => {
    const { portfolio } = deps();
    const account = await portfolio.createAccount({ name: "CommSec", broker: "CommSec", baseCurrency: "AUD" });

    // The statement has XYZ buys (2024-09-03, 2025-03-12) and an ABC sell.
    const statement = { kind: "statement" as const, fileName: "fy2025.pdf", bytes: buildPdf(syntheticStatement()) };
    const preview = await previewCommsecImport(deps(), account.id, statement);
    expect(preview.rows.map((r) => [r.draft.code, r.status, r.security.status])).toEqual([
      ["XYZ", "new", "new"],
      ["ABC", "new", "new"],
      ["XYZ", "new", "new"],
    ]);
    expect(preview.rows[0]!.security).toEqual({ status: "new", name: "EXAMPLE MINERALS LTD", type: "stock" });
    expect(preview.rows[1]!.security).toMatchObject({ name: "SAMPLE INDEX ETF UNITS", type: "etf" });
    expect(await portfolio.listTransactions(account.id)).toHaveLength(0);

    const result = await commitCommsecImport(deps(), ALICE, account.id, statement);
    expect(result.inserted).toHaveLength(3);
    expect(result.batch).toMatchObject({ source: "commsec_statement_pdf", status: "committed", rowCount: 3 });

    // Same file again: refused outright.
    await expect(commitCommsecImport(deps(), ALICE, account.id, statement)).rejects.toBeInstanceOf(ImportRefusedError);

    // A contract note for a trade the statement already had (same confirmation number): previewed as already imported, skipped on commit.
    const dupNote = {
      kind: "contract_note" as const,
      fileName: "C200000002.pdf",
      bytes: buildPdf(
        syntheticNote({
          confirmation: "200000002",
          date: "12/03/2025",
          settlement: "14/03/2025",
          fills: [["1,000", "2.105000"]],
          averagePrice: "2.105000",
          totalUnits: "1,000",
          consideration: "$2,105.00",
          total: "$2,115.00",
        }),
      ),
    };
    const dupPreview = await previewCommsecImport(deps(), account.id, dupNote);
    expect(dupPreview.rows[0]).toMatchObject({ status: "already_imported", security: { status: "matched" } });
    const dupResult = await commitCommsecImport(deps(), ALICE, account.id, dupNote);
    expect(dupResult.inserted).toHaveLength(0);
    expect(dupResult.skippedReferences).toEqual(["commsec:200000002"]);

    // A new contract note adds one buy with its settlement date, matched to the existing XYZ security.
    const newNote = { kind: "contract_note" as const, fileName: "C100000001.pdf", bytes: buildPdf(syntheticNote({ date: "02/05/2025", settlement: "06/05/2025" })) };
    const added = await commitCommsecImport(deps(), ALICE, account.id, newNote);
    expect(added.inserted[0]).toMatchObject({ type: "buy", quantity: "120", price: "8.25", amount: "990.00", fees: "10.00", settlementDate: "2025-05-06", externalReference: "commsec:100000001" });

    const ledger = await portfolio.listTransactions(account.id);
    expect(ledger).toHaveLength(4);
    const securities = await client.query<{ ticker: string }>("select ticker from securities order by ticker");
    expect(securities.rows.map((r) => r.ticker)).toEqual(["ABC", "XYZ"]);
    const audit = await client.query<{ n: number }>("select count(*)::int as n from audit_log where user_id = $1 and entity_type = 'transactions'", [ALICE]);
    expect(audit.rows[0]!.n).toBe(4);
  });

  it("stores what the document says and lets the ledger report a sell of units never bought", async () => {
    // The synthetic statement's ABC sell has no buy before it (as if bought before the statement's year).
    const { portfolio } = deps();
    const account = await portfolio.createAccount({ name: "Oversell check", broker: "CommSec", baseCurrency: "AUD" });
    // Different bytes (trailing space in the period) so it is not refused as the same file.
    const copy = buildPdf(syntheticStatement({ period: "1 JULY 2024 - 30 JUNE 2025 " }));
    await commitCommsecImport(deps(), ALICE, account.id, { kind: "statement", fileName: "copy.pdf", bytes: copy });
    await expect(accountState(portfolio, account.id)).rejects.toThrow(/ABC|sell|units/i);
  });

  it("imports a transactions CSV and skips trades already imported by another route", async () => {
    const { portfolio } = deps();
    const account = await portfolio.createAccount({ name: "CSV", broker: "CommSec", baseCurrency: "AUD" });
    const note = { kind: "contract_note" as const, fileName: "C100000005.pdf", bytes: buildPdf(syntheticNote({ confirmation: "100000005", date: "02/05/2025", settlement: "06/05/2025" })) };
    await commitCommsecImport(deps(), ALICE, account.id, note);
    const csv = [
      "Date,Reference,Details,Debit($),Credit($),Balance($)",
      "10/05/2025,C100000002,B 50 XYZ @ 8.000000  ,410.00,,0.00",
      "02/05/2025,C100000005,B 120 XYZ @ 8.250000  ,1000.00,,410.00",
      "01/05/2025,R100000009,Direct Transfer 000000 00000000 Drawer TEST,,1410.00,1410.00",
    ].join("\r\n");
    const file = { kind: "transactions_csv" as const, fileName: "Transactions.csv", bytes: new TextEncoder().encode(csv) };
    const preview = await previewCommsecImport(deps(), account.id, file);
    expect(preview.rows.map((r) => [r.draft.externalReference, r.status, r.security.status])).toEqual([
      ["commsec:100000005", "already_imported", "matched"],
      ["commsec:100000002", "new", "matched"],
    ]);
    expect(preview.notes.join(" ")).toMatch(/1 cash row/);
    const result = await commitCommsecImport(deps(), ALICE, account.id, file);
    expect(result.batch).toMatchObject({ source: "commsec_transactions_csv", status: "committed" });
    expect(result.inserted).toHaveLength(1);
    expect(result.inserted[0]).toMatchObject({ type: "buy", quantity: "50", price: "8", amount: "400.00", fees: "10.00", tradeDate: "2025-05-10" });
    expect(result.skippedReferences).toEqual(["commsec:100000005"]);
  });

  it("refuses accounts in other currencies", async () => {
    const { portfolio } = deps();
    const account = await portfolio.createAccount({ name: "USD", broker: "Other", baseCurrency: "USD" });
    await expect(previewCommsecImport(deps(), account.id, { kind: "contract_note", fileName: "x.pdf", bytes: buildPdf(syntheticNote()) })).rejects.toThrow(/AUD account/);
  });
});

describe("newSecurityFromPrintedName", () => {
  it("cleans CommSec's printed names", () => {
    expect(newSecurityFromPrintedName("SAMPLE AUSTRALIAN SHARES INDEX ETF SAMPLE AUSTRALIAN SHARES INDEX ETF")).toEqual({ name: "SAMPLE AUSTRALIAN SHARES INDEX ETF", type: "etf" });
    expect(newSecurityFromPrintedName("EXAMPLE METALS LTD ORDINARY FULLY PAID")).toEqual({ name: "EXAMPLE METALS LTD", type: "stock" });
  });
});
