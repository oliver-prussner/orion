import { describe, expect, it } from "vitest";
import { ProviderError } from "./errors";
import { fetchProviderText } from "./http";

describe("fetchProviderText", () => {
  it("treats an answer cut short like no answer, so callers can try again", async () => {
    const cut = new Response(new ReadableStream({ start: (c) => c.error(new TypeError("terminated")) }));
    const error = await fetchProviderText("sec-edgar", "https://example.com/a", "GET example.com/a", { fetchImpl: async () => cut }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ kind: "unavailable", retryable: true });
  });
});
