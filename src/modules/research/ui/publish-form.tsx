"use client";

import { useActionState } from "react";
import { publishAction, type PublishState } from "./actions";

const INITIAL: PublishState = { status: "idle", message: "" };

/** Publishing makes the version permanent (D-016). */
export function PublishForm({
  versionId,
  needsChangeSummary,
  defaultReviewDueOn,
  reviewReason,
}: {
  versionId: string;
  needsChangeSummary: boolean;
  /** Suggested review date (issue #106); ollie can change or clear it. */
  defaultReviewDueOn: string;
  reviewReason: string;
}) {
  const [state, action, pending] = useActionState(publishAction, INITIAL);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="versionId" value={versionId} />
      {needsChangeSummary && (
        <label className="flex flex-col gap-1 text-sm">
          What changed since the last published version, and why
          <textarea name="changeSummary" required rows={3} maxLength={4000} className="w-full rounded border border-border bg-transparent p-2" />
        </label>
      )}
      <label className="flex flex-col gap-1 text-sm">
        Review again by
        <input name="reviewDueOn" type="date" defaultValue={defaultReviewDueOn} aria-describedby="review-reason" className="w-48 rounded border border-border bg-transparent px-2 py-1.5" />
        <span id="review-reason" className="text-xs text-muted">
          Suggested: {reviewReason} Change it, or clear it for no review date.
        </span>
      </label>
      <div>
        <button type="submit" disabled={pending} className="rounded border border-border px-3 py-1.5 text-sm disabled:opacity-60">
          {pending ? "Publishing…" : "Publish this version"}
        </button>
      </div>
      <p className="text-xs text-muted">Once published, this version can no longer be changed or deleted. Corrections become a new version.</p>
      {state.status === "error" && (
        <p role="status" className="text-sm text-negative">
          {state.message}
        </p>
      )}
    </form>
  );
}
