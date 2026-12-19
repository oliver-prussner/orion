import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, entities, entityKindEnum, exchanges, relationshipKindEnum, relationships, securities, sources, sourceTypeEnum, evidenceCategoryEnum } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export type EntityKind = (typeof entityKindEnum.enumValues)[number];
export type RelationshipKind = (typeof relationshipKindEnum.enumValues)[number];
export type EvidenceCategory = (typeof evidenceCategoryEnum.enumValues)[number];
export type SourceType = (typeof sourceTypeEnum.enumValues)[number];
export type EntityRow = typeof entities.$inferSelect;

export const ENTITY_KINDS = entityKindEnum.enumValues;
export const RELATIONSHIP_KINDS = relationshipKindEnum.enumValues;

/** How each relationship reads, from its "from" side and from its "to" side. */
export const RELATIONSHIP_WORDING: Record<RelationshipKind, { forward: string; backward: string }> = {
  competitor_of: { forward: "competes with", backward: "competes with" },
  supplier_to: { forward: "supplies", backward: "is supplied by" },
  customer_of: { forward: "is a customer of", backward: "has as a customer" },
  exposed_to: { forward: "is exposed to", backward: "affects" },
  director_of: { forward: "is a director of", backward: "has as a director" },
};

const FACTUAL: ReadonlySet<EvidenceCategory> = new Set(["verified_fact", "company_reported", "company_guidance", "analyst_consensus", "external_opinion"]);
/** Entity kinds a company can be exposed to. */
const EXPOSURES: ReadonlySet<EntityKind> = new Set(["theme", "industry", "commodity", "macro_series"]);

export type Side = { securityId: string } | { entityId: string };

export interface NewRelationship {
  kind: RelationshipKind;
  from: Side;
  to: Side;
  category: EvidenceCategory;
  source?: { type: SourceType; title: string; publisher: string; url: string; publishedOn?: string | null } | null;
  note?: string | null;
  validFrom?: string | null;
}

/** One side of a link as shown to the user. */
export interface LinkEnd {
  kind: "security" | EntityKind;
  id: string;
  /** "ASX:WA1" for a security, the entity's name otherwise. */
  label: string;
  name: string;
}

export interface RelationshipView {
  id: string;
  kind: RelationshipKind;
  from: LinkEnd;
  to: LinkEnd;
  category: EvidenceCategory;
  note: string | null;
  validFrom: string | null;
  validTo: string | null;
  recordedAt: Date;
  source: { title: string; publisher: string; url: string | null; publishedOn: string | null } | null;
}

/** A company linked to another through a direct link or a shared entity. */
export interface RelatedSecurity {
  securityId: string;
  label: string;
  /** How they are linked, e.g. "competes with" or "both exposed to Lithium". */
  via: string;
}

export class RelationshipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RelationshipError";
  }
}

const isSecurity = (side: Side): side is { securityId: string } => "securityId" in side;

/**
 * Entities and relationships for one user (ARCHITECTURE §12.2, issue #204).
 * Every query filters by `userId`; every change is audited.
 */
