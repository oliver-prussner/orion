import { describe, expect, it } from "vitest";
import { pendingMigrations, waitForMigrations } from "./pending-migrations";

const entries = [
  { tag: "0000_start", when: 100 },
  { tag: "0001_more", when: 200 },
  { tag: "0002_new", when: 300 },
];

describe("pendingMigrations", () => {
  it("names what is newer than the newest applied", () => {
    expect(pendingMigrations(entries, 200)).toEqual(["0002_new"]);
    expect(pendingMigrations(entries, 300)).toEqual([]);
  });
  it("lacks nothing when the database is ahead", () => {
    expect(pendingMigrations(entries, 999)).toEqual([]);
  });
});

/** Runs the wait against answers given in order (the last one repeats). */
async function run(answers: (number | null | Error)[]) {
  let asked = 0;
  let waited = 0;
  const lines: string[] = [];
  const result = await waitForMigrations({
    entries,
    lastApplied: async () => {
      const answer = answers[Math.min(asked++, answers.length - 1)];
      if (answer instanceof Error) throw answer;
      return answer ?? null;
    },
    wait: async (ms) => void (waited += ms),
    log: (line) => lines.push(line),
    everyMs: 10,
    forMs: 100,
    unreachableMs: 30,
  });
  return { result, waited, lines };
}

describe("waitForMigrations", () => {
  it("goes on at once when nothing is missing", async () => {
    expect(await run([300])).toMatchObject({ result: "ready", waited: 0 });
  });
  it("lets the first version of a new copy through, before its database is set up", async () => {
    expect(await run([null])).toMatchObject({ result: "ready", waited: 0 });
  });
  it("waits until the migration lands and says what it waits for once", async () => {
    const { result, waited, lines } = await run([200, 200, 300]);
    expect({ result, waited }).toEqual({ result: "ready", waited: 20 });
    expect(lines.filter((line) => line.includes("0002_new"))).toHaveLength(1);
  });
  it("stops the build when the migration never lands", async () => {
    expect(await run([200])).toMatchObject({ result: "missing", waited: 100 });
  });
  it("stops the build when the database went quiet after a migration was seen missing", async () => {
    expect((await run([200, new Error("gone")])).result).toBe("missing");
  });
  it("does not block a fix when the database never answers, and never prints the error's text", async () => {
    const { result, waited, lines } = await run([new Error("postgres://user:secret@host")]);
    expect({ result, waited }).toEqual({ result: "unknown", waited: 30 });
    expect(lines.join("\n")).not.toContain("secret");
    expect(lines.join("\n")).toContain("WARNING");
  });
});
