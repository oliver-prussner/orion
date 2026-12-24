import { describe, expect, it } from "vitest";
import { gmailScript } from "./gmail-script";

describe("gmailScript", () => {
  it("embeds the address and key as string literals and keeps Gmail read-only", () => {
    const script = gmailScript("https://example.test/api/inbox/contract-notes", 'orion_inbox_a"b');
    expect(script).toContain('const ORION_URL = "https://example.test/api/inbox/contract-notes";');
    expect(script).toContain('const ORION_KEY = "orion_inbox_a\\"b";');
    expect(script).toContain("function setUp()");
    expect(script).toContain("function sendAlertEmails()");
    expect(script).toContain('ScriptApp.newTrigger("runOrion")');
    // The emails endpoint sits next to the contract-notes one.
    expect(script).toContain('ORION_URL.replace("/contract-notes", "/emails")');
    expect(script).not.toMatch(/addLabel|moveToTrash|markRead|createLabel/);
  });

  it("is valid JavaScript as pasted into Apps Script", () => {
    // A backslash inside the template literal once vanished and turned a regex into a comment.
    const script = gmailScript("https://example.test/api/inbox/contract-notes", "orion_inbox_x");
    expect(() => new Function(script)).not.toThrow();
  });
});
