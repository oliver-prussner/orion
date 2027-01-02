import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { alerts, auditLog, automationRuns, automations } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type AutomationRow = typeof automations.$inferSelect;
export type AutomationRunRow = typeof automationRuns.$inferSelect;
export type AlertRow = typeof alerts.$inferSelect;
export type AutomationKind = AutomationRow["kind"];
export type AutomationSchedule = AutomationRow["schedule"];
export type MaterialityLevel = AlertRow["materiality"];

export interface AutomationInput {
  name: string;
  kind: AutomationKind;
  securityId?: string | null;
  watchlistId?: string | null;
  accountId?: string | null;
  config: Record<string, unknown>;
  schedule: AutomationSchedule;
  weekday?: number | null;
  minMateriality: MaterialityLevel;
  enabled?: boolean;
}

export interface NewAlert {
  securityId: string | null;
  materiality: MaterialityLevel;
  /** Alert level (D-041); set by the run from `alertLevel` when not given. */
  level?: AlertRow["level"];
  title: string;
  reason: string;
  figures: Record<string, unknown>;
  evidence: unknown[];
  dedupeKey: string;
}

export interface RunFinish {
  status: "succeeded" | "failed";
  results?: Record<string, unknown> | null;
  /** A function gets the number of alerts actually raised: ones raised by an earlier run are left out. */
  summary?: string | ((alertsRaised: number) => string) | null;
  error?: string | null;
  costUsd?: string;
  alerts?: readonly NewAlert[];
}

export class AutomationNotFoundError extends Error {
  constructor(id: string) {
    super(`Automation ${id} not found`);
    this.name = "AutomationNotFoundError";
  }
}

/** JSON-safe copy of a row for the audit log (dates become ISO strings). */
function snapshot(row: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
}

function values(userId: string, input: AutomationInput) {
  return {
    userId,
    name: input.name,
    kind: input.kind,
    securityId: input.securityId ?? null,
    watchlistId: input.watchlistId ?? null,
    accountId: input.accountId ?? null,
    config: input.config,
    schedule: input.schedule,
    weekday: input.weekday ?? null,
    minMateriality: input.minMateriality,
    enabled: input.enabled ?? true,
  };
}

/**
 * Automations, their runs and the alerts they raise, for one user. Every query
 * filters by `userId` (CLAUDE.md §4). Changes by ollie are audited as "user";
 * each finished run writes one "automation_run" audit entry listing the alerts
 * it raised. Alerts are created only together with their run, in one database
 * transaction, and duplicates (same dedupe key) are skipped.
 */