export function relationshipsRepository(db: Database, userId: string) {
  async function ownEntities(ids: readonly string[]): Promise<Map<string, EntityRow>> {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select()
      .from(entities)
      .where(and(eq(entities.userId, userId), inArray(entities.id, [...ids])));
    return new Map(rows.map((r) => [r.id, r]));
  }

  async function securityLabels(ids: readonly string[]): Promise<Map<string, { label: string; name: string }>> {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select({ id: securities.id, ticker: securities.ticker, name: securities.name, exchange: exchanges.code })
      .from(securities)
      .innerJoin(exchanges, eq(securities.exchangeId, exchanges.id))
      .where(inArray(securities.id, [...ids]));
    return new Map(rows.map((r) => [r.id, { label: `${r.exchange}:${r.ticker}`, name: r.name }]));
  }

  async function views(rows: (typeof relationships.$inferSelect)[]): Promise<RelationshipView[]> {
    const securityIds = new Set<string>();
    const entityIds = new Set<string>();
    for (const r of rows) {
      for (const id of [r.fromSecurityId, r.toSecurityId]) if (id) securityIds.add(id);
      for (const id of [r.fromEntityId, r.toEntityId]) if (id) entityIds.add(id);
    }
    const sourceIds = rows.map((r) => r.sourceId).filter((id): id is string => id !== null);
    const [secs, ents, srcs] = await Promise.all([
      securityLabels([...securityIds]),
      ownEntities([...entityIds]),
      sourceIds.length === 0 ? Promise.resolve([]) : db.select().from(sources).where(and(eq(sources.userId, userId), inArray(sources.id, sourceIds))),
    ]);
    const sourceById = new Map(srcs.map((s) => [s.id, s]));
    const end = (securityId: string | null, entityId: string | null): LinkEnd => {
      if (securityId) {
        const s = secs.get(securityId);
        return { kind: "security", id: securityId, label: s?.label ?? "unknown security", name: s?.name ?? "" };
      }
      const e = ents.get(entityId!);
      return { kind: e?.kind ?? "theme", id: entityId!, label: e?.name ?? "unknown", name: e?.name ?? "" };
    };
    return rows.map((r) => {
      const source = r.sourceId ? sourceById.get(r.sourceId) : undefined;
      return {
        id: r.id,
        kind: r.kind,
        from: end(r.fromSecurityId, r.fromEntityId),
        to: end(r.toSecurityId, r.toEntityId),
        category: r.category,
        note: r.note,
        validFrom: r.validFrom,
        validTo: r.validTo,
        recordedAt: r.createdAt,
        source: source ? { title: source.title, publisher: source.publisher, url: source.url, publishedOn: source.publishedOn } : null,
      };
    });
  }

  return {
    async listEntities(kind?: EntityKind): Promise<EntityRow[]> {
      const conditions = [eq(entities.userId, userId)];
      if (kind) conditions.push(eq(entities.kind, kind));
      return db
        .select()
        .from(entities)
        .where(and(...conditions))
        .orderBy(asc(entities.kind), asc(sql`lower(${entities.name})`));
    },

    async getEntity(id: string): Promise<EntityRow | null> {
      return (await ownEntities([id])).get(id) ?? null;
    },

    /** The entity of this kind and name (any letter case), created if new. */
    async ensureEntity(input: { kind: EntityKind; name: string; description?: string | null }): Promise<EntityRow> {
      const name = input.name.trim();
      if (!name || name.length > 200) throw new RelationshipError("Give the name, up to 200 characters.");
      return db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(entities)
          .where(and(eq(entities.userId, userId), eq(entities.kind, input.kind), sql`lower(${entities.name}) = lower(${name})`));
        if (existing) return existing;
        const [row] = await tx
          .insert(entities)
          .values({ userId, kind: input.kind, name, description: input.description?.trim() || null })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "entities", entityId: row!.id, after: { kind: row!.kind, name: row!.name } });
        return row!;
      });
    },

    /** Records a link after checking both sides belong to the user and fit the kind. */
    async add(input: NewRelationship, now = new Date()): Promise<RelationshipView> {
      const entityIds = [input.from, input.to].filter((s): s is { entityId: string } => !isSecurity(s)).map((s) => s.entityId);
      const owned = await ownEntities(entityIds);
      for (const id of entityIds) if (!owned.has(id)) throw new RelationshipError("That theme, person or other entity was not found.");
      const kindOf = (side: Side): "security" | EntityKind => (isSecurity(side) ? "security" : owned.get(side.entityId)!.kind);
      const from = kindOf(input.from);
      const to = kindOf(input.to);

      if (isSecurity(input.from) && isSecurity(input.to) && input.from.securityId === input.to.securityId) throw new RelationshipError("A company cannot be linked to itself.");
      if (!isSecurity(input.from) && !isSecurity(input.to) && input.from.entityId === input.to.entityId) throw new RelationshipError("An entity cannot be linked to itself.");
      if (input.kind === "director_of" && (from !== "person" || (to !== "security" && to !== "private_company")))
        throw new RelationshipError("A director link goes from a person to a company.");
      if (input.kind === "exposed_to" && (!EXPOSURES.has(to as EntityKind) || (from !== "security" && from !== "private_company")))
        throw new RelationshipError("An exposure link goes from a company to a theme, industry, commodity or macro series.");
      if (["competitor_of", "supplier_to", "customer_of"].includes(input.kind) && [from, to].some((k) => k !== "security" && k !== "private_company"))
        throw new RelationshipError("Competitor, supplier and customer links join two companies.");
      if (FACTUAL.has(input.category) && !input.source) throw new RelationshipError("A fact needs its source: give the web address it comes from.");
      if (input.validFrom && !/^\d{4}-\d{2}-\d{2}$/.test(input.validFrom)) throw new RelationshipError("Use a date like 2026-12-19.");

      const [row] = await db.transaction(async (tx) => {
        let sourceId: string | null = null;
        if (input.source) {
          const [source] = await tx
            .insert(sources)
            .values({
              userId,
              type: input.source.type,
              title: input.source.title.trim(),
              publisher: input.source.publisher.trim(),
              url: input.source.url.trim(),
              publishedOn: input.source.publishedOn || null,
              retrievedAt: now,
              securityId: isSecurity(input.from) ? input.from.securityId : isSecurity(input.to) ? input.to.securityId : null,
            })
            .returning({ id: sources.id });
          sourceId = source!.id;
        }
        const inserted = await tx
          .insert(relationships)
          .values({
            userId,
            kind: input.kind,
            fromSecurityId: isSecurity(input.from) ? input.from.securityId : null,
            fromEntityId: isSecurity(input.from) ? null : input.from.entityId,
            toSecurityId: isSecurity(input.to) ? input.to.securityId : null,
            toEntityId: isSecurity(input.to) ? null : input.to.entityId,
            category: input.category,
            sourceId,
            note: input.note?.trim() || null,
            validFrom: input.validFrom || null,
          })
          .returning();
        const r = inserted[0]!;
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "relationships",
          entityId: r.id,
          after: { kind: r.kind, from: input.from, to: input.to, category: r.category, sourceId, validFrom: r.validFrom },
        });
        return inserted;
      });
      return (await views([row!]))[0]!;
    },

    /** Marks a link as no longer holding from `validTo`; the row stays for history. */
    async end(id: string, validTo: string): Promise<void> {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(validTo)) throw new RelationshipError("Use a date like 2026-12-19.");
      await db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(relationships)
          .where(and(eq(relationships.userId, userId), eq(relationships.id, id)));
        if (!before) throw new RelationshipError("That link was not found.");
        if (before.validTo) throw new RelationshipError("That link has already ended.");
        if (before.validFrom && validTo < before.validFrom) throw new RelationshipError("The end date is before the link started.");
        await tx.update(relationships).set({ validTo }).where(eq(relationships.id, id));
        await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "relationships", entityId: id, before: { validTo: null }, after: { validTo } });
      });
    },

    /** Deletes a link entered by mistake (audited with what it said). */
    async remove(id: string): Promise<void> {
      await db.transaction(async (tx) => {
        const [before] = await tx
          .delete(relationships)
          .where(and(eq(relationships.userId, userId), eq(relationships.id, id)))
          .returning();
        if (!before) return;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "relationships", entityId: id, before: { ...before } });
      });
    },

    /** Every link touching a security, current ones first, then ended ones. */
    async forSecurity(securityId: string): Promise<RelationshipView[]> {
      const rows = await db
        .select()
        .from(relationships)
        .where(and(eq(relationships.userId, userId), or(eq(relationships.fromSecurityId, securityId), eq(relationships.toSecurityId, securityId))))
        .orderBy(sql`${relationships.validTo} is not null`, asc(relationships.kind), asc(relationships.createdAt));
      return views(rows);
    },

    /**
     * Current "is exposed to" links from the given securities to commodities and
     * macro series (e.g. gold, interest rates), for scenario shocks.
     */
    async exposuresOf(securityIds: readonly string[]): Promise<{ securityId: string; kind: EntityKind; name: string }[]> {
      if (securityIds.length === 0) return [];
      const rows = await db
        .select({ securityId: relationships.fromSecurityId, kind: entities.kind, name: entities.name })
        .from(relationships)
        .innerJoin(entities, and(eq(entities.id, relationships.toEntityId), eq(entities.userId, userId)))
        .where(
          and(
            eq(relationships.userId, userId),
            eq(relationships.kind, "exposed_to"),
            isNull(relationships.validTo),
            inArray(relationships.fromSecurityId, [...securityIds]),
            inArray(entities.kind, ["commodity", "macro_series"]),
          ),
        );
      return rows.filter((r): r is { securityId: string; kind: EntityKind; name: string } => r.securityId !== null);
    },

    /** Every link touching an entity. */
    async forEntity(entityId: string): Promise<RelationshipView[]> {
      const rows = await db
        .select()
        .from(relationships)
        .where(and(eq(relationships.userId, userId), or(eq(relationships.fromEntityId, entityId), eq(relationships.toEntityId, entityId))))
        .orderBy(sql`${relationships.validTo} is not null`, asc(relationships.kind), asc(relationships.createdAt));
      return views(rows);
    },

    /**
     * Listed companies related to one company by a current link: directly, or
     * through a shared entity (two companies exposed to the same theme, or with
     * the same director). How events on one company will reach theses on others.
     */
    async relatedSecurities(securityId: string): Promise<RelatedSecurity[]> {
      const current = isNull(relationships.validTo);
      const direct = await db
        .select()
        .from(relationships)
        .where(and(eq(relationships.userId, userId), current, or(eq(relationships.fromSecurityId, securityId), eq(relationships.toSecurityId, securityId))));
      const found = new Map<string, string>();
      for (const r of direct) {
        const other = r.fromSecurityId === securityId ? r.toSecurityId : r.fromSecurityId;
        if (other && other !== securityId && !found.has(other)) {
          const words = RELATIONSHIP_WORDING[r.kind];
          found.set(other, r.fromSecurityId === securityId ? words.forward : words.backward);
        }
      }
      const sharedEntityIds = [...new Set(direct.map((r) => (r.fromSecurityId === securityId ? r.toEntityId : r.fromEntityId)).filter((id): id is string => id !== null))];
      if (sharedEntityIds.length > 0) {
        const [viaEntity, ents] = await Promise.all([
          db
            .select()
            .from(relationships)
            .where(and(eq(relationships.userId, userId), current, or(inArray(relationships.toEntityId, sharedEntityIds), inArray(relationships.fromEntityId, sharedEntityIds)))),
          ownEntities(sharedEntityIds),
        ]);
        for (const r of viaEntity) {
          const other = r.fromSecurityId ?? r.toSecurityId;
          const entityId = r.toEntityId ?? r.fromEntityId;
          if (!other || other === securityId || found.has(other) || !entityId) continue;
          const entity = ents.get(entityId);
          if (entity) found.set(other, `linked through ${entity.name}`);
        }
      }
      const labels = await securityLabels([...found.keys()]);
      return [...found.entries()]
        .map(([id, via]) => ({ securityId: id, label: labels.get(id)?.label ?? "unknown security", via }))
        .sort((a, b) => a.label.localeCompare(b.label));
    },
  };
}

export type RelationshipsRepository = ReturnType<typeof relationshipsRepository>;
