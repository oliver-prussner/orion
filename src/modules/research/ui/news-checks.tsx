"use client";

import { useSafeAction } from "@/lib/ui/kept-form";
import { decideNewsCheckAction, type NewsCheckState } from "./news-check-actions";

const INITIAL: NewsCheckState = { status: "idle", message: "" };

/** Claude's note that the news changes nothing, under a company on the re-research list. */
export function NewsCheckNote({ id, code, note, sourceUrl, coversThrough }: { id: string; code: string; note: string; sourceUrl: string; coversThrough: string }) {
  const [state, action, pending] = useSafeAction(decideNewsCheckAction, INITIAL);
  return (
    <div className="pb-3.5 text-[0.9375rem]">
      <p>
        <span className="font-medium">Claude read the news up to {coversThrough} and thinks nothing changes.</span> {note}{" "}
        <a className="underline" href={sourceUrl} rel="noreferrer" target="_blank">
          Source
        </a>
      </p>
      <form action={action} aria-label={`Decide on the news check for ${code}`} className="mt-2 flex flex-wrap items-center gap-3">
        <input type="hidden" name="checkId" value={id} />
        <button type="submit" name="decision" value="agreed" disabled={pending} className="btn-primary disabled:opacity-60">
          Agree, nothing changes
        </button>
        <button type="submit" name="decision" value="dismissed" disabled={pending} className="tap px-1 py-1.5 text-muted underline disabled:opacity-60">
          Dismiss this note
        </button>
        {state.status === "error" && (
          <span role="status" className="text-negative">
            {state.message}
          </span>
        )}
      </form>
    </div>
  );
}
