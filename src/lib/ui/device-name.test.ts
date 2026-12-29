import { expect, it } from "vitest";
import { deviceName } from "./device-name";

it("names a device the way its owner would", () => {
  expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15")).toBe("iPhone");
  expect(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe("iPad");
  expect(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0)).toBe("Mac");
  expect(deviceName("Mozilla/5.0 (Linux; Android 16; Pixel 10) Chrome/147 Mobile Safari/537.36")).toBe("Android phone");
  expect(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("Windows computer");
  expect(deviceName("something else")).toBe("This device");
});
