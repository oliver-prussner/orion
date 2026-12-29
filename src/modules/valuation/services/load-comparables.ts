import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { peerSetsRepository } from "@/core/db/repositories/peer-sets";
import { pricesRepository } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import type { getDb } from "@/core/db/server";
import { companyStatements } from "@/core/statements/figures";
import type { ComparablesInputs } from "@/core/valuation/comparables-inputs";
import { buildComparablesInputs } from "./comparables-from-statements";

type Database = ReturnType<typeof getDb>;

/**
 * Gathers the company's peer set, everyone's stored annual statements and last
 * closes, and builds the comparables snapshot. Used by the screen (preview) and
 * the save action, so what is saved is what was shown.
 */
export async function loadComparablesInputs(
  db: Database,
  userId: string,
  securityId: string,
): Promise<{ inputs: ComparablesInputs } | { error: string } | { noPeers: true }> {
  const peerSet = await peerSetsRepository(db, userId).getForSecurity(securityId);
  if (!peerSet || peerSet.peers.length === 0) return { noPeers: true };
  const target = (await securityMasterRepository(db).findByIdsWithExchange([securityId])).get(securityId);
  if (!target) return { error: "That security was not found." };
  const ids = [securityId, ...peerSet.peers.map((p) => p.security.id)];
  const closes = await pricesRepository(db).latestCloses(ids);
  const statementsRepo = financialStatementsRepository(db);
  const load = async (id: string, label: string) => {
    const c = closes.get(id);
    return {
      securityId: id,
      label,
      statements: companyStatements(await statementsRepo.listForSecurity(id, { periodLength: "annual" })),
      close: c ? { close: c.close, date: c.date, currency: c.currency } : null,
    };
  };
  const targetData = await load(securityId, `${target.exchangeCode}:${target.ticker}`);
  const peers = [];
  for (const p of peerSet.peers) peers.push({ ...(await load(p.security.id, `${p.exchangeCode}:${p.security.ticker}`)), reason: p.member.reason });
  return buildComparablesInputs(targetData, peers);
}
