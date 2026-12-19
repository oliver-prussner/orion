import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { eventsRepository } from "@/core/db/repositories/events";
import { inboxEmailsRepository, usersWithPendingEmails } from "@/core/db/repositories/inbox-emails";
import { convertInboxEmailsHandler } from "@/core/jobs/handlers/convert-inbox-emails";
import type { JobContext } from "@/core/jobs/runner";
import { plainDate } from "@/core/finance";
import { parseAlertEmail } from "@/core/sources/email-alerts";
import { createTestDatabase, createUser } from "./test-database";

// Made-up emails and company only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let exm: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'EXM', 'Example Mining', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`,
  );
  exm = sec.rows[0]!.id;
});

const email = (messageId: string, subject: string) => ({
  messageId,
  from: "CommSec Alerts <alerts@example.commsec.com.au>",
  subject,
  sentAt: new Date("2026-12-18T22:00:00Z"),
  text: "Made-up alert text.",
  links: ["https://www.asx.com.au/announcements/exm"],
});

const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;

describe("convert inbox emails job (#250)", () => {
  it("turns a pending announcement alert into an owned event and sets price alerts aside", async () => {
    const inbox = inboxEmailsRepository(db, ALICE);
    for (const e of [email("m1", "Announcement alert: EXM (ASX:EXM) Quarterly Activities Report"), email("m2", "Price alert: EXM above $2")]) {
      await inbox.receive(e, parseAlertEmail(e));
    }
    expect(await usersWithPendingEmails(db)).toEqual([ALICE]);

    const handler = convertInboxEmailsHandler({
      users: () => usersWithPendingEmails(db),
      inboxFor: (userId) => inboxEmailsRepository(db, userId),
      eventsFor: (userId) => eventsRepository(db, userId),
    });
    expect(await handler(ctx)).toEqual({ converted: 1, ignored: 1, waiting: 0 });

    const events = await eventsRepository(db, ALICE).between(plainDate("2026-12-19"), plainDate("2026-12-19"), [exm]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ manual: true, kind: "announcement", occurredOn: "2026-12-19", details: { via: "email", emailKind: "announcement" } });
    const rows = await client.query<{ message_id: string; status: string; event_id: string | null }>("select message_id, status, event_id from inbox_emails order by message_id");
    expect(rows.rows).toEqual([
      { message_id: "m1", status: "converted", event_id: events[0]!.id },
      { message_id: "m2", status: "ignored", event_id: null },
    ]);
    // Nothing left: a second run does nothing.
    expect(await usersWithPendingEmails(db)).toEqual([]);
    expect(await handler(ctx)).toEqual({ converted: 0, ignored: 0, waiting: 0 });
  });
});
