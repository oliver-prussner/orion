import { importManualRun } from "@/core/ai/gateway";
import type { AiRunsRepository } from "@/core/db/repositories/ai-runs";
import type { BearCaseRow, BearCasesRepository } from "@/core/db/repositories/bear-cases";
import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import { parseBearCaseFile, type BearCaseFile } from "@/core/research/bear-case-file";
import { BEAR_CASE_TEMPLATE_VERSION, bearCasePrompt } from "@/core/research/bear-case-template";
import { sha256Hex } from "@/lib/sha256";
import { ResearchImportError } from "@/core/research/import";

/**
 * Bear case import (issue #195): checked against the bear case schema, recorded
 * as a manual AI run and stored as a draft for one security. ollie reviews and
 * publishes it; only a published bear case counts for a buy decision.
 */
export interface BearCaseImportDeps {
  bearCases: BearCasesRepository;
  securities: SecurityMasterRepository;
  aiRuns: AiRunsRepository;
}

export function checkBearCaseFile(raw: string): { file: BearCaseFile; warnings: string[] } {
  const result = parseBearCaseFile(raw);
  if (!result.ok) throw new ResearchImportError("The bear case file has problems. Ask Claude to fix them and save the file again.", result.errors);
  return { file: result.file, warnings: result.warnings };
}

export async function importBearCaseFile(
  deps: BearCaseImportDeps,
  userId: string,
  raw: string,
  security: { id: string; ticker: string; exchangeCode: string },
): Promise<{ bearCase: BearCaseRow; warnings: string[] }> {
  const { file, warnings } = checkBearCaseFile(raw);
  if (file.security.code !== security.ticker || file.security.exchange !== security.exchangeCode) {
    throw new ResearchImportError(`This bear case is about ${file.security.exchange}: ${file.security.code}, not ${security.exchangeCode}: ${security.ticker}.`);
  }
  const fileSha256 = await sha256Hex(raw);
  const existing = await deps.bearCases.findByFileHash(fileSha256);
  if (existing) throw new ResearchImportError(`This file was imported before (bear case ${existing.versionNumber}).`);
  const run = await importManualRun({
    prompt: bearCasePrompt,
    rawOutput: raw,
    sessionDescription: `${file.producedBy.tool}, ${file.producedBy.model}`,
    inputRefs: { securities: [security.id] },
    runs: deps.aiRuns,
  });
  const bearCase = await deps.bearCases.importBearCase({
    securityId: security.id,
    fileSha256,
    aiRunId: run.runId,
    formatVersion: file.formatVersion,
    templateVersion: BEAR_CASE_TEMPLATE_VERSION,
    asOf: file.asOf,
    summary: file.summary,
    producedBy: `${file.producedBy.tool}, ${file.producedBy.model}`,
    verdict: file.verdict,
    whyTheMarketMightBeRight: file.whyTheMarketMightBeRight,
    sources: file.sources,
    arguments: file.arguments,
  });
  return { bearCase, warnings };
}
