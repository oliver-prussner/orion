import { desc, eq, max } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, researchChecklistVersions } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface ChecklistVersion {
  readonly id: string;
  readonly versionNumber: number;
  readonly items: readonly string[];
  readonly changeSummary: string;
  readonly retrospectiveId: string | null;
  readonly createdAt: Date;
}

export class ChecklistError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChecklistError";
  }
}

export const MAX_CHECKLIST_ITEMS = 50;
export const MAX_CHECKLIST_ITEM_LENGTH = 500;

/** Trims, drops blank lines and exact repeats; refuses overlong lists or items. */
export function normaliseChecklist(items: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of items) {
    const item = raw.trim().replace(/\s+/g, " ");
    if (!item || out.includes(item)) continue;
    if (item.length > MAX_CHECKLIST_ITEM_LENGTH) throw new ChecklistError(`Keep each checklist item under ${MAX_CHECKLIST_ITEM_LENGTH} characters.`);
    out.push(item);
  }
  if (out.length > MAX_CHECKLIST_ITEMS) throw new ChecklistError(`Keep the checklist to ${MAX_CHECKLIST_ITEMS} items or fewer.`);
  return out;
}

const toVersion = (r: typeof researchChecklistVersions.$inferSelect): ChecklistVersion => ({
  id: r.id,
  versionNumber: r.versionNumber,
  items: r.items,
  changeSummary: r.changeSummary,
  retrospectiveId: r.retrospectiveId,
  createdAt: r.createdAt,
});

/**
 * ollie's research checklist (roadmap C5, issue #99): added to the research
 * template's instructions. Every change is a new immutable version, audited,
 * optionally linked to the lesson that motivated it.
 */
export function researchChecklistRepository(db: Database, userId: string) {
  return {
    async current(): Promise<ChecklistVersion | null> {
      const [row] = await db
        .select()
        .from(researchChecklistVersions)
        .where(eq(researchChecklistVersions.userId, userId))
        .orderBy(desc(researchChecklistVersions.versionNumber))
        .limit(1);
      return row ? toVersion(row) : null;
    },

    /** Every version, newest first. */
    async history(): Promise<ChecklistVersion[]> {
      const rows = await db.select().from(researchChecklistVersions).where(eq(researchChecklistVersions.userId, userId)).orderBy(desc(researchChecklistVersions.versionNumber));
      return rows.map(toVersion);
    },

    async saveVersion(input: { items: readonly string[]; changeSummary: string; retrospectiveId?: string | null }): Promise<ChecklistVersion> {
      const items = normaliseChecklist(input.items);
      const changeSummary = input.changeSummary.trim();
      if (!changeSummary) throw new ChecklistError("Say what changed and why.");
      return db.transaction(async (tx) => {
        const [{ latest } = { latest: null }] = await tx
          .select({ latest: max(researchChecklistVersions.versionNumber) })
          .from(researchChecklistVersions)
          .where(eq(researchChecklistVersions.userId, userId));
        if (latest) {
          const [previous] = await tx.select().from(researchChecklistVersions).where(eq(researchChecklistVersions.userId, userId)).orderBy(desc(researchChecklistVersions.versionNumber)).limit(1);
          if (JSON.stringify(previous!.items) === JSON.stringify(items)) throw new ChecklistError("The checklist has not changed.");
        }
        const [row] = await tx
          .insert(researchChecklistVersions)
          .values({ userId, versionNumber: (latest ?? 0) + 1, items, changeSummary, retrospectiveId: input.retrospectiveId ?? null })
          .returning();
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "research_checklist_versions",
          entityId: row!.id,
          after: { versionNumber: row!.versionNumber, items, changeSummary, retrospectiveId: row!.retrospectiveId },
        });
        return toVersion(row!);
      });
    },
  };
}

export type ResearchChecklistRepository = ReturnType<typeof researchChecklistRepository>;
