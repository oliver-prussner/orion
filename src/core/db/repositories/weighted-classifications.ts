import { and, asc, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { toDecimal, type Decimal } from "@/core/finance";
import * as schema from "../schema";
import { auditLog, classificationCategories, classificationTrees, classificationWeights } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export class ClassificationTreeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClassificationTreeError";
  }
}

export interface ClassificationTree {
  readonly id: string;
  readonly name: string;
  readonly categories: readonly { readonly id: string; readonly name: string; readonly target: Decimal | null }[];
  /** Security id to its category weights (by category name). */
  readonly splits: ReadonlyMap<string, readonly { readonly category: string; readonly weight: Decimal }[]>;
}

const MAX_CATEGORIES = 20;
const cleanName = (raw: string, what: string) => {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length === 0 || name.length > 60) throw new ClassificationTreeError(`Give the ${what} a name of 1 to 60 characters.`);
  return name;
};
const fraction = (raw: string, what: string): Decimal => {
  let d: Decimal;
  try {
    d = toDecimal(raw);
  } catch {
    throw new ClassificationTreeError(`${what} must be a number.`);
  }
  if (d.isNegative() || d.greaterThan(1)) throw new ClassificationTreeError(`${what} must be between 0% and 100%.`);
  return d;
};

/** Weighted classifications (issue #240): ollie's trees, category targets and holding splits; every change audited. */
export function weightedClassificationsRepository(db: Database, userId: string) {
  const ownTree = async (tx: Database, treeId: string) => {
    const [tree] = await tx.select().from(classificationTrees).where(and(eq(classificationTrees.userId, userId), eq(classificationTrees.id, treeId)));
    if (!tree) throw new ClassificationTreeError("No such classification.");
    return tree;
  };
  return {
    async list(): Promise<ClassificationTree[]> {
      const trees = await db.select().from(classificationTrees).where(eq(classificationTrees.userId, userId)).orderBy(asc(classificationTrees.name));
      if (trees.length === 0) return [];
      const categories = await db
        .select()
        .from(classificationCategories)
        .where(and(eq(classificationCategories.userId, userId), inArray(classificationCategories.treeId, trees.map((t) => t.id))))
        .orderBy(asc(classificationCategories.position));
      const weights = categories.length
        ? await db
            .select()
            .from(classificationWeights)
            .where(and(eq(classificationWeights.userId, userId), inArray(classificationWeights.categoryId, categories.map((c) => c.id))))
        : [];
      const categoryById = new Map(categories.map((c) => [c.id, c]));
      return trees.map((t) => {
        const own = categories.filter((c) => c.treeId === t.id);
        const splits = new Map<string, { category: string; weight: Decimal }[]>();
        for (const w of weights) {
          const c = categoryById.get(w.categoryId)!;
          if (c.treeId !== t.id) continue;
          splits.set(w.securityId, [...(splits.get(w.securityId) ?? []), { category: c.name, weight: toDecimal(w.weight) }]);
        }
        return { id: t.id, name: t.name, categories: own.map((c) => ({ id: c.id, name: c.name, target: c.target === null ? null : toDecimal(c.target) })), splits };
      });
    },

    /** A new classification with its categories, in the order given. */
    async create(name: string, categoryNames: readonly string[]): Promise<string> {
      const treeName = cleanName(name, "classification");
      const names = [...new Set(categoryNames.map((c) => cleanName(c, "category")))];
      if (names.length === 0 || names.length > MAX_CATEGORIES) throw new ClassificationTreeError(`Give between 1 and ${MAX_CATEGORIES} categories.`);
      return db.transaction(async (tx) => {
        const [exists] = await tx.select({ id: classificationTrees.id }).from(classificationTrees).where(and(eq(classificationTrees.userId, userId), eq(classificationTrees.name, treeName)));
        if (exists) throw new ClassificationTreeError(`You already have a classification called ${treeName}.`);
        const [tree] = await tx.insert(classificationTrees).values({ userId, name: treeName }).returning();
        await tx.insert(classificationCategories).values(names.map((n, position) => ({ userId, treeId: tree!.id, name: n, position })));
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "classification_trees", entityId: tree!.id, after: { name: treeName, categories: names } });
        return tree!.id;
      });
    },

    /** Sets each category's target (a fraction as text, or null to clear); the targets may add up to at most 100%. */
    async setTargets(treeId: string, targets: ReadonlyMap<string, string | null>): Promise<void> {
      await db.transaction(async (tx) => {
        await ownTree(tx, treeId);
        const cats = await tx.select().from(classificationCategories).where(and(eq(classificationCategories.userId, userId), eq(classificationCategories.treeId, treeId)));
        const next = new Map(cats.map((c) => [c.id, c.target === null ? null : toDecimal(c.target)]));
        for (const [id, raw] of targets) {
          if (!next.has(id)) throw new ClassificationTreeError("No such category.");
          next.set(id, raw === null || raw.trim() === "" ? null : fraction(raw, "A target"));
        }
        const sum = [...next.values()].reduce((s: Decimal, t) => (t ? s.plus(t) : s), toDecimal(0));
        if (sum.greaterThan(1)) throw new ClassificationTreeError("The targets add up to more than 100%.");
        for (const c of cats) {
          const t = next.get(c.id) ?? null;
          const before = c.target === null ? null : toDecimal(c.target);
          if ((t === null && before === null) || (t && before && t.equals(before))) continue;
          await tx.update(classificationCategories).set({ target: t?.toString() ?? null }).where(eq(classificationCategories.id, c.id));
          await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "classification_categories", entityId: c.id, before: { target: c.target }, after: { target: t?.toString() ?? null } });
        }
      });
    },

    /** Replaces one security's split within a classification (category id to fraction as text; blank or 0 drops it). */
    async setSplit(treeId: string, securityId: string, weights: ReadonlyMap<string, string>): Promise<void> {
      await db.transaction(async (tx) => {
        await ownTree(tx, treeId);
        const cats = await tx.select().from(classificationCategories).where(and(eq(classificationCategories.userId, userId), eq(classificationCategories.treeId, treeId)));
        const ids = new Set(cats.map((c) => c.id));
        const parts: { categoryId: string; weight: Decimal }[] = [];
        for (const [categoryId, raw] of weights) {
          if (!ids.has(categoryId)) throw new ClassificationTreeError("No such category.");
          if (raw.trim() === "") continue;
          const w = fraction(raw, "A weight");
          if (!w.isZero()) parts.push({ categoryId, weight: w });
        }
        if (parts.reduce((s, p) => s.plus(p.weight), toDecimal(0)).greaterThan(1)) throw new ClassificationTreeError("The weights add up to more than 100%.");
        const before = await tx
          .select({ categoryId: classificationWeights.categoryId, weight: classificationWeights.weight })
          .from(classificationWeights)
          .where(and(eq(classificationWeights.userId, userId), eq(classificationWeights.securityId, securityId), inArray(classificationWeights.categoryId, [...ids])));
        await tx.delete(classificationWeights).where(and(eq(classificationWeights.userId, userId), eq(classificationWeights.securityId, securityId), inArray(classificationWeights.categoryId, [...ids])));
        if (parts.length) await tx.insert(classificationWeights).values(parts.map((p) => ({ userId, categoryId: p.categoryId, securityId, weight: p.weight.toString() })));
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "update",
          entityType: "classification_weights",
          entityId: treeId,
          before: { securityId, weights: before },
          after: { securityId, weights: parts.map((p) => ({ categoryId: p.categoryId, weight: p.weight.toString() })) },
        });
      });
    },

    async remove(treeId: string): Promise<void> {
      await db.transaction(async (tx) => {
        const tree = await ownTree(tx, treeId);
        await tx.delete(classificationTrees).where(eq(classificationTrees.id, treeId));
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "classification_trees", entityId: treeId, before: { name: tree.name } });
      });
    },
  };
}

export type WeightedClassificationsRepository = ReturnType<typeof weightedClassificationsRepository>;
