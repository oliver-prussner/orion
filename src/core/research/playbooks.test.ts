import { describe, expect, it } from "vitest";
import { exampleResearchFile } from "./fixtures/example-report";
import { findPlaybook, PLAYBOOK_IDS, PLAYBOOKS, playbookInstructions } from "./playbooks";
import { parseResearchFile } from "./report-file";
import { researchRefreshPrompt, researchSessionPrompt } from "./template";

const request = { exchange: "ASX" as const, code: "EGX", name: "Example Gold", asOf: "2026-12-19" };

describe("research playbooks", () => {
  it("has one playbook per id, each with a version, a valuation approach and, except general, points to cover", () => {
    expect(PLAYBOOKS.map((p) => p.id)).toEqual([...PLAYBOOK_IDS]);
    for (const p of PLAYBOOKS) {
      expect(p.version).toBeGreaterThan(0);
      expect(p.valuation.length).toBeGreaterThan(20);
      if (p.id === "general") expect(p.mustCover).toEqual([]);
      else expect(p.mustCover.length).toBeGreaterThanOrEqual(5);
    }
    expect(findPlaybook("explorer")?.title).toBe("Mineral explorer or developer");
    expect(findPlaybook("crypto")).toBeUndefined();
  });

  it("writes the playbook into the instructions with its id, version and the line to record it", () => {
    const text = playbookInstructions(findPlaybook("explorer")!);
    expect(text).toContain("## Company type playbook (explorer, version 1)");
    expect(text).toContain("- Mineral resources and ore reserves as last reported under the JORC Code");
    expect(text).toContain("Risked net asset value");
    expect(text).toContain('"playbook": { "id": "explorer", "version": 1 }');
  });

  it("uses the general playbook when none is chosen, and the chosen one otherwise", () => {
    expect(researchSessionPrompt(request)).toContain("## Company type playbook (general, version 1)");
    const biotech = researchSessionPrompt({ ...request, playbook: "biotech" });
    expect(biotech).toContain("## Company type playbook (biotech, version 1)");
    expect(biotech).not.toContain("(general, version 1)");
    const refresh = researchRefreshPrompt({ ...request, playbook: "bank" }, { versionNumber: 1, asOf: "2026-06-30", summary: "Earlier.", conclusion: null, sections: [] });
    expect(refresh).toContain("## Company type playbook (bank, version 1)");
  });

  it("accepts a file that records its playbook and refuses an unknown playbook or a version that does not exist", () => {
    const withPlaybook = { ...exampleResearchFile(), playbook: { id: "explorer", version: 1 } };
    const ok = parseResearchFile(JSON.stringify(withPlaybook));
    expect(ok.ok && ok.file.playbook).toEqual({ id: "explorer", version: 1 });

    const unknown = parseResearchFile(JSON.stringify({ ...exampleResearchFile(), playbook: { id: "crypto", version: 1 } }));
    expect(unknown.ok).toBe(false);
    const future = parseResearchFile(JSON.stringify({ ...exampleResearchFile(), playbook: { id: "explorer", version: 2 } }));
    expect(future).toEqual({ ok: false, errors: [expect.stringContaining("Playbook explorer has no version 2 (latest is 1).")] });
  });
});
