import { LISTING_EXCHANGES } from "@/core/marketdata/exchanges";
import { importManualRun } from "@/core/ai/gateway";
import type { AiRunsRepository } from "@/core/db/repositories/ai-runs";
import type { ResearchRepository, ResearchVersionRow } from "@/core/db/repositories/research";
import type { SecurityMasterRepository } from "@/core/db/repositories/securities";
import { parseResearchFile, researchParts, type ResearchFile, type ResearchFileWarning } from "@/core/research/report-file";
import { RESEARCH_TEMPLATE_VERSION, researchReportPrompt } from "@/core/research/template";
import { sha256Hex } from "@/lib/sha256";

/**
 * Research import (issue #41, D-018): a research file written in a Claude
 * subscription session is checked against the research file schema, recorded as
 * a manual AI run, and stored as a draft version with its sources and claims.
 * Nothing is published here: ollie reviews and publishes drafts (D-016).
 */

export class ResearchImportError extends Error {
  constructor(
    message: string,
    readonly problems: readonly string[] = [],
  ) {
    super(message);
    this.name = "ResearchImportError";
  }
}

export interface ResearchImportDeps {
  research: ResearchRepository;
  securities: SecurityMasterRepository;
  aiRuns: AiRunsRepository;
}

export interface ResearchImportResult {
  version: ResearchVersionRow;
  file: ResearchFile;
  warnings: ResearchFileWarning[];
}

/** Checks a file without storing anything. */
export function checkResearchFile(raw: string): { file: ResearchFile; warnings: ResearchFileWarning[] } {
  const result = parseResearchFile(raw);
  if (!result.ok) throw new ResearchImportError("The research file has problems. Ask Claude to fix them and save the file again.", result.errors);
  return { file: result.file, warnings: result.warnings };
}

export async function importResearchFile(deps: ResearchImportDeps, userId: string, raw: string, fileName: string): Promise<ResearchImportResult> {
  const { file, warnings } = checkResearchFile(raw);
  const fileSha256 = await sha256Hex(raw);
  const existing = await deps.research.findVersionByFileHash(fileSha256);
  if (existing) throw new ResearchImportError(`This file was imported before (version ${existing.versionNumber}).`);

  const { exchange, code, name } = file.security;
  const security = await deps.securities.ensure(
    // Research files do not say stock or ETF; new listings start as stock and can be corrected later.
    { exchangeCode: exchange, ticker: code, name, type: "stock", currency: file.security.currency ?? LISTING_EXCHANGES[exchange] },
    userId,
    `research import ${fileName}`,
  );

  const run = await importManualRun({
    prompt: researchReportPrompt,
    rawOutput: raw,
    sessionDescription: `${file.producedBy.tool}, ${file.producedBy.model}`,
    inputRefs: { securities: [security.id] },
    runs: deps.aiRuns,
  });

  const version = await deps.research.importVersion({
    securityId: security.id,
    fileSha256,
    aiRunId: run.runId,
    formatVersion: file.formatVersion,
    templateVersion: RESEARCH_TEMPLATE_VERSION,
    playbook: file.playbook ?? null,
    asOf: file.asOf,
    summary: file.summary,
    assessment: { ratings: file.sections.assessment.ratings, conclusion: file.sections.assessment.conclusion },
    analyst: file.analyst ?? null,
    producedBy: `${file.producedBy.tool}, ${file.producedBy.model}`,
    sources: file.sources,
    parts: researchParts(file),
  });
  return { version, file, warnings };
}
