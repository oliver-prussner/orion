"use client";

import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import type { ApprovalResult } from "./approval";
import { useSafeAction } from "./kept-form";

const START: ApprovalResult = { status: "idle", message: "" };
type Step = ApprovalResult & { readonly closed: boolean };
const Dismiss = createContext<{ send: (form: FormData) => void; sending: boolean; error: string; hidden: ReactNode } | null>(null);

/**
 * A card that can also be answered with "no, thanks": put a DismissButton anywhere
 * inside. Once Orion has saved it the card closes to one line with Undo. Like an
 * Approval, neither action may redirect or call revalidatePath.
 */
export function Dismissable({
  children,
  doneText,
  action,
  undo,
  fields,
}: {
  children: ReactNode;
  /** The one line left behind: "Harbour Gold dismissed". */
  doneText: string;
  action: (previous: ApprovalResult, form: FormData) => Promise<ApprovalResult>;
  undo: (previous: ApprovalResult, form: FormData) => Promise<ApprovalResult>;
  fields: Readonly<Record<string, string | readonly string[]>>;
}) {
  // One state for both ways, so the last press that was saved decides what shows.
  const [state, send, sending] = useSafeAction<Step>(
    async (previous, form) => {
      const next = await (previous.closed ? undo : action)(START, form);
      return { ...next, closed: next.status === "done" ? !previous.closed : previous.closed };
    },
    { ...START, closed: false },
  );
  const { closed } = state;
  const root = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const pressed = useRef(false);

  useEffect(() => {
    if (!closed) return;
    // A card taller than the screen can be dismissed from its foot; its one line must not close out of sight above.
    const top = root.current?.getBoundingClientRect().top ?? 0;
    if (top < 0) window.scrollBy({ top: top - 16, behavior: "instant" });
    if (pressed.current) line.current?.focus({ preventScroll: true });
    pressed.current = false;
  }, [closed]);

  const hidden = Object.entries(fields).flatMap(([name, value]) => [value].flat().map((v) => <input key={`${name} ${v}`} type="hidden" name={name} value={v} />));
  const press = (form: FormData) => {
    pressed.current = true;
    send(form);
  };
  const error = state.status === "error" ? state.message : "";
  return (
    <div ref={root}>
      <div className="folds" data-open={!closed || undefined}>
        <div>
          <Dismiss value={{ send: press, sending, error: closed ? "" : error, hidden }}>{children}</Dismiss>
        </div>
      </div>
      <div className="folds" data-open={closed || undefined}>
        <div>
          <div className="card flex min-h-13 flex-wrap items-center gap-x-2.5 px-4 text-[0.9375rem] text-muted">
            <p ref={line} tabIndex={-1} className="flex-1 outline-none">
              {doneText}
            </p>
            <form action={send}>
              {hidden}
              <button type="submit" disabled={sending} className="min-h-11 px-1 font-semibold text-foreground">
                Undo
              </button>
            </form>
            {closed && error && (
              <p role="alert" className="w-full pb-3 text-sm text-negative">
                {error}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function DismissButton({ label }: { /** Names the company for someone who can't see the card. */ label: string }) {
  const dismiss = useContext(Dismiss);
  if (!dismiss) return null;
  return (
    <>
      <form action={dismiss.send}>
        {dismiss.hidden}
        <button type="submit" disabled={dismiss.sending} aria-label={label} className="min-h-11 rounded-lg border border-border px-4 font-semibold">
          {dismiss.sending ? "Saving…" : "Dismiss"}
        </button>
      </form>
      {dismiss.error && (
        <p role="alert" className="w-full text-sm text-negative">
          {dismiss.error}
        </p>
      )}
    </>
  );
}
