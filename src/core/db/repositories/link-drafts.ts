import { and, desc, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { RELATION_CHOICES } from "@/core/research/relation-choices";
import * as schema from "../schema";
import { auditLog, exchanges, linkDrafts, securities } from "../schema";
import { relationshipsRepository, type EntityKind, type EvidenceCategory, type NewRelationship, type RelationshipKind, type Side, type SourceType } from "./relationships";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export type LinkOtherKind = "security" | EntityKind;

export interface LinkDraftSource {
  readonly type: SourceType;
  readonly url: string;
  readonly title: string;
  readonly publisher: string;
  readonly publishedOn?: string | null;
}

export interface NewLinkDraft {
  /** The company the proposal is about; the link is phrased from its side. */
  readonly securityId: string;
  /** A RELATION_CHOICES value, e.g. "supplied-by". */
  readonly relation: string;
  readonly other: { readonly kind: "security"; readonly securityId: string } | { readonly kind: Exclude<LinkOtherKind, "security">; readonly name: string };
  readonly category: EvidenceCategory;
  readonly source?: LinkDraftSource | null;
  readonly note?: string | null;
  readonly validFrom?: string | null;
}

export interface LinkDraft {
  readonly id: string;
  readonly securityId: string;
  readonly kind: RelationshipKind;
  readonly thisIs: "from" | "to";
  /** How it reads from the company's side, e.g. "is supplied by". */
  readonly words: string;
  readonly otherKind: LinkOtherKind;
  readonly otherSecurityId: string | null;
  /** "ASX:WA1" for a listed company, the name otherwise. */
  readonly otherLabel: string;
  readonly category: EvidenceCategory;
  readonly source: LinkDraftSource | null;
  readonly note: string | null;
  readonly validFrom: string | null;
  readonly proposer: string;
  readonly status: "pending" | "accepted" | "discarded";
  readonly relationshipId: string | null;
  readonly createdAt: Date;
}

/** Proposed links that do not fit; `problems` says what to fix, one line per link. */
export class LinkDraftError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`${problems.length === 1 ? "A proposed link has a problem" : `${problems.length} proposed links have problems`}: ${problems.join(" ")}`);
    this.name = "LinkDraftError";
  }
}

const FACTUAL: ReadonlySet<EvidenceCategory> = new Set(["verified_fact", "company_reported", "company_guidance", "analyst_consensus", "external_opinion"]);
const EXPOSURES: ReadonlySet<LinkOtherKind> = new Set(["theme", "industry", "commodity", "macro_series"]);
const COMPANIES: ReadonlySet<LinkOtherKind> = new Set(["security", "private_company"]);

