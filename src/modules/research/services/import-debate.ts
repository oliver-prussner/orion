import { importManualRun } from "@/core/ai/gateway";
import type { AiRunsRepository } from "@/core/db/repositories/ai-runs";
import type { BearCaseDebatesRepository, DebateRow } from "@/core/db/repositories/bear-case-debates";
import type { BearCaseView } from "@/core/db/repositories/bear-cases";
import { debateMatchProblems, parseDebateFile, type DebateFile } from "@/core/research/debate-file";
import { DEBATE_TEMPLATE_VERSION, debatePrompt } from "@/core/research/debate-template";
import { ResearchImportError } from "@/core/research/import";
import { sha256Hex } from "@/lib/sha256";

/**
 * Debate import (issue #235): checked against the debate schema and against the
 * published bear case it answers, recorded as a manual AI run and stored as a
 * draft. ollie reviews and publishes it.
 */
export interface DebateImportDeps {
  debates: BearCaseDebatesRepository;
  aiRuns: AiRunsRepository;
}

export function checkDebateFile(raw: string, bearCase: BearCaseView, security: { ticker: string; exchangeCode: string }): { file: DebateFile; warnings: string[] } {
  const result = parseDebateFile(raw);
  if (!result.ok) throw new ResearchImportError("The debate file has problems. Ask Claude to fix them and save the file again.", result.errors);
  const { file } = result;
  if (file.security.code !== security.ticker || file.security.exchange !== security.exchangeCode) {
    throw new ResearchImportError(`This debate is about ${file.security.exchange}: ${file.security.code}, not ${security.exchangeCode}: ${security.ticker}.`);
  }
  const problems = debateMatchProblems(file, { versionNumber: bearCase.bearCase.versionNumber, argumentCount: bearCase.arguments.length });
  if (problems.length) throw new ResearchImportError("The debate does not match this case against.", problems);
  return { file, warnings: result.warnings };
}

export async function importDebateFile(
  deps: DebateImportDeps,
  raw: string,
  bearCase: BearCaseView,
  security: { id: string; ticker: string; exchangeCode: string },
): Promise<{ debate: DebateRow; warnings: string[] }> {
  if (bearCase.bearCase.status !== "published") throw new ResearchImportError("Accept the case against before importing a debate on it.");
  if (bearCase.bearCase.securityId !== security.id) throw new ResearchImportError("That case against is about another company.");
  const { file, warnings } = checkDebateFile(raw, bearCase, security);
  const fileSha256 = await sha256Hex(raw);
  const existing = await deps.debates.findByFileHash(fileSha256);
  if (existing) throw new ResearchImportError(`This file was imported before (debate ${existing.versionNumber}).`);
  const run = await importManualRun({
    prompt: debatePrompt,
    rawOutput: raw,
    sessionDescription: `${file.producedBy.tool}, ${file.producedBy.model}`,
    inputRefs: { securities: [security.id], bearCases: [bearCase.bearCase.id] },
    runs: deps.aiRuns,
  });
  const debate = await deps.debates.importDebate({
    bearCaseId: bearCase.bearCase.id,
    securityId: security.id,
    fileSha256,
    aiRunId: run.runId,
    formatVersion: file.formatVersion,
    templateVersion: DEBATE_TEMPLATE_VERSION,
    asOf: file.asOf,
    judgeSummary: file.judgeSummary,
    producedBy: `${file.producedBy.tool}, ${file.producedBy.model}`,
    sources: file.sources,
    rounds: file.rounds,
  });
  return { debate, warnings };
}
