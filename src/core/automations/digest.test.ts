import { describe, expect, it } from "vitest";
import { dailyDigest } from "./digest";

const NOW = new Date("2027-01-10T00:00:00Z");

function alert(id: string, level: "act_now" | "review_today" | "for_record", createdAt: string, extra: { read?: boolean; dismissed?: boolean; pushed?: boolean } = {}) {
  return {
    id,
    level,
    materiality: "material" as const,
    title: `Alert ${id}`,
    reason: `Because ${id}`,
    securityId: null,
    createdAt: new Date(createdAt),
    readAt: extra.read ? new Date("2027-01-09T00:00:00Z") : null,
    dismissedAt: extra.dismissed ? new Date("2027-01-09T00:00:00Z") : null,
    pushedAt: extra.pushed ? new Date(createdAt) : null,
  };
}

describe("dailyDigest", () => {
  it("lists unread act-now then review-today alerts of the last seven days, newest first", () => {
    const d = dailyDigest(
      [
        alert("a", "review_today", "2027-01-08T01:00:00Z"),
        alert("b", "act_now", "2027-01-09T01:00:00Z", { pushed: true }),
        alert("c", "review_today", "2027-01-09T05:00:00Z"),
        alert("d", "for_record", "2027-01-09T05:00:00Z"),
        alert("e", "review_today", "2027-01-02T23:59:59Z"), // older than seven days
        alert("f", "act_now", "2027-01-09T02:00:00Z", { read: true }),
        alert("g", "review_today", "2027-01-09T02:00:00Z", { dismissed: true }),
      ],
      NOW,
    );
    expect(d.actNow.map((i) => i.id)).toEqual(["b"]);
    expect(d.actNow[0]!.pushed).toBe(true);
    expect(d.reviewToday.map((i) => i.id)).toEqual(["c", "a"]);
    expect(d.forTheRecord).toBe(1);
    expect(d.headline).toBe("1 alert to act on now, 2 alerts to review today.");
  });

  it("says so when nothing needs ollie", () => {
    const d = dailyDigest([alert("d", "for_record", "2027-01-09T05:00:00Z")], NOW);
    expect(d).toMatchObject({ actNow: [], reviewToday: [], forTheRecord: 1, headline: "Nothing needs you today." });
  });

  it("adds scheduled job and stale data problems to the headline", () => {
    const problem = { kind: "job-failing" as const, subject: "sync-fx", text: "Scheduled job sync-fx has failed 2 runs in a row." };
    const d = dailyDigest([], NOW, [problem]);
    expect(d.dataHealth).toEqual([problem]);
    expect(d.headline).toBe("1 data or job problem to check.");
  });

  it("adds companies to re-research to the headline", () => {
    const item = { securityId: "s1", code: "ABC", name: "ABC Ltd", held: true, watched: false, stale: [], triggers: [], reason: "research done before new results" };
    const d = dailyDigest([], NOW, [], [item, { ...item, securityId: "s2" }]);
    expect(d.needsReResearch).toHaveLength(2);
    expect(d.headline).toBe("2 companies to re-research.");
  });
});
