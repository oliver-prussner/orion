import { and, asc, count, desc, eq, type SQL } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type AuditEntryRow = typeof auditLog.$inferSelect;

export interface AuditPageQuery {
  /** Only entries about this table or concept, e.g. "transactions". */
  entityType?: string;
  /** 1-based page number. */
  page: number;
  pageSize: number;
}

export interface AuditPage {
  entries: AuditEntryRow[];
  total: number;
  page: number;
  pageCount: number;
}

/**
 * Read-only view of one user's audit log, newest first. The log itself is
 * append-only (a database trigger refuses updates and deletes); entries are
 * written by the repository that makes each change.
 */
export function auditLogRepository(db: Database, userId: string) {
  return {
    async page(query: AuditPageQuery): Promise<AuditPage> {
      const pageSize = Math.min(Math.max(Math.trunc(query.pageSize), 1), 200);
      const filters: SQL[] = [eq(auditLog.userId, userId)];
      if (query.entityType) filters.push(eq(auditLog.entityType, query.entityType));
      const where = and(...filters);
      const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(auditLog).where(where);
      const pageCount = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(Math.trunc(query.page) || 1, 1), pageCount);
      const entries = await db
        .select()
        .from(auditLog)
        .where(where)
        .orderBy(desc(auditLog.occurredAt), desc(auditLog.createdAt), desc(auditLog.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize);
      return { entries, total, page, pageCount };
    },

    /** The record types that appear in this user's log, for the filter. */
    async entityTypes(): Promise<string[]> {
      const rows = await db
        .selectDistinct({ entityType: auditLog.entityType })
        .from(auditLog)
        .where(eq(auditLog.userId, userId))
        .orderBy(asc(auditLog.entityType));
      return rows.map((r) => r.entityType);
    },
  };
}

export type AuditLogRepository = ReturnType<typeof auditLogRepository>;
