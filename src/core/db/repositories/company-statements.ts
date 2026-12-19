import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { FinancialStatement, ProviderId } from "@/core/marketdata/types";
import * as schema from "../schema";
import { auditLog } from "../schema";
import { writeStatements } from "./financial-statements";
import { providerResponsesRepository } from "./provider-responses";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface CompanyStatementsImport {
  readonly provider: ProviderId;
  readonly securityId: string;
  readonly securityLabel: string;
  readonly statements: readonly FinancialStatement[];
  /** The statements file exactly as received. */
  readonly rawBody: string;
  readonly fileName: string;
  readonly sourceUrl: string;
  readonly sourceTitle: string;
  readonly retrievedAt: Date;
}

/**
 * Statements copied from a company's own report and imported by a user
 * (issue #188). In one transaction: the file is kept as received in the raw
 * response store, the statements are stored next to provider statements
 * (a re-import of a period replaces it), and the import is audited.
 */
export function companyStatementsRepository(db: Database, userId: string) {
  return {
    async import(input: CompanyStatementsImport): Promise<{ statementsWritten: number; bodySha256: string }> {
      return db.transaction(async (tx) => {
        const raw = await providerResponsesRepository(tx).save({
          provider: input.provider,
          requestKey: `statements/${input.securityLabel}`,
          request: input.sourceUrl,
          contentType: "application/json",
          body: input.rawBody,
          licence: "personal",
          retrievedAt: input.retrievedAt,
        });
        const statementsWritten = await writeStatements(tx, input.securityId, input.statements, {
          provider: input.provider,
          licence: "personal",
          retrievedAt: input.retrievedAt,
        });
        await tx.insert(auditLog).values({
          userId,
          actor: "user",
          action: "create",
          entityType: "financial_reports",
          entityId: input.securityId,
          after: {
            security: input.securityLabel,
            periods: [...new Set(input.statements.map((s) => s.fiscalPeriod))],
            statements: statementsWritten,
            source: { title: input.sourceTitle, url: input.sourceUrl },
            file: input.fileName,
            bodySha256: raw.bodySha256,
          },
        });
        return { statementsWritten, bodySha256: raw.bodySha256 };
      });
    },
  };
}

export type CompanyStatementsRepository = ReturnType<typeof companyStatementsRepository>;
