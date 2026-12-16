import { and, asc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { accounts, auditLog, transactions } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type AccountRow = typeof accounts.$inferSelect;
export type NewAccount = Omit<typeof accounts.$inferInsert, "id" | "userId" | "createdAt" | "updatedAt">;
export type TransactionRow = typeof transactions.$inferSelect;
export type NewTransaction = Omit<typeof transactions.$inferInsert, "id" | "userId" | "createdAt" | "updatedAt">;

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

    async addTransaction(input: NewTransaction, context?: string): Promise<TransactionRow> {
      return db.transaction(async (tx) => {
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
        return row!;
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
