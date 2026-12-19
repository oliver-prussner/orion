import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { hashInboxKey, inboxRepository, userForInboxKey } from "@/core/db/repositories/inbox";
import { buildPdf, syntheticNote } from "@/modules/portfolio/import/fixtures/synthetic-trade-confirmation";
import { receiveContractNote } from "@/modules/portfolio/services/inbox";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up contract notes only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
});

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

describe("inbox keys", () => {
  it("finds the user by key, stores only a hash, and stops after revoking", async () => {
    const repo = inboxRepository(db, ALICE);
    const { id, key } = await repo.createKey("Gmail script");
    expect(key).toMatch(/^orion_inbox_[A-Za-z0-9_-]{43}$/);
    const stored = await client.query<{ key_hash: string }>("select key_hash from inbox_keys where id = $1", [id]);
    expect(stored.rows[0]!.key_hash).toBe(hashInboxKey(key));
    expect(await userForInboxKey(db, key)).toBe(ALICE);
    expect((await repo.activeKeys())[0]!.lastUsedAt).not.toBeNull();
    expect(await userForInboxKey(db, "orion_inbox_wrong")).toBeNull();
    expect(await userForInboxKey(db, "not-a-key")).toBeNull();

    expect(await inboxRepository(db, BOB).revokeKey(id)).toBe(false);
    expect(await repo.revokeKey(id)).toBe(true);
    expect(await userForInboxKey(db, key)).toBeNull();
    expect(await repo.activeKeys()).toEqual([]);
  });
});

describe("receiveContractNote", () => {
  it("keeps a readable note once, and an unreadable one with its problem", async () => {
    const inbox = inboxRepository(db, ALICE);
    const note = buildPdf(syntheticNote({ confirmation: "91234567" }));
    const first = await receiveContractNote(inbox, { fileName: "note.pdf", pdfBase64: base64(note), emailSubject: "CommSec - Bought 100 units of XMPL", emailDate: "2026-12-18T05:00:00Z" });
    expect(first).toMatchObject({ created: true, problem: null });
    expect((await receiveContractNote(inbox, { fileName: "note.pdf", pdfBase64: base64(note) })).created).toBe(false);

    const odd = buildPdf([{ text: "Something else entirely", x: 50, y: 700 }]);
    const unreadable = await receiveContractNote(inbox, { fileName: "odd.pdf", pdfBase64: base64(odd) });
    expect(unreadable.created).toBe(true);
    expect(unreadable.problem).toBeTruthy();

    const waiting = await inbox.waiting();
    expect(waiting.map((w) => [w.fileName, w.status])).toEqual([
      ["note.pdf", "pending"],
      ["odd.pdf", "unreadable"],
    ]);
    const file = await inbox.file(first.id);
    expect(Buffer.from(file!.content).equals(Buffer.from(note))).toBe(true);
    await expect(receiveContractNote(inbox, { fileName: "x.pdf", pdfBase64: base64(new TextEncoder().encode("hello world")) })).rejects.toThrow("not a PDF");

    // An unreadable note can be dismissed but not imported; a closed one stays closed.
    expect(await inbox.close(unreadable.id, "imported")).toBe(false);
    expect(await inbox.close(unreadable.id, "dismissed")).toBe(true);
    expect(await inbox.close(first.id, "imported")).toBe(true);
    expect(await inbox.close(first.id, "dismissed")).toBe(false);
    expect(await inbox.waiting()).toEqual([]);

    // Other users see nothing, through the repository or row-level security.
    expect(await inboxRepository(db, BOB).file(first.id)).toBeNull();
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from inbox_documents"));
    expect(seen.rows).toEqual([]);
  });
});
