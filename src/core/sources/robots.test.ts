import { describe, expect, it } from "vitest";
import { robotsAllow } from "./robots";

describe("robotsAllow", () => {
  it("allows everything when there are no rules or an empty disallow", () => {
    expect(robotsAllow("", "orion", "/a.pdf")).toBe(true);
    expect(robotsAllow("User-agent: *\nDisallow:", "orion", "/a.pdf")).toBe(true);
  });

  it("follows the group for everyone, the longest rule winning", () => {
    const text = "User-agent: *\nDisallow: /wp-content/\nAllow: /wp-content/uploads/ # reports";
    expect(robotsAllow(text, "orion", "/wp-content/themes/x.js")).toBe(false);
    expect(robotsAllow(text, "orion", "/wp-content/uploads/report.pdf")).toBe(true);
  });

  it("uses the group that names the reader instead of the one for everyone", () => {
    const text = "User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nUser-agent: Orion\nDisallow: /private";
    expect(robotsAllow(text, "orion", "/report.pdf")).toBe(true);
    expect(robotsAllow(text, "orion", "/private/report.pdf")).toBe(false);
  });

  it("understands * and $", () => {
    const text = "User-agent: *\nDisallow: /*.pdf$\nDisallow: /a/*/b";
    expect(robotsAllow(text, "orion", "/x/report.pdf")).toBe(false);
    expect(robotsAllow(text, "orion", "/x/report.pdf?v=2")).toBe(true);
    expect(robotsAllow(text, "orion", "/a/1/2/b/c")).toBe(false);
    expect(robotsAllow(text, "orion", "/a/b")).toBe(true);
  });
});
