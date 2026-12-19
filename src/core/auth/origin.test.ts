import { describe, expect, it } from "vitest";
import { appOrigin } from "./origin";

function headersOf(values: Record<string, string>) {
  return { get: (name: string) => values[name.toLowerCase()] ?? null };
}

describe("appOrigin", () => {
  it("prefers the configured origin and drops a trailing slash", () => {
    expect(appOrigin(headersOf({ host: "evil.example" }), { NEXT_PUBLIC_APP_ORIGIN: "https://orion.example/" })).toBe("https://orion.example");
  });

  it("rejects a configured value that is not a web address", () => {
    expect(() => appOrigin(headersOf({}), { NEXT_PUBLIC_APP_ORIGIN: "orion.example" })).toThrow();
  });

  it("falls back to the request host, https unless local", () => {
    expect(appOrigin(headersOf({ host: "orion.example" }), {})).toBe("https://orion.example");
    expect(appOrigin(headersOf({ host: "localhost:3000" }), {})).toBe("http://localhost:3000");
    expect(appOrigin(headersOf({ "x-forwarded-host": "orion.example", "x-forwarded-proto": "https", host: "internal" }), {})).toBe("https://orion.example");
  });

  it("ignores a host header that is not a plain host name", () => {
    expect(appOrigin(headersOf({ host: "evil.example/path" }), {})).toBe("https://this-site");
    expect(appOrigin(headersOf({ host: "a b" }), {})).toBe("https://this-site");
    expect(appOrigin(headersOf({ host: "orion.example", "x-forwarded-proto": "javascript" }), {})).toBe("https://orion.example");
  });
});
