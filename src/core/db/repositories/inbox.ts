import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, inboxDocuments, inboxKeys } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export const MAX_INBOX_DOCUMENT_BYTES = 1024 * 1024;
const KEY_PREFIX = "orion_inbox_";

export const hashInboxKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

export type InboxStatus = "pending" | "unreadable" | "imported" | "dismissed";

export interface InboxDocumentSummary {
  id: string;
  kind: "contract_note";
  fileName: string;
  emailSubject: string | null;
  emailDate: Date | null;
  status: InboxStatus;
  problem: string | null;
  receivedAt: Date;
}

export interface InboxKeySummary {
  id: string;
  label: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

/**
 * Finds the user a delivery key belongs to and records its use. Server only:
 * called before any user is known, so it reads across users by the key's hash.
 */
export async function userForInboxKey(db: Database, key: string, now = new Date()): Promise<string | null> {
  if (!key.startsWith(KEY_PREFIX) || key.length > 200) return null;
  const [row] = await db
    .update(inboxKeys)
    .set({ lastUsedAt: now })
    .where(and(eq(inboxKeys.keyHash, hashInboxKey(key)), isNull(inboxKeys.revokedAt)))
    .returning({ userId: inboxKeys.userId });
  return row?.userId ?? null;
}

const summary = (r: typeof inboxDocuments.$inferSelect): InboxDocumentSummary => ({
  id: r.id,
  kind: r.kind as "contract_note",
  fileName: r.fileName,
  emailSubject: r.emailSubject,
  emailDate: r.emailDate,
  status: r.status as InboxStatus,
  problem: r.problem,
  receivedAt: r.receivedAt,
});

/** Document inbox (issue #30): delivery keys and the documents they deliver; changes audited. */
export function inboxRepository(db: Database, userId: string) {
  return {
    /** Creates a key and returns it once; only its hash is stored. */
    async createKey(label: string): Promise<{ id: string; key: string }> {
      const key = `${KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
      return db.transaction(async (tx) => {
        const [row] = await tx.insert(inboxKeys).values({ userId, keyHash: hashInboxKey(key), label: label.trim() }).returning({ id: inboxKeys.id });
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "inbox_keys", entityId: row!.id, after: { label: label.trim() } });
        return { id: row!.id, key };
      });
    },

    async activeKeys(): Promise<InboxKeySummary[]> {
      const rows = await db
        .select()
        .from(inboxKeys)
        .where(and(eq(inboxKeys.userId, userId), isNull(inboxKeys.revokedAt)))
        .orderBy(desc(inboxKeys.createdAt));
      return rows.map((r) => ({ id: r.id, label: r.label, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt }));
    },

    async revokeKey(id: string, now = new Date()): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(inboxKeys)
          .set({ revokedAt: now })
          .where(and(eq(inboxKeys.userId, userId), eq(inboxKeys.id, id), isNull(inboxKeys.revokedAt)))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "inbox_keys", entityId: id, before: { revoked: false }, after: { revoked: true } });
        return true;
      });
    },

    /**
     * Stores a delivered document. The same file twice is kept once: the
     * result says whether it was new. `problem` marks a file Orion could not read.
     */
    async receive(input: {
      kind: "contract_note";
      fileName: string;
      fileSha256: string;
      content: Uint8Array;
      emailSubject?: string | null;
      emailDate?: Date | null;
      problem?: string | null;
    }): Promise<{ id: string; created: boolean }> {
      if (input.content.byteLength === 0 || input.content.byteLength > MAX_INBOX_DOCUMENT_BYTES) throw new RangeError("document size out of range");
      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: inboxDocuments.id })
          .from(inboxDocuments)
          .where(and(eq(inboxDocuments.userId, userId), eq(inboxDocuments.fileSha256, input.fileSha256)));
        if (existing) return { id: existing.id, created: false };
        const [row] = await tx
          .insert(inboxDocuments)
          .values({
            userId,
            kind: input.kind,
            fileName: input.fileName.slice(0, 200) || "document.pdf",
            fileSha256: input.fileSha256,
            sizeBytes: input.content.byteLength,
            content: input.content,
            emailSubject: input.emailSubject?.slice(0, 300) ?? null,
            emailDate: input.emailDate ?? null,
            status: input.problem ? "unreadable" : "pending",
            problem: input.problem ?? null,
          })
          .returning({ id: inboxDocuments.id });
        await tx.insert(auditLog).values({
          userId,
          actor: "system",
          action: "create",
          entityType: "inbox_documents",
          entityId: row!.id,
          after: { kind: input.kind, fileName: input.fileName, fileSha256: input.fileSha256, status: input.problem ? "unreadable" : "pending" },
        });
        return { id: row!.id, created: true };
      });
    },

    /** Documents waiting for ollie (pending or unreadable), oldest first. */
    async waiting(): Promise<InboxDocumentSummary[]> {
      const rows = await db
        .select()
        .from(inboxDocuments)
        .where(and(eq(inboxDocuments.userId, userId), inArray(inboxDocuments.status, ["pending", "unreadable"])))
        .orderBy(inboxDocuments.receivedAt);
      return rows.map(summary);
    },

    async file(id: string): Promise<{ summary: InboxDocumentSummary; content: Uint8Array } | null> {
      const [row] = await db
        .select()
        .from(inboxDocuments)
        .where(and(eq(inboxDocuments.userId, userId), eq(inboxDocuments.id, id)));
      return row ? { summary: summary(row), content: row.content } : null;
    },

    /** Marks a waiting document imported or dismissed. False when it is not waiting. */
    async close(id: string, status: "imported" | "dismissed"): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [before] = await tx
          .select({ status: inboxDocuments.status })
          .from(inboxDocuments)
          .where(and(eq(inboxDocuments.userId, userId), eq(inboxDocuments.id, id)));
        if (!before || (before.status !== "pending" && before.status !== "unreadable")) return false;
        if (status === "imported" && before.status !== "pending") return false;
        await tx
          .update(inboxDocuments)
          .set({ status, problem: null })
          .where(and(eq(inboxDocuments.userId, userId), eq(inboxDocuments.id, id)));
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "inbox_documents", entityId: id, before: { status: before.status }, after: { status } });
        return true;
      });
    },
  };
}

export type InboxRepository = ReturnType<typeof inboxRepository>;
