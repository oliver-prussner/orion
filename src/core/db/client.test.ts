import { describe, expect, it } from "vitest";
import { serializeDatesInRawSql } from "./client";

describe("serializeDatesInRawSql", () => {
  it("sends a Date in raw SQL as an ISO string and leaves strings alone", () => {
    const identity = (v: unknown) => v;
    const serializers: Record<string, (value: unknown) => unknown> = { "1184": identity, "1114": identity, "1082": identity, "1083": identity };
    serializeDatesInRawSql(serializers);
    expect(serializers["1184"]!(new Date("2026-12-19T23:51:08.863Z"))).toBe("2026-12-19T23:51:08.863Z");
    expect(serializers["1114"]!("2026-12-19 23:51:08")).toBe("2026-12-19 23:51:08");
    expect(serializers["1082"]!("2026-12-19")).toBe("2026-12-19");
  });
});
