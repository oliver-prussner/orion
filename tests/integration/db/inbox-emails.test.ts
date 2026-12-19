import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { inboxEmailsRepository } from "@/core/db/repositories/inbox-emails";
import { parseAlertEmail } from "@/core/sources/email-alerts";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up emails only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let exm: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'EXM', 'Example Mining', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`,
  );
  exm = sec.rows[0]!.id;
});

const email = (messageId: string, subject: string, sentAt = "2026-12-18T22:00:00Z") => ({
  messageId,
  from: "CommSec Alerts <alerts@example.commsec.com.au>",
  subject,
  sentAt: new Date(sentAt),
  text: "x".repeat(25_000),
  links: ["https://www.asx.com.au/announcements/exm"],
});

describe("inbox emails (#250)", () => {
  it("stores each Gmail message once with Orion's reading, cut to size, and audits it", async () => {
    const repo = inboxEmailsRepository(db, ALICE);
    const first = email("m1", "Announcement alert: EXM (ASX:EXM) Quarterly Activities Report");
    const stored = await repo.receive(first, parseAlertEmail(first));
    expect(stored.created).toBe(true);
    expect(await repo.receive(first, parseAlertEmail(first))).toEqual({ id: stored.id, created: false });

    const [pending] = await repo.pending();
    expect(pending).toMatchObject({ kind: "announcement", code: "EXM", link: "https://www.asx.com.au/announcements/exm", status: "pending", eventId: null });
    expect(pending!.text).toHaveLength(20_000);
    // 22:00 UTC on 18 Dec is 9 am on 19 Dec in Sydney (summer time).
    expect([pending!.sentAt.toISOString(), pending!.sentOn]).toEqual(["2026-12-18T22:00:00.000Z", "2026-12-19"]);
    expect(pending!.securityId).toBe(exm);
    const audit = await client.query<{ n: number }>("select count(*)::int as n from audit_log where entity_type = 'inbox_emails' and entity_id = $1", [stored.id]);
    expect(audit.rows[0]!.n).toBe(1);
  });

  it("marks emails converted or ignored, oldest pending first, and only the owner's", async () => {
    const repo = inboxEmailsRepository(db, ALICE);
    const older = email("m0", "Price alert: ABC above $2", "2026-12-17T22:00:00Z");
    const other = email("m2", "Your 2026 market outlook is here!");
    const { id: olderId } = await repo.receive(older, parseAlertEmail(older));
    const { id: otherId } = await repo.receive(other, parseAlertEmail(other));
    expect((await repo.pending()).map((e) => e.messageId)).toEqual(["m0", "m1", "m2"]);

    await inboxEmailsRepository(db, BOB).ignore([otherId]); // not Bob's: nothing happens
    await repo.ignore([otherId]);
    await repo.markConverted([{ id: olderId, eventId: EVENT }]);
    expect((await repo.pending()).map((e) => e.messageId)).toEqual(["m1"]);
    const rows = await client.query<{ message_id: string; status: string; event_id: string | null }>("select message_id, status, event_id from inbox_emails order by message_id");
    expect(rows.rows).toEqual([
      { message_id: "m0", status: "converted", event_id: EVENT },
      { message_id: "m1", status: "pending", event_id: null },
      { message_id: "m2", status: "ignored", event_id: null },
    ]);
  });

  it("keeps rows to their owner and refuses a converted row without an event", async () => {
    const seen = await asUser(client, BOB, (tx) => tx.query<{ n: number }>("select count(*)::int as n from inbox_emails"));
    expect(seen.rows[0]!.n).toBe(0);
    await expect(client.query("update inbox_emails set status = 'converted' where message_id = 'm1'")).rejects.toThrow(/converted_has_event/);
  });
});