export function automationsRepository(db: Database, userId: string) {
  async function own(tx: Database, id: string): Promise<AutomationRow | null> {
    const [row] = await tx.select().from(automations).where(and(eq(automations.userId, userId), eq(automations.id, id)));
    return row ?? null;
  }

  return {
    async create(input: AutomationInput): Promise<AutomationRow> {
      return db.transaction(async (tx) => {
        const [row] = await tx.insert(automations).values(values(userId, input)).returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "automations", entityId: row!.id, after: snapshot(row!) });
        return row!;
      });
    },

    async list(): Promise<AutomationRow[]> {
      return db.select().from(automations).where(eq(automations.userId, userId)).orderBy(automations.name);
    },

    async get(id: string): Promise<AutomationRow | null> {
      return own(db, id);
    },

    async update(id: string, input: AutomationInput): Promise<AutomationRow | null> {
      return db.transaction(async (tx) => {
        const before = await own(tx, id);
        if (!before) return null;
        const [row] = await tx
          .update(automations)
          .set(values(userId, { ...input, enabled: input.enabled ?? before.enabled }))
          .where(and(eq(automations.userId, userId), eq(automations.id, id)))
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "automations", entityId: id, before: snapshot(before), after: snapshot(row!) });
        return row!;
      });
    },

    async setEnabled(id: string, enabled: boolean): Promise<AutomationRow | null> {
      return db.transaction(async (tx) => {
        const before = await own(tx, id);
        if (!before) return null;
        const [row] = await tx
          .update(automations)
          .set({ enabled })
          .where(and(eq(automations.userId, userId), eq(automations.id, id)))
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "automations", entityId: id, before: snapshot(before), after: snapshot(row!) });
        return row!;
      });
    },

    /** Deletes an automation and its run history; its alerts stay (unlinked). The audit log keeps a copy. */
    async delete(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx.delete(automations).where(and(eq(automations.userId, userId), eq(automations.id, id))).returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "automations", entityId: id, before: snapshot(row) });
        return true;
      });
    },

    /**
     * Starts a run. A scheduled run for a day that already has one returns null,
     * so a repeated cron call or job retry never runs an automation twice a day.
     */
    async startRun(input: { automationId: string; trigger: "schedule" | "manual"; runDate: string; jobId?: string | null; startedAt?: Date }): Promise<AutomationRunRow | null> {
      const automation = await own(db, input.automationId);
      if (!automation) throw new AutomationNotFoundError(input.automationId);
      const rows = await db
        .insert(automationRuns)
        .values({
          userId,
          automationId: input.automationId,
          trigger: input.trigger,
          runDate: input.runDate,
          jobId: input.jobId ?? null,
          startedAt: input.startedAt ?? new Date(),
        })
        .onConflictDoNothing()
        .returning();
      return rows[0] ?? null;
    },

    /** Finishes a run, stores its alerts (skipping duplicates) and writes the audit entry, in one transaction. */
    async finishRun(runId: string, finish: RunFinish, finishedAt: Date = new Date()): Promise<{ run: AutomationRunRow; alerts: AlertRow[] }> {
      return db.transaction(async (tx) => {
        const [current] = await tx.select().from(automationRuns).where(and(eq(automationRuns.userId, userId), eq(automationRuns.id, runId)));
        if (!current) throw new Error(`Run ${runId} not found`);
        if (current.status !== "running") throw new Error(`Run ${runId} has already finished`);
        const raised =
          finish.alerts && finish.alerts.length > 0
            ? await tx
                .insert(alerts)
                .values(finish.alerts.map((a) => ({ ...a, userId, automationId: current.automationId, runId })))
                .onConflictDoNothing()
                .returning()
            : [];
        const [run] = await tx
          .update(automationRuns)
          .set({
            status: finish.status,
            finishedAt,
            results: finish.results ?? null,
            summary: typeof finish.summary === "function" ? finish.summary(raised.length) : (finish.summary ?? null),
            error: finish.error ?? null,
            costUsd: finish.costUsd ?? "0",
            alertsRaised: raised.length,
          })
          .where(and(eq(automationRuns.userId, userId), eq(automationRuns.id, runId)))
          .returning();
        const automation = await own(tx, current.automationId);
        await tx.insert(auditLog).values({
          userId,
          actor: "automation",
          action: "automation_run",
          entityType: "automation_runs",
          entityId: runId,
          after: { ...snapshot(run!), alertIds: raised.map((a) => a.id) },
          context: automation?.name ?? null,
        });
        return { run: run!, alerts: raised };
      });
    },

    /** The most recent finished run (any trigger) before this one; the edge-trigger compares with it. */
    async previousFinishedRun(automationId: string, excludeRunId?: string): Promise<AutomationRunRow | null> {
      const rows = await db
        .select()
        .from(automationRuns)
        .where(and(eq(automationRuns.userId, userId), eq(automationRuns.automationId, automationId), eq(automationRuns.status, "succeeded")))
        .orderBy(desc(automationRuns.startedAt))
        .limit(2);
      return rows.find((r) => r.id !== excludeRunId) ?? null;
    },

    async listRuns(automationId: string, limit = 20): Promise<AutomationRunRow[]> {
      return db
        .select()
        .from(automationRuns)
        .where(and(eq(automationRuns.userId, userId), eq(automationRuns.automationId, automationId)))
        .orderBy(desc(automationRuns.startedAt))
        .limit(limit);
    },

    /** Latest run per automation, for the list screen. */
    async latestRuns(): Promise<Map<string, AutomationRunRow>> {
      const rows = await db
        .selectDistinctOn([automationRuns.automationId])
        .from(automationRuns)
        .where(eq(automationRuns.userId, userId))
        .orderBy(automationRuns.automationId, desc(automationRuns.startedAt));
      return new Map(rows.map((r) => [r.automationId, r]));
    },

    async listAlerts(options: { includeDismissed?: boolean; limit?: number } = {}): Promise<AlertRow[]> {
      const where = options.includeDismissed ? eq(alerts.userId, userId) : and(eq(alerts.userId, userId), isNull(alerts.dismissedAt));
      return db.select().from(alerts).where(where).orderBy(desc(alerts.createdAt)).limit(options.limit ?? 100);
    },

    /**
     * What the Alerts screen shows: new ones with the urgent first, however
     * old, how many there are of each level in all, and the latest done ones.
     */
    async alertsForScreen(limits: { unread: number; read: number }): Promise<{ unread: AlertRow[]; unreadByLevel: Record<AlertRow["level"], number>; read: AlertRow[] }> {
      const kept = and(eq(alerts.userId, userId), isNull(alerts.dismissedAt));
      const [unread, counts, read] = await Promise.all([
        // The level's own order in the database runs from the most urgent down.
        db.select().from(alerts).where(and(kept, isNull(alerts.readAt))).orderBy(asc(alerts.level), desc(alerts.createdAt)).limit(limits.unread),
        db.select({ level: alerts.level, n: count() }).from(alerts).where(and(kept, isNull(alerts.readAt))).groupBy(alerts.level),
        db.select().from(alerts).where(and(kept, isNotNull(alerts.readAt))).orderBy(desc(alerts.createdAt)).limit(limits.read),
      ]);
      const of = (level: AlertRow["level"]) => Number(counts.find((c) => c.level === level)?.n ?? 0);
      return { unread, unreadByLevel: { act_now: of("act_now"), review_today: of("review_today"), for_record: of("for_record") }, read };
    },

    async getAlert(id: string): Promise<AlertRow | null> {
      const [row] = await db.select().from(alerts).where(and(eq(alerts.userId, userId), eq(alerts.id, id)));
      return row ?? null;
    },

    /** How many alerts were pushed since a moment (the weekly push cap, D-041). */
    async pushedSince(since: Date): Promise<number> {
      const [row] = await db
        .select({ n: count() })
        .from(alerts)
        .where(and(eq(alerts.userId, userId), gte(alerts.pushedAt, since)));
      return Number(row?.n ?? 0);
    },

    /** Records that alerts were pushed (only ones not pushed before). */
    async markPushed(ids: readonly string[], at: Date = new Date()): Promise<number> {
      if (ids.length === 0) return 0;
      const rows = await db
        .update(alerts)
        .set({ pushedAt: at })
        .where(and(eq(alerts.userId, userId), inArray(alerts.id, [...ids]), isNull(alerts.pushedAt)))
        .returning({ id: alerts.id });
      return rows.length;
    },

    async unreadAlertCount(): Promise<number> {
      const [row] = await db
        .select({ n: count() })
        .from(alerts)
        .where(and(eq(alerts.userId, userId), isNull(alerts.readAt), isNull(alerts.dismissedAt)));
      return Number(row?.n ?? 0);
    },

    /** Marks alerts read (ids the user does not own are ignored). Returns how many changed. */
    async markRead(ids: readonly string[], at: Date = new Date()): Promise<number> {
      if (ids.length === 0) return 0;
      return db.transaction(async (tx) => {
        const rows = await tx
          .update(alerts)
          .set({ readAt: at })
          .where(and(eq(alerts.userId, userId), inArray(alerts.id, [...ids]), isNull(alerts.readAt)))
          .returning({ id: alerts.id });
        if (rows.length > 0) {
          await tx.insert(auditLog).values(
            rows.map((r) => ({ userId, actor: "user" as const, action: "update" as const, entityType: "alerts", entityId: r.id, after: { readAt: at.toISOString() } })),
          );
        }
        return rows.length;
      });
    },

    /** Marks every new alert raised up to a moment as read; later ones ollie has not seen stay new. Returns how many changed. */
    async markAllRead(raisedUpTo: Date, at: Date = new Date()): Promise<number> {
      const rows = await db
        .select({ id: alerts.id })
        .from(alerts)
        .where(and(eq(alerts.userId, userId), isNull(alerts.readAt), isNull(alerts.dismissedAt), lte(alerts.createdAt, raisedUpTo)));
      return this.markRead(rows.map((r) => r.id), at);
    },

    /** Puts a read alert back among the new ones (the Undo on a finished alert) and takes its rating back with it. Dismissed alerts stay dismissed. */
    async markUnread(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [before] = await tx
          .select({ readAt: alerts.readAt, rating: alerts.rating })
          .from(alerts)
          .where(and(eq(alerts.userId, userId), eq(alerts.id, id), isNull(alerts.dismissedAt)))
          .for("update");
        if (!before?.readAt) return false;
        await tx.update(alerts).set({ readAt: null, rating: null, ratedAt: null }).where(and(eq(alerts.userId, userId), eq(alerts.id, id)));
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "alerts", entityId: id, before: { readAt: before.readAt.toISOString(), rating: before.rating }, after: { readAt: null, rating: null } });
        return true;
      });
    },

    /** Records whether an alert was worth reading (D-033); rating again replaces the verdict. */
    async rateAlert(id: string, rating: "worth_reading" | "not_useful", at: Date = new Date()): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [before] = await tx.select({ rating: alerts.rating }).from(alerts).where(and(eq(alerts.userId, userId), eq(alerts.id, id)));
        if (!before) return false;
        if (before.rating === rating) return true;
        await tx
          .update(alerts)
          .set({ rating, ratedAt: at, readAt: sql`coalesce(${alerts.readAt}, ${at.toISOString()}::timestamptz)` })
          .where(and(eq(alerts.userId, userId), eq(alerts.id, id)));
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "alerts", entityId: id, before: { rating: before.rating }, after: { rating } });
        return true;
      });
    },

    async dismiss(id: string, at: Date = new Date()): Promise<boolean> {
      return db.transaction(async (tx) => {
        const rows = await tx
          .update(alerts)
          .set({ dismissedAt: at, readAt: sql`coalesce(${alerts.readAt}, ${at.toISOString()}::timestamptz)` })
          .where(and(eq(alerts.userId, userId), eq(alerts.id, id), isNull(alerts.dismissedAt)))
          .returning({ id: alerts.id });
        if (rows.length === 0) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "alerts", entityId: id, after: { dismissedAt: at.toISOString() } });
        return true;
      });
    },
  };
}

export type AutomationsRepository = ReturnType<typeof automationsRepository>;

/** Server-only view across users, used by the daily scheduler job. */
export function automationSchedulerRepository(db: Database) {
  return {
    async enabledAutomations(): Promise<AutomationRow[]> {
      return db.select().from(automations).where(eq(automations.enabled, true)).orderBy(automations.userId, automations.id);
    },
  };
}