/** What is wrong with one proposed link, or null when it fits (the same rules the link itself is checked against). */
export function linkDraftProblem(input: NewLinkDraft): string | null {
  const choice = RELATION_CHOICES.find((c) => c.value === input.relation);
  if (!choice) return `"${input.relation}" is not a link: use ${RELATION_CHOICES.map((c) => c.value).join(", ")}.`;
  const kind = input.other.kind;
  if (choice.kind === "exposed_to" && !EXPOSURES.has(kind)) return "A company is exposed to a theme, industry, commodity or macro series.";
  if (choice.kind === "director_of" && kind !== "person") return "A director is a person.";
  if (["competitor_of", "supplier_to", "customer_of"].includes(choice.kind) && !COMPANIES.has(kind)) return "Competitors, suppliers and customers are companies: a listed code or an unlisted company.";
  if (input.other.kind === "security" && input.other.securityId === input.securityId) return "A company cannot be linked to itself.";
  if (input.other.kind !== "security" && (input.other.name.trim().length === 0 || input.other.name.trim().length > 200)) return "Give the other side's name, up to 200 characters.";
  if (FACTUAL.has(input.category) && !input.source) return "A fact needs its source: give the web address it comes from.";
  if (input.source && !/^https?:\/\//i.test(input.source.url)) return "The source needs an http or https web address.";
  if (input.validFrom && !/^\d{4}-\d{2}-\d{2}$/.test(input.validFrom)) return "Use a date like 2026-12-19.";
  if (input.note && input.note.length > 1000) return "Keep the note under 1,000 characters.";
  return null;
}

/**
 * Company links proposed through the Orion connector, waiting for ollie
 * (D-035 drafts, issue #204 links). Only ollie turns one into a link, by
 * accepting it on the company page, or discards it. Every change is audited.
 */
export function linkDraftsRepository(db: Database, userId: string) {
  async function toDrafts(rows: (typeof linkDrafts.$inferSelect)[]): Promise<LinkDraft[]> {
    const ids = [...new Set(rows.map((r) => r.otherSecurityId).filter((id): id is string => id !== null))];
    const labels =
      ids.length === 0
        ? new Map<string, string>()
        : new Map(
            (
              await db
                .select({ id: securities.id, ticker: securities.ticker, exchange: exchanges.code })
                .from(securities)
                .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id))
                .where(inArray(securities.id, ids))
            ).map((s) => [s.id, `${s.exchange}:${s.ticker}`]),
          );
    return rows.map((r) => {
      const thisIs = r.thisIs === "to" ? "to" : "from";
      const choice = RELATION_CHOICES.find((c) => c.kind === r.kind && c.thisIs === thisIs);
      return {
        id: r.id,
        securityId: r.securityId,
        kind: r.kind,
        thisIs,
        words: choice?.label ?? r.kind,
        otherKind: r.otherKind as LinkOtherKind,
        otherSecurityId: r.otherSecurityId,
        otherLabel: r.otherSecurityId ? (labels.get(r.otherSecurityId) ?? "unknown security") : (r.otherName ?? ""),
        category: r.category,
        source: (r.source as LinkDraftSource | null) ?? null,
        note: r.note,
        validFrom: r.validFrom,
        proposer: r.proposer,
        status: r.status,
        relationshipId: r.relationshipId,
        createdAt: r.createdAt,
      };
    });
  }

  async function own(id: string) {
    const [row] = await db.select().from(linkDrafts).where(and(eq(linkDrafts.userId, userId), eq(linkDrafts.id, id)));
    return row ?? null;
  }

  return {
    /**
     * Checks every proposal (throws LinkDraftError listing each problem) and stores
     * them together. A proposal already waiting with the same sides and kind is
     * skipped; `skipped` counts those.
     */
    async createMany(inputs: readonly NewLinkDraft[], proposer: string): Promise<{ drafts: LinkDraft[]; skipped: number }> {
      const problems = inputs.flatMap((input, i) => {
        const problem = linkDraftProblem(input);
        return problem ? [`Link ${i + 1}: ${problem}`] : [];
      });
      if (problems.length > 0) throw new LinkDraftError(problems);
      const { rows, skipped } = await db.transaction(async (tx) => {
        const securityIds = [...new Set(inputs.map((i) => i.securityId))];
        const waiting = await tx
          .select()
          .from(linkDrafts)
          .where(and(eq(linkDrafts.userId, userId), eq(linkDrafts.status, "pending"), inArray(linkDrafts.securityId, securityIds)));
        const keyOf = (securityId: string, kind: string, thisIs: string, otherSecurityId: string | null, otherName: string | null) =>
          [securityId, kind, thisIs, otherSecurityId ?? "", (otherName ?? "").trim().toLowerCase()].join("|");
        const seen = new Set(waiting.map((w) => keyOf(w.securityId, w.kind, w.thisIs, w.otherSecurityId, w.otherName)));
        const rows: (typeof linkDrafts.$inferSelect)[] = [];
        let skipped = 0;
        for (const input of inputs) {
          const choice = RELATION_CHOICES.find((c) => c.value === input.relation)!;
          const otherSecurityId = input.other.kind === "security" ? input.other.securityId : null;
          const otherName = input.other.kind === "security" ? null : input.other.name.trim();
          const key = keyOf(input.securityId, choice.kind, choice.thisIs, otherSecurityId, otherName);
          if (seen.has(key)) {
            skipped += 1;
            continue;
          }
          seen.add(key);
          const [row] = await tx
            .insert(linkDrafts)
            .values({
              userId,
              securityId: input.securityId,
              kind: choice.kind,
              thisIs: choice.thisIs,
              otherKind: input.other.kind,
              otherSecurityId,
              otherName,
              category: input.category,
              source: input.source ?? null,
              note: input.note?.trim() || null,
              validFrom: input.validFrom || null,
              proposer,
            })
            .returning();
          rows.push(row!);
          await tx.insert(auditLog).values({
            userId,
            actor: "user",
            action: "create",
            entityType: "link_drafts",
            entityId: row!.id,
            after: { securityId: input.securityId, kind: choice.kind, thisIs: choice.thisIs, otherKind: input.other.kind, otherSecurityId, otherName, category: input.category, proposer },
          });
        }
        return { rows, skipped };
      });
      return { drafts: await toDrafts(rows), skipped };
    },

    /** Proposals waiting for a decision, newest first; for one company when given. */
    async pending(securityId?: string): Promise<LinkDraft[]> {
      const rows = await db
        .select()
        .from(linkDrafts)
        .where(and(eq(linkDrafts.userId, userId), eq(linkDrafts.status, "pending"), securityId ? eq(linkDrafts.securityId, securityId) : undefined))
        .orderBy(desc(linkDrafts.createdAt));
      return toDrafts(rows);
    },

    /**
     * Commodity and macro exposures still waiting that the company itself
     * reports (or are verified), for the stress test (D-211). Judgements wait for ollie.
     */
    async reportedExposures(securityIds: readonly string[]): Promise<{ securityId: string; kind: EntityKind; name: string }[]> {
      if (securityIds.length === 0) return [];
      const rows = await db
        .select({ securityId: linkDrafts.securityId, kind: linkDrafts.otherKind, name: linkDrafts.otherName })
        .from(linkDrafts)
        .where(
          and(
            eq(linkDrafts.userId, userId),
            eq(linkDrafts.status, "pending"),
            eq(linkDrafts.kind, "exposed_to"),
            inArray(linkDrafts.otherKind, ["commodity", "macro_series"]),
            inArray(linkDrafts.category, ["verified_fact", "company_reported"]),
            inArray(linkDrafts.securityId, [...securityIds]),
          ),
        );
      return rows.map((r) => ({ securityId: r.securityId, kind: r.kind as EntityKind, name: r.name ?? "" }));
    },

    /**
     * Records the proposed link as ollie's own (creating the theme, person or
     * other entity if new) and marks the draft accepted. Returns the link id, or
     * null when the draft is not theirs or no longer waiting. Throws
     * RelationshipError (and leaves the draft waiting) when the link no longer fits.
     */
    async accept(id: string, at: Date = new Date()): Promise<string | null> {
      const row = await own(id);
      if (!row || row.status !== "pending") return null;
      const links = relationshipsRepository(db, userId);
      const other: Side = row.otherSecurityId
        ? { securityId: row.otherSecurityId }
        : { entityId: (await links.ensureEntity({ kind: row.otherKind as EntityKind, name: row.otherName ?? "" })).id };
      const here: Side = { securityId: row.securityId };
      const source = row.source as LinkDraftSource | null;
      const input: NewRelationship = {
        kind: row.kind,
        from: row.thisIs === "to" ? other : here,
        to: row.thisIs === "to" ? here : other,
        category: row.category,
        source: source ? { type: source.type, url: source.url, title: source.title, publisher: source.publisher, publishedOn: source.publishedOn ?? null } : null,
        note: row.note,
        validFrom: row.validFrom,
      };
      // Claim the draft first so two clicks cannot record the link twice.
      const [claimed] = await db
        .update(linkDrafts)
        .set({ status: "accepted", decidedAt: at })
        .where(and(eq(linkDrafts.userId, userId), eq(linkDrafts.id, id), eq(linkDrafts.status, "pending")))
        .returning({ id: linkDrafts.id });
      if (!claimed) return null;
      let link;
      try {
        link = await links.add(input, at);
      } catch (error) {
        await db.update(linkDrafts).set({ status: "pending", decidedAt: null }).where(and(eq(linkDrafts.userId, userId), eq(linkDrafts.id, id)));
        throw error;
      }
      await db.transaction(async (tx) => {
        await tx.update(linkDrafts).set({ relationshipId: link.id }).where(and(eq(linkDrafts.userId, userId), eq(linkDrafts.id, id)));
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "link_drafts", entityId: id, before: { status: "pending" }, after: { status: "accepted", relationshipId: link.id } });
      });
      return link.id;
    },

    async discard(id: string, at: Date = new Date()): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(linkDrafts)
          .set({ status: "discarded", decidedAt: at })
          .where(and(eq(linkDrafts.userId, userId), eq(linkDrafts.id, id), eq(linkDrafts.status, "pending")))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "link_drafts", entityId: id, before: { status: "pending" }, after: { status: "discarded" } });
        return true;
      });
    },
  };
}

export type LinkDraftsRepository = ReturnType<typeof linkDraftsRepository>;
