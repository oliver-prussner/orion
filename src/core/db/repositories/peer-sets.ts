import { and, asc, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../schema";
import { auditLog, exchanges, peerSetMembers, peerSets, securities } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type PeerSetRow = typeof peerSets.$inferSelect;
export type PeerSetMemberRow = typeof peerSetMembers.$inferSelect;
type SecurityRow = typeof securities.$inferSelect;

export const MAX_PEERS = 20;
export const MAX_PEER_REASON_LENGTH = 300;
export const MAX_PEER_NOTES_LENGTH = 1000;

export interface PeerView {
  member: PeerSetMemberRow;
  security: SecurityRow;
  exchangeCode: string;
}

export interface PeerSetView {
  set: PeerSetRow;
  /** In the order ollie listed them. */
  peers: PeerView[];
}

export interface PeerInput {
  securityId: string;
  reason: string;
}

export class PeerSetInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PeerSetInputError";
  }
}

function snapshot(row: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
}

function checkPeers(subjectId: string, peers: readonly PeerInput[], notes: string | null): void {
  if (peers.length > MAX_PEERS) throw new PeerSetInputError(`A peer set can hold at most ${MAX_PEERS} companies.`);
  const ids = peers.map((p) => p.securityId);
  if (new Set(ids).size !== ids.length) throw new PeerSetInputError("A company appears more than once.");
  if (ids.includes(subjectId)) throw new PeerSetInputError("A company cannot be its own peer.");
  for (const p of peers) {
    const reason = p.reason.trim();
    if (reason.length === 0) throw new PeerSetInputError("Every peer needs a reason it was chosen.");
    if (reason.length > MAX_PEER_REASON_LENGTH) throw new PeerSetInputError(`A reason can be at most ${MAX_PEER_REASON_LENGTH} characters.`);
  }
  if (notes !== null && notes.length > MAX_PEER_NOTES_LENGTH) throw new PeerSetInputError(`Notes can be at most ${MAX_PEER_NOTES_LENGTH} characters.`);
}

/**
 * Peer sets for one user: one list of comparable companies per company, each
 * with a reason. Every query filters by `userId` (CLAUDE.md §4) and every change
 * writes an audit entry in the same transaction.
 */
export function peerSetsRepository(db: Database, userId: string) {
  async function ownSet(tx: Database, securityId: string): Promise<PeerSetRow | null> {
    const [row] = await tx.select().from(peerSets).where(and(eq(peerSets.userId, userId), eq(peerSets.securityId, securityId)));
    return row ?? null;
  }

  return {
    /** The company's peer set with its peers, or null when none is saved. */
    async getForSecurity(securityId: string): Promise<PeerSetView | null> {
      const set = await ownSet(db, securityId);
      if (!set) return null;
      const peers = await db
        .select({ member: peerSetMembers, security: securities, exchangeCode: exchanges.code })
        .from(peerSetMembers)
        .innerJoin(securities, eq(securities.id, peerSetMembers.securityId))
        .innerJoin(exchanges, eq(exchanges.id, securities.exchangeId))
        .where(and(eq(peerSetMembers.userId, userId), eq(peerSetMembers.peerSetId, set.id)))
        .orderBy(asc(peerSetMembers.position));
      return { set, peers };
    },

    /**
     * Saves the company's peers (replacing any earlier list) and notes. Creates
     * the peer set on first save. Valuation versions keep their own copy, so a
     * change here never alters a saved valuation.
     */
    async savePeers(securityId: string, input: { peers: readonly PeerInput[]; notes?: string | null }): Promise<PeerSetRow> {
      const notes = input.notes?.trim() ? input.notes.trim() : null;
      checkPeers(securityId, input.peers, notes);
      return db.transaction(async (tx) => {
        const ids = [securityId, ...input.peers.map((p) => p.securityId)];
        const found = await tx.select({ id: securities.id }).from(securities).where(inArray(securities.id, ids));
        if (found.length !== ids.length) throw new PeerSetInputError("One of the companies is not in the security master.");

        let set = await ownSet(tx, securityId);
        if (!set) {
          const [row] = await tx.insert(peerSets).values({ userId, securityId, notes }).returning();
          set = row!;
          await tx.insert(auditLog).values({ userId, actor: "user", action: "create", entityType: "peer_sets", entityId: set.id, after: snapshot(set) });
        } else if (set.notes !== notes) {
          const [row] = await tx
            .update(peerSets)
            .set({ notes })
            .where(and(eq(peerSets.userId, userId), eq(peerSets.id, set.id)))
            .returning();
          await tx.insert(auditLog).values({ userId, actor: "user", action: "update", entityType: "peer_sets", entityId: set.id, before: snapshot(set), after: snapshot(row!) });
          set = row!;
        }

        const removed = await tx
          .delete(peerSetMembers)
          .where(and(eq(peerSetMembers.userId, userId), eq(peerSetMembers.peerSetId, set.id)))
          .returning();
        if (removed.length > 0) {
          await tx.insert(auditLog).values(
            removed.map((r) => ({ userId, actor: "user" as const, action: "delete" as const, entityType: "peer_set_members", entityId: r.id, before: snapshot(r), context: `peers of peer set ${set!.id} replaced` })),
          );
        }
        if (input.peers.length > 0) {
          const rows = await tx
            .insert(peerSetMembers)
            .values(input.peers.map((p, position) => ({ userId, peerSetId: set!.id, securityId: p.securityId, reason: p.reason.trim(), position })))
            .returning();
          await tx.insert(auditLog).values(
            rows.map((r) => ({ userId, actor: "user" as const, action: "create" as const, entityType: "peer_set_members", entityId: r.id, after: snapshot(r) })),
          );
        }
        return set;
      });
    },
  };
}

export type PeerSetsRepository = ReturnType<typeof peerSetsRepository>;
