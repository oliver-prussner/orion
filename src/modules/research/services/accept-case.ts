import type { PortfolioDatabase } from "@/core/portfolio";
import { BearCasePublishError, bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { predictionsRepository } from "@/core/db/repositories/predictions";
import { pricesRepository } from "@/core/db/repositories/prices";
import { ResearchPublishError, researchRepository } from "@/core/db/repositories/research";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository, ValuationVersionError } from "@/core/db/repositories/valuations";
import { dateInTimeZone, ValuationError } from "@/core/finance";
import type { CaseDrafts } from "@/core/research/new-companies-load";
import { changesSinceAccepted } from "@/core/research/proposed-change";
import { newestDraft } from "@/core/research/waiting";
import { defaultReviewDate, reportingRhythm } from "@/core/research/review";
import { importStatementsDraft } from "./import-statements-draft";
import { saveScoreDraft } from "./save-score-draft";

/**
 * Accepts every draft of one new company's case as the user's own (D-071), in
 * the order the later ones need the earlier ones: accounts copied from its
 * reports, research, valuation, bear case, quality score, opportunity score. Only the drafts the page showed are
 * accepted, and only for this company. Stops at the first one that cannot be
 * saved, because the opportunity verdict would otherwise be worked out without
 * it; what was saved stays saved, so pressing again carries on from there.
 */
export async function acceptCase(db: PortfolioDatabase, userId: string, securityId: string, ids: CaseDrafts, now: Date): Promise<{ saved: number; problem: string | null }> {
  const today = dateInTimeZone(now, "Australia/Sydney");
  let saved = 0;
  const stop = (what: string, why: string) => ({ saved, problem: `The ${what} was not saved: ${why}` });

  if (ids.statements.length > 0) {
    const security = (await securityMasterRepository(db).findByIdsWithExchange([securityId])).get(securityId);
    const waiting = new Set((await statementDraftsRepository(db, userId).pending()).filter((d) => d.exchange === security?.exchangeCode && d.code === security.ticker).map((d) => d.id));
    // Oldest first, so a later report's figures replace an earlier one's.
    for (const id of ids.statements.filter((x) => waiting.has(x))) {
      if (!(await importStatementsDraft(db, userId, id))) return stop("copy of its accounts", "it no longer passes Orion's checks. Open Accounts from its report to see why.");
      saved += 1;
    }
  }

  if (ids.research) {
    const repo = researchRepository(db, userId);
    const versions = (await repo.listReports()).find((r) => r.security.id === securityId)?.versions ?? [];
    // Only the newest draft: an older one, or one a published version has overtaken, is no longer what the page shows.
    const draft = newestDraft(versions)?.draft;
    if (draft?.id === ids.research) {
      const statements = await financialStatementsRepository(db).listForSecurity(securityId);
      try {
        await repo.publish(ids.research, { changeSummary: changesSinceAccepted(versions, draft.versionNumber) ?? undefined, reviewDueOn: defaultReviewDate(today, reportingRhythm(statements)).date, now });
        saved += 1;
      } catch (error) {
        if (error instanceof ResearchPublishError) return stop("research", error.message);
        throw error;
      }
    }
  }

  if (ids.valuation) {
    const drafts = valuationDraftsRepository(db, userId);
    const draft = (await drafts.pending(securityId)).find((d) => d.id === ids.valuation);
    if (draft) {
      // As the valuation form does: compare with the newest stored price, when it is in the valuation's currency.
      const close = (await pricesRepository(db).latestCloses([securityId], today)).get(securityId);
      const priced = close && close.currency === draft.inputs.currency ? { price: close.close.toString(), priceDate: close.date } : {};
      const proposed = dateInTimeZone(draft.createdAt, "Australia/Sydney");
      try {
        const version = await valuationsRepository(db, userId).saveVersion({
          securityId,
          asOf: today,
          inputs: { ...draft.inputs, ...priced },
          dataSnapshot: {
            startedFrom: `draft ${draft.id}`,
            proposedBy: draft.source,
            enteredBy: "accepted as proposed",
            method: "dcf",
            ...(close ? { price: { close: close.close.toString(), date: close.date, currency: close.currency, provider: close.provider } } : {}),
          },
          notes: draft.notes,
          changeSummary: `From ${draft.source}'s draft of ${proposed}, accepted as proposed`,
        });
        await drafts.markUsed(draft.id, version.id, now);
        await predictionsRepository(db, userId).syncFromValuations();
        saved += 1;
      } catch (error) {
        if (error instanceof ValuationError || error instanceof ValuationVersionError) return stop("valuation", error.message);
        throw error;
      }
    }
  }

  if (ids.bearCase) {
    const repo = bearCasesRepository(db, userId);
    if ((await repo.list(securityId)).some((b) => b.id === ids.bearCase && b.status === "draft")) {
      try {
        await repo.publish(ids.bearCase, now);
        saved += 1;
      } catch (error) {
        if (error instanceof BearCasePublishError) return stop("case against", error.message);
        throw error;
      }
    }
  }

  for (const [id, what] of [
    [ids.qualityScore, "quality score"],
    [ids.opportunityScore, "opportunity score"],
  ] as const) {
    if (!id) continue;
    const draft = (await scoreDraftsRepository(db, userId).pending(securityId)).find((d) => d.id === id);
    if (!draft) continue;
    const problem = await saveScoreDraft(db, userId, draft, today);
    if (problem) return stop(what, problem);
    saved += 1;
  }
  return { saved, problem: null };
}
