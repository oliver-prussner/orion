import type { PortfolioDatabase } from "@/core/portfolio";
import { BearCasePublishError, bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { predictionsRepository } from "@/core/db/repositories/predictions";
import { pricesRepository } from "@/core/db/repositories/prices";
import { ResearchPublishError, researchRepository } from "@/core/db/repositories/research";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository, ValuationVersionError } from "@/core/db/repositories/valuations";
import { dateInTimeZone, ValuationError } from "@/core/finance";
import type { CaseDrafts } from "@/core/research/new-companies-load";
import { defaultReviewDate, reportingRhythm } from "@/core/research/review";
import { saveScoreDraft } from "./save-score-draft";

/**
 * Accepts every draft of one new company's case as the user's own (D-071), in
 * the order the later ones need the earlier ones: research, valuation, bear
 * case, quality score, opportunity score. Only the drafts the page showed are
 * accepted, and only for this company. Stops at the first one that cannot be
 * saved, because the opportunity verdict would otherwise be worked out without
 * it; what was saved stays saved, so pressing again carries on from there.
 */
export async function acceptCase(db: PortfolioDatabase, userId: string, securityId: string, ids: CaseDrafts, now: Date): Promise<{ saved: number; problem: string | null }> {
  const today = dateInTimeZone(now, "Australia/Sydney");
  let saved = 0;
  const stop = (what: string, why: string) => ({ saved, problem: `The ${what} was not saved: ${why}` });

  if (ids.research) {
    const repo = researchRepository(db, userId);
    const status = (await repo.statusBySecurity([securityId], today)).get(securityId);
    if (status?.status === "draft" && status.versionId === ids.research) {
      const statements = await financialStatementsRepository(db).listForSecurity(securityId);
      try {
        await repo.publish(ids.research, { reviewDueOn: defaultReviewDate(today, reportingRhythm(statements)).date, now });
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
        if (error instanceof BearCasePublishError) return stop("bear case", error.message);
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
