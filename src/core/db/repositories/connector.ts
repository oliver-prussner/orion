import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Audit trail for the Orion connector (D-031). Supabase Auth stores the grant
 * itself; Orion records each approval or refusal in the user's audit log.
 */
export function connectorRepository(db: Database, userId: string) {
  return {
    async recordConsent(input: { authorizationId: string; approved: boolean; clientName: string | null }): Promise<void> {
      await db.insert(auditLog).values({
        userId,
        actor: "user",
        action: input.approved ? "create" : "delete",
        entityType: "connector_grants",
        entityId: input.authorizationId,
        after: { approved: input.approved, client: input.clientName },
        context: input.approved ? "Claude connector access approved" : "Claude connector access refused",
      });
    },
  };
}
