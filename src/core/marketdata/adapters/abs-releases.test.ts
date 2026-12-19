import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { InMemoryRawResponseStore } from "../raw-store";
import { ABS_HEADLINE_SERIES, fetchAbsSeries, parseAbsCsv } from "./abs-releases";

// Recorded ABS Data API responses (2026-12-19, provider evaluation part `macro`).
const fixture = (flow: string) => readFileSync(new URL(`./fixtures/abs-${flow}-latest.csv`, import.meta.url), "utf8");

describe("ABS headline releases", () => {
  it("reads the two newest observations of each headline series, newest first", () => {
    const read = (flow: string) => parseAbsCsv({ body: fixture(flow) }).map((o) => [o.period, o.value.toString()]);
    expect(read("cpi")).toEqual([
      ["2026-10", "4.9"],
      ["2026-09", "4.3"],
    ]);
    expect(read("lf")).toEqual([
      ["2026-11", "4.83083193"],
      ["2026-10", "4.86222005"],
    ]);
    expect(read("ana_agg")[0]).toEqual(["2026-Q3", "0.3"]);
    expect(read("wpi")[0]).toEqual(["2026-Q3", "3.5"]);
  });

  it("keeps quoted commas in labels and fails loudly on an unexpected layout", () => {
    const quoted = 'DATAFLOW,X: Index,TIME_PERIOD: Time Period,OBS_VALUE\nABS:X(1.0.0),"20004: Furnishings, household equipment",2026-10,1.5\n';
    expect(parseAbsCsv({ body: quoted })[0]!.value.toString()).toBe("1.5");
    expect(() => parseAbsCsv({ body: "DATAFLOW,VALUE\nx,1\n" })).toThrow(/TIME_PERIOD/);
    expect(() => parseAbsCsv({ body: fixture("cpi").replace(",4.9,", ",n/a,") })).toThrow(/bad ABS value/);
  });

  it("asks for the series' SDMX-CSV and reuses the stored copy", async () => {
    const store = new InMemoryRawResponseStore();
    const asked: string[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      asked.push(`${url} ${(init?.headers as Record<string, string>).Accept}`);
      return new Response(fixture("cpi"), { status: 200, headers: { "content-type": "text/csv" } });
    }) as never;
    const cpi = ABS_HEADLINE_SERIES.find((s) => s.id === "cpi")!;
    await fetchAbsSeries({ store, fetchImpl }, cpi);
    const again = await fetchAbsSeries({ store, fetchImpl }, cpi);
    expect(again.data[0]!.period).toBe("2026-10");
    expect(asked).toEqual(["https://data.api.abs.gov.au/rest/data/ABS,CPI/3.10001.10.50.M?lastNObservations=2&dimensionAtObservation=AllDimensions application/vnd.sdmx.data+csv;labels=both"]);
  });
});
