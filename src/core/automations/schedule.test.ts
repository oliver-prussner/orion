import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { describeSchedule, isDue, isoWeekday } from "./schedule";

describe("automation schedules", () => {
  it("knows ISO weekdays (16 Dec 2026 is a Wednesday, 20 Dec a Sunday)", () => {
    expect(isoWeekday(plainDate("2026-12-16"))).toBe(3);
    expect(isoWeekday(plainDate("2026-12-20"))).toBe(7);
    expect(isoWeekday(plainDate("2026-12-21"))).toBe(1);
  });

  it("runs daily, on weekdays only, or on one weekday", () => {
    const wed = plainDate("2026-12-16");
    const sat = plainDate("2026-12-19");
    expect(isDue({ schedule: "daily", weekday: null }, sat)).toBe(true);
    expect(isDue({ schedule: "weekdays", weekday: null }, wed)).toBe(true);
    expect(isDue({ schedule: "weekdays", weekday: null }, sat)).toBe(false);
    expect(isDue({ schedule: "weekly", weekday: 3 }, wed)).toBe(true);
    expect(isDue({ schedule: "weekly", weekday: 3 }, sat)).toBe(false);
  });

  it("describes schedules in plain words", () => {
    expect(describeSchedule({ schedule: "weekly", weekday: 5 })).toBe("Every Friday, 9 am Sydney");
  });
});
