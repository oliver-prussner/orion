import { desc, eq, max } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { toDecimal, validLimit, type Decimal, type PolicyLimits } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, investmentPolicyVersions } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface PolicyVersion extends PolicyLimits {
  readonly id: string;
  readonly versionNumber: number;
  readonly goals: string;
  readonly horizonYears: number | null;
  readonly requiredReturnPercent: Decimal | null;
  readonly otherRules: string | null;
  readonly changeSummary: string;
  readonly createdAt: Date;
}

/** Input for a new version; numbers as plain decimal strings, empty = no limit. */
export interface NewPolicyVersion {
  readonly goals: string;
  readonly horizonYears: number | null;
  readonly maxPositionPercent: string | null;
  readonly maxSectorPercent: string | null;
  readonly maxSpeculativePercent: string | null;
  readonly requiredReturnPercent: string | null;
  readonly otherRules: string | null;
  readonly changeSummary: string;
}

export class PolicyVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyVersionError";
  }
}

const dec = (v: string | null): Decimal | null => (v === null ? null : toDecimal(v));

const toVersion = (r: typeof investmentPolicyVersions.$inferSelect): PolicyVersion => ({
  id: r.id,
  versionNumber: r.versionNumber,
  goals: r.goals,
  horizonYears: r.horizonYears,
  maxPositionPercent: dec(r.maxPositionPercent),
  maxSectorPercent: dec(r.maxSectorPercent),
  maxSpeculativePercent: dec(r.maxSpeculativePercent),
  requiredReturnPercent: dec(r.requiredReturnPercent),
  otherRules: r.otherRules,
  changeSummary: r.changeSummary,
  createdAt: r.createdAt,
});

/**
 * Orion's suggested policy, in force until ollie saves their own (2026-12-19:
 * ollie asked Orion to choose: long-term, willing to be somewhat more
 * aggressive, wants to spread across more sectors). Version 0 means "not saved".
 */
export const SUGGESTED_POLICY: PolicyVersion = {
  id: "suggested",
  versionNumber: 0,
  goals:
    "Grow wealth over the long term. Accept somewhat more risk than a broad index fund for a higher expected return. Spread the portfolio across more sectors and markets: a new idea that adds a sector not yet owned is preferred to adding to a sector already held.",
  horizonYears: 10,
  maxPositionPercent: toDecimal(20),
  maxSectorPercent: toDecimal(35),
  maxSpeculativePercent: toDecimal(25),
  requiredReturnPercent: toDecimal(10),
  otherRules: "Index ETFs do not count towards the single-company limit. Review any holding whose thesis breaks before adding to it.",
  changeSummary: "Suggested by Orion from your answers on 19 December 2026. Not saved yet: save it as it is or change any number.",
  createdAt: new Date("2026-12-19T00:00:00Z"),
};

const NUMERIC_KEYS = new Set<string>(["maxPositionPercent", "maxSectorPercent", "maxSpeculativePercent", "requiredReturnPercent"]);
const CONTENT_KEYS = ["goals", "horizonYears", "maxPositionPercent", "maxSectorPercent", "maxSpeculativePercent", "requiredReturnPercent", "otherRules"] as const;

/**
 * ollie's investment policy (issue #189). Every change is a new immutable
 * version, audited. The highest version is in force.
 */
export function investmentPolicyRepository(db: Database, userId: string) {
  return {
    async current(): Promise<PolicyVersion | null> {
      const [row] = await db.select().from(investmentPolicyVersions).where(eq(investmentPolicyVersions.userId, userId)).orderBy(desc(investmentPolicyVersions.versionNumber)).limit(1);
      return row ? toVersion(row) : null;
    },

    /** The saved policy in force, or Orion's suggested policy (version 0) until one is saved. */
    async effective(): Promise<PolicyVersion> {
      return (await this.current()) ?? SUGGESTED_POLICY;
    },

    /** Every version, newest first. */
    async history(): Promise<PolicyVersion[]> {
      const rows = await db.select().from(investmentPolicyVersions).where(eq(investmentPolicyVersions.userId, userId)).orderBy(desc(investmentPolicyVersions.versionNumber));
      return rows.map(toVersion);
    },

    async saveVersion(input: NewPolicyVersion): Promise<PolicyVersion> {
      for (const limit of [input.maxPositionPercent, input.maxSectorPercent, input.maxSpeculativePercent]) {
        if (!validLimit(dec(limit))) throw new PolicyVersionError("A limit must be above 0 and at most 100 percent.");
      }
      return db.transaction(async (tx) => {
        const [{ latest } = { latest: null }] = await tx
          .select({ latest: max(investmentPolicyVersions.versionNumber) })
          .from(investmentPolicyVersions)
          .where(eq(investmentPolicyVersions.userId, userId));
        if (latest) {
          const [previous] = await tx.select().from(investmentPolicyVersions).where(eq(investmentPolicyVersions.userId, userId)).orderBy(desc(investmentPolicyVersions.versionNumber)).limit(1);
          const same = CONTENT_KEYS.every((k) => {
            const a = previous![k];
            const b = input[k];
            if (a === null || b === null) return a === b;
            return NUMERIC_KEYS.has(k) ? toDecimal(String(a)).equals(String(b)) : a === b;
          });
          if (same) throw new PolicyVersionError("The policy has not changed.");
        }
        const [row] = await tx
          .insert(investmentPolicyVersions)
          .values({ userId, versionNumber: (latest ?? 0) + 1, ...input })
          .returning();
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "investment_policy_versions",
          entityId: row!.id,
          after: { versionNumber: row!.versionNumber, ...input },
        });
        return toVersion(row!);
      });
    },
  };
}

export type InvestmentPolicyRepository = ReturnType<typeof investmentPolicyRepository>;
