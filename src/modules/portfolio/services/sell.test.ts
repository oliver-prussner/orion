import { expect, it } from "vitest";
import { parseSellUnits } from "./sell";

it("reads a number of shares, empty for all", () => {
  expect(parseSellUnits("")).toBeNull();
  expect(parseSellUnits(undefined)).toBeNull();
  expect(String((parseSellUnits(" 12.5 ") as { units: unknown }).units)).toBe("12.5");
  for (const bad of ["0", "-1", "1,000", "ten"]) expect(parseSellUnits(bad)).toHaveProperty("error");
});
