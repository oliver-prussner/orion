import { and, asc, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { EmailAlertKind, ParsedAlert } from "@/core/sources/email-alerts";
import * as schema from "../schema";
import { auditLog, inboxEmails } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export const MAX_EMAIL_TEXT = 20_000;

export interface ReceivedEmail {
  readonly messageId: string;
  readonly from: string;
  readonly subject: string;
  readonly sentAt: Date;
  readonly text: string;
  readonly links: readonly string[];
}

export interface InboxEmail {
  readonly id: string;
  readonly messageId: string;
  readonly from: string;
  readonly subject: string;
  readonly sentAt: Date;
  readonly text: string;
  readonly links: readonly string[];
  readonly kind: EmailAlertKind;
  readonly code: string | null;
  readonly headline: string;
  readonly link: string | null;
  readonly status: "pending" | "converted" | "ignored";
  readonly eventId: string | null;
}

const toEmail = (r: typeof inboxEmails.$inferSelect): InboxEmail => ({
  id: r.id,
  messageId: r.messageId,
  from: r.fromAddress,
  subject: r.subject,
  sentAt: r.sentAt,
  text: r.bodyText,
  links: r.links,
  kind: r.kind as EmailAlertKind,
  code: r.code,
  headline: r.headline,
  link: r.link,
  status: r.status as InboxEmail["status"],
  eventId: r.eventId,
});

/**
 * Alert and investor-relations emails (issue #250). Written by the inbox
 * endpoint as the key's user; read and marked by the events thread's job.
 */
export function inboxEmailsRepository(db: Database, userId: string) {
  return {
    /** Stores an email once per Gmail message id; a repeat delivery changes nothing. */
    async receive(email: ReceivedEmail, parsed: ParsedAlert): Promise<{ id: string; created: boolean }> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(inboxEmails)
          .values({
            userId,
            messageId: email.messageId,
            fromAddress: email.from.slice(0, 300),
            subject: email.subject.slice(0, 1000),
            sentAt: email.sentAt,
            bodyText: email.text.slice(0, MAX_EMAIL_TEXT),
            links: email.links.slice(0, 50).map((l) => l.slice(0, 2000)),
            kind: parsed.kind,
            code: parsed.code,
            headline: parsed.headline,
            link: parsed.link,
          })
          .onConflictDoNothing({ target: [inboxEmails.userId, inboxEmails.messageId] })
          .returning({ id: inboxEmails.id });
        if (!row) {
          const [existing] = await tx
            .select({ id: inboxEmails.id })
            .from(inboxEmails)
            .where(and(eq(inboxEmails.userId, userId), eq(inboxEmails.messageId, email.messageId)));
          return { id: existing!.id, created: false };
        }
        await tx.insert(auditLog).values({
          userId,
          actor: "system",
          action: "create",
          entityType: "inbox_emails",
          entityId: row.id,
          after: { kind: parsed.kind, code: parsed.code, headline: parsed.headline },
        });
        return { id: row.id, created: true };
      });
    },

    /** Emails not yet turned into events, oldest first. */
    async pending(limit = 200): Promise<InboxEmail[]> {
      const rows = await db
        .select()
        .from(inboxEmails)
        .where(and(eq(inboxEmails.userId, userId), eq(inboxEmails.status, "pending")))
        .orderBy(asc(inboxEmails.sentAt))
        .limit(limit);
      return rows.map(toEmail);
    },

    /** Records the event made from each email. */
    async markConverted(converted: readonly { id: string; eventId: string }[]): Promise<void> {
      if (converted.length === 0) return;
      await db.transaction(async (tx) => {
        for (const c of converted) {
          await tx
            .update(inboxEmails)
            .set({ status: "converted", eventId: c.eventId, updatedAt: new Date() })
            .where(and(eq(inboxEmails.userId, userId), eq(inboxEmails.id, c.id), eq(inboxEmails.status, "pending")));
        }
        await tx.insert(auditLog).values(
          converted.map((c) => ({ userId, actor: "system" as const, action: "update" as const, entityType: "inbox_emails", entityId: c.id, after: { status: "converted", eventId: c.eventId } })),
        );
      });
    },

    /** Sets emails aside (not an alert worth an event). */
    async ignore(ids: readonly string[], actor: "user" | "system" = "user"): Promise<void> {
      if (ids.length === 0) return;
      await db.transaction(async (tx) => {
        const rows = await tx
          .update(inboxEmails)
          .set({ status: "ignored", updatedAt: new Date() })
          .where(and(eq(inboxEmails.userId, userId), inArray(inboxEmails.id, [...ids]), eq(inboxEmails.status, "pending")))
          .returning({ id: inboxEmails.id });
        if (rows.length > 0) {
          await tx.insert(auditLog).values(rows.map((r) => ({ userId, actor, action: "update" as const, entityType: "inbox_emails", entityId: r.id, after: { status: "ignored" } })));
        }
      });
    },
  };
}

export type InboxEmailsRepository = ReturnType<typeof inboxEmailsRepository>;
