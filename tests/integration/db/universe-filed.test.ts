import { beforeEach, describe, expect, it } from "vitest";
import { universeRepository } from "@/core/db/repositories/universe";
import { createTestDatabase } from "./test-database";

// Made-up filer and figures (issue #241).
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
beforeEach(async () => {
  ({ db } = await createTestDatabase());
});

const base = { cik: "1", metric: "revenue", concept: "Revenues", period: "CY2024", periodEnd: "2024-12-31" };
const ORIGINAL = "0000000001-25-000001";
const RESTATED = "0000000001-26-000001";

describe("universe figures with filing dates", () => {
  it("stores data-set figures, dates frames figures from the same filing, and reads by filing date", async () => {
    const universe = universeRepository(db);
    await universe.ensureCompanies([{ cik: "1", name: "Example Widgets Inc." }], new Date("2026-12-01T00:00:00Z"));
    // The monthly frames sync read the original figure on 1 December 2026, without a filing date.
    expect(await universe.saveFigures([{ ...base, value: "100", accession: ORIGINAL }], new Date("2026-12-01T00:00:00Z"))).toBe(1);

    // The data sets give the original filing (20 Feb 2025) and the next year's report restating it (18 Feb 2026).
    const saved = await universe.saveFiledFigures(
      [
        { ...base, value: "100", accession: ORIGINAL, filedOn: "2025-02-20" },
        { ...base, value: "95", accession: RESTATED, filedOn: "2026-02-18" },
      ],
      new Date("2026-12-24T00:00:00Z"),
    );
    expect(saved).toEqual({ inserted: 1, dated: 1 });
    // Saving the quarter again changes nothing.
    expect(await universe.saveFiledFigures([{ ...base, value: "95", accession: RESTATED, filedOn: "2026-02-18" }], new Date())).toEqual({ inserted: 0, dated: 0 });
    expect(await universe.filedSummary()).toEqual({ figures: 2, latestFiledOn: "2026-02-18" });

    const valueOn = async (knownAt?: Date) => (await universe.figures(["CY2024"], knownAt)).map((f) => f.value.toString());
    // Today: the restated figure. Before the restatement was filed: the original.
    expect(await valueOn()).toEqual(["95"]);
    expect(await valueOn(new Date("2026-01-31T00:00:00Z"))).toEqual(["100"]);
    // A filing counts from the day after it was made.
    expect(await valueOn(new Date("2025-02-20T12:00:00Z"))).toEqual([]);
    expect(await valueOn(new Date("2025-02-21T00:00:00Z"))).toEqual(["100"]);
  });
});
