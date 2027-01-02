import { describe, expect, it } from "vitest";
import type { JobContext } from "../runner";
import { compressRawResponsesHandler } from "./compress-raw-responses";

describe("compressRawResponsesHandler", () => {
  it("compresses bodies older than a month, a batch at a time", async () => {
    const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
    const calls: [string, number][] = [];
    const handler = compressRawResponsesHandler({
      now: () => new Date("2027-12-19T00:00:00Z"),
      compress: async (before, limit) => {
        calls.push([before.toISOString(), limit]);
        return 3;
      },
    });
    expect(await handler(ctx)).toEqual({ before: "2027-11-19T00:00:00.000Z", compressed: 3 });
    expect(calls).toEqual([["2027-11-19T00:00:00.000Z", 100]]);
  });
});
