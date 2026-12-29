"use client";

import { useKeptForm } from "@/lib/ui/kept-form";
import { publishAction, type PublishState } from "./actions";

const INITIAL: PublishState = { status: "idle", message: "" };

/** Publishing makes the version permanent (D-016). */
export function PublishForm({
  versionId,
  needsChangeSummary,
  proposedChange,
  defaultReviewDueOn,
  reviewReason,
}: {
  versionId: string;
  needsChangeSummary: boolean;
  /** What the report itself says it changed, as a start; ollie can edit it. */
  proposedChange: string | null;
  /** Suggested review date (issue #106); ollie can change or clear it. */
  defaultReviewDueOn: string;
  reviewReason: string;
}) {
  const { state, pending, form } = useKeptForm(publishAction, INITIAL);
  return (
    <form {...form} className="flex flex-col gap-3">
      <input type="hidden" name="versionId" value={versionId} />
      {needsChangeSummary && (
        <label className="flex flex-col gap-1 text-[0.9375rem]">
          What changed since the last version you accepted, and why
          <textarea
            name="changeSummary"
            required
            rows={proposedChange ? 7 : 3}
            maxLength={4000}
            defaultValue={proposedChange ?? ""}
            aria-describedby={proposedChange ? "change-source" : undefined}
            className="w-full rounded border border-border bg-transparent p-2"
          />
          {proposedChange && (
            <span id="change-source" className="text-[0.84375rem] text-muted">
              Filled in from the report. Change it if you see it differently.
            </span>
          )}
        </label>
      )}
      <label className="flex flex-col gap-1 text-[0.9375rem]">
        Review again by
        <input name="reviewDueOn" type="date" defaultValue={defaultReviewDueOn} aria-describedby="review-reason" className="w-48 rounded border border-border bg-transparent px-2 py-1.5" />
        <span id="review-reason" className="text-[0.84375rem] text-muted">
          Suggested: {reviewReason} Change it, or clear it for no review date.
        </span>
      </label>
      <div>
        <button type="submit" disabled={pending} className="btn-primary">
          {pending ? "Accepting…" : "Accept this report"}
        </button>
      </div>
      <p className="text-[0.84375rem] text-muted">Once accepted, this version can no longer be changed or deleted. Corrections become a new version.</p>
      {state.status === "error" && (
        <p role="status" className="text-sm text-negative">
          {state.message}
        </p>
      )}
    </form>
  );
}
