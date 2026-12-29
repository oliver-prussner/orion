import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { accounts, auditLog, importBatches, transactions } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type AccountRow = typeof accounts.$inferSelect;
export type NewAccount = Omit<typeof accounts.$inferInsert, "id" | "userId" | "createdAt" | "updatedAt">;
export type TransactionRow = typeof transactions.$inferSelect;
export type NewTransaction = Omit<typeof transactions.$inferInsert, "id" | "userId" | "createdAt" | "updatedAt">;
export type ImportBatchRow = typeof importBatches.$inferSelect;
export type NewImportBatch = Pick<typeof importBatches.$inferInsert, "accountId" | "source" | "fileName" | "fileSha256">;

export interface ImportResult {
  batch: ImportBatchRow;
  inserted: TransactionRow[];
  /** External references already in the account, left untouched. */
  skippedReferences: string[];
}

/** JSON-safe copy of a row for the audit log (dates become ISO strings). */
function snapshot(row: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
}

/**
 * Accounts and transactions for one user. Every query filters by `userId`
 * (CLAUDE.md §4) and every change writes an audit entry in the same database
 * transaction, so a change without its audit record cannot happen.
 */
export function portfolioRepository(db: Database, userId: string) {
  return {
    async createAccount(input: NewAccount): Promise<AccountRow> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .insert(accounts)
          .values({ ...input, userId })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "accounts", entityId: row!.id, after: snapshot(row!) });
        return row!;
      });
    },

    async listAccounts(): Promise<AccountRow[]> {
      return db.select().from(accounts).where(eq(accounts.userId, userId)).orderBy(asc(accounts.name));
    },

    async getAccount(id: string): Promise<AccountRow | null> {
      const [row] = await db.select().from(accounts).where(and(eq(accounts.userId, userId), eq(accounts.id, id)));
      return row ?? null;
    },

    /** Sets (or clears, with null) the account's benchmark security. Audited. Returns false when the account is not the user's. */
    async setBenchmark(accountId: string, securityId: string | null): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [current] = await tx.select().from(accounts).where(and(eq(accounts.userId, userId), eq(accounts.id, accountId))).for("update");
        if (!current) return false;
        if (current.benchmarkSecurityId === securityId) return true;
        await tx.update(accounts).set({ benchmarkSecurityId: securityId }).where(and(eq(accounts.userId, userId), eq(accounts.id, accountId)));
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "update",
          entityType: "accounts",
          entityId: accountId,
          before: { benchmarkSecurityId: current.benchmarkSecurityId },
          after: { benchmarkSecurityId: securityId },
          context: "portfolio: benchmark",
        });
        return true;
      });
    },

    async addTransaction(input: NewTransaction, context?: string): Promise<TransactionRow> {
      return (await this.addTransactions([input], context))[0]!;
    },

    /** Adds several transactions (e.g. a DRP's dividend and allotment) together: all or none. */
    async addTransactions(inputs: readonly NewTransaction[], context?: string): Promise<TransactionRow[]> {
      return db.transaction(async (tx) => {
        const rows: TransactionRow[] = [];
        for (const input of inputs) {
          const [row] = await tx
            .insert(transactions)
            .values({ ...input, userId })
            .returning();
          await tx.insert(auditLog).values({
            userId,
            actor: "user",
            action: "create",
            entityType: "transactions",
            entityId: row!.id,
            after: snapshot(row!),
            context,
          });
          rows.push(row!);
        }
        return rows;
      });
    },

    /** Transactions of one account in ledger order (trade date, then entry order). */
    async listTransactions(accountId: string): Promise<TransactionRow[]> {
      return db
        .select()
        .from(transactions)
        .where(and(eq(transactions.userId, userId), eq(transactions.accountId, accountId)))
        .orderBy(asc(transactions.tradeDate), asc(transactions.createdAt), asc(transactions.id));
    },

    /** Every account's transactions in one read, each account's in ledger order. */
    async listTransactionsByAccount(): Promise<Map<string, TransactionRow[]>> {
      const rows = await db
        .select()
        .from(transactions)
        .where(eq(transactions.userId, userId))
        .orderBy(asc(transactions.tradeDate), asc(transactions.createdAt), asc(transactions.id));
      return Map.groupBy(rows, (r) => r.accountId);
    },

    /** Buy transactions of one security across the user's accounts, oldest first (bias checks, #197). */
    async buysOfSecurity(securityId: string): Promise<TransactionRow[]> {
      return db
        .select()
        .from(transactions)
        .where(and(eq(transactions.userId, userId), eq(transactions.securityId, securityId), eq(transactions.type, "buy")))
        .orderBy(asc(transactions.tradeDate), asc(transactions.createdAt), asc(transactions.id));
    },

    /** The external references from `references` that the account already has. */
    async existingReferences(accountId: string, references: readonly string[]): Promise<Set<string>> {
      if (references.length === 0) return new Set();
      const rows = await db
        .select({ ref: transactions.externalReference })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            eq(transactions.accountId, accountId),
            isNotNull(transactions.externalReference),
            inArray(transactions.externalReference, [...references]),
          ),
        );
      return new Set(rows.map((r) => r.ref!));
    },

    /** A previous import of the same file (by SHA-256), if any. */
    async findImportBatch(fileSha256: string): Promise<ImportBatchRow | null> {
      const [row] = await db
        .select()
        .from(importBatches)
        .where(and(eq(importBatches.userId, userId), eq(importBatches.fileSha256, fileSha256)));
      return row ?? null;
    },

    /**
     * Records an import in one database transaction: the batch (committed), every
     * transaction whose external reference is not already in the account, and an
     * audit entry for each. Rows must all carry an external reference.
     */
    async importTransactions(batch: NewImportBatch, rows: readonly Omit<NewTransaction, "accountId" | "importBatchId">[]): Promise<ImportResult> {
      if (rows.some((r) => !r.externalReference)) throw new Error("Imported transactions need an external reference");
      return db.transaction(async (tx) => {
        const [account] = await tx.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.userId, userId), eq(accounts.id, batch.accountId)));
        if (!account) throw new Error(`Account ${batch.accountId} not found`);
        const existing = await tx
          .select({ ref: transactions.externalReference })
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, userId),
              eq(transactions.accountId, batch.accountId),
              inArray(transactions.externalReference, rows.map((r) => r.externalReference!)),
            ),
          );
        const skip = new Set(existing.map((r) => r.ref!));
        const toInsert = rows.filter((r) => !skip.has(r.externalReference!));

        const [batchRow] = await tx
          .insert(importBatches)
          .values({ ...batch, userId, status: "committed", rowCount: toInsert.length, committedAt: new Date() })
          .returning();
        await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "import_batches", entityId: batchRow!.id, after: snapshot(batchRow!) });

        const inserted = toInsert.length
          ? await tx
              .insert(transactions)
              .values(toInsert.map((r) => ({ ...r, userId, accountId: batch.accountId, importBatchId: batchRow!.id })))
              .returning()
          : [];
        if (inserted.length) {
          await tx.insert(auditLog).values(
            inserted.map((row) => ({
              userId,
              actor: "user" as const,
              action: "create" as const,
              entityType: "transactions",
              entityId: row.id,
              after: snapshot(row),
              context: `import ${batchRow!.id}`,
            })),
          );
        }
        return { batch: batchRow!, inserted, skippedReferences: rows.map((r) => r.externalReference!).filter((ref) => skip.has(ref)) };
      });
    },

    /** Deletes one transaction; the audit entry keeps a full copy of what was removed. */
    async deleteTransaction(id: string): Promise<boolean> {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .delete(transactions)
          .where(and(eq(transactions.userId, userId), eq(transactions.id, id)))
          .returning();
        if (!row) return false;
        await tx.insert(auditLog).values({ userId, actor: "user", action: "delete", entityType: "transactions", entityId: id, before: snapshot(row) });
        return true;
      });
    },
  };
}

export type PortfolioRepository = ReturnType<typeof portfolioRepository>;
