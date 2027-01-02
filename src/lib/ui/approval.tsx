"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSafeAction } from "./kept-form";
import { Tag } from "./kit";

/** What an action tells the card. `idle` is only the starting state. */
export interface ApprovalResult {
  readonly status: "idle" | "done" | "error";
  readonly message: string;
}

const START: ApprovalResult = { status: "idle", message: "" };
/** How long "Done" stays readable before the card closes to one line. */
const HOLD_MS = 750;

/**
 * Something Claude prepared that waits for ollie's yes (D-072). One tap presses the
 * button; when Orion has really saved it, the button fills green and says so,
 * holds long enough to read, then the card closes to one line. If saving fails the
 * card stays as it was and says why. It never says done before Orion has it.
 *
 * `action` must not redirect or call revalidatePath: both draw the screen again
 * without this card before "Done" can be read. Orion's screens are read fresh
 * each time they open, so nothing goes out of date.
 */
export function Approval({
  tag,
  title,
  children,
  label,
  doneLabel,
  doneText,
  action,
  undo,
  fields = {},
  answer,
  other,
  after,
}: {
  /** Left out where every card on the screen waits the same way. */
  tag?: string;
  title: ReactNode;
  children?: ReactNode;
  /** The button, as a verb: "Approve". */
  label: string;
  /** The same button afterwards: "Approved". */
  doneLabel: string;
  /** The one line left behind: "Harbour Gold valuation approved". */
  doneText: string;
  action: (previous: ApprovalResult, form: FormData) => Promise<ApprovalResult>;
  /** Only when it can really be taken back. */
  undo?: (previous: ApprovalResult, form: FormData) => Promise<ApprovalResult>;
  /** Hidden fields sent with the form; a list sends the same name once for each. */
  fields?: Readonly<Record<string, string | readonly string[]>>;
  /** When there are two answers: what the button sends, and the quieter button that sends the other. Both finish the card. */
  answer?: { readonly name: string; readonly value: string; readonly second: { readonly label: string; readonly value: string } };
  /** A second, quieter choice beside the button, such as a link or a Discard form. */
  other?: ReactNode;
  /** Below the buttons: detail that is not needed to decide, folded. */
  after?: ReactNode;
}) {
  const [result, send, sending] = useSafeAction(action, START);
  const [closed, setClosed] = useState(false);
  const line = useRef<HTMLParagraphElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [undone, takeBack, undoing] = useSafeAction(async (previous: ApprovalResult, form: FormData) => {
    const next = undo ? await undo(previous, form) : previous;
    if (next.status === "done") setClosed(false);
    return next;
  }, START);
  // Taking it back opens the card again; the next yes starts from there.
  const [takenBack, setTakenBack] = useState(START);
  if (undone.status === "done" && undone !== takenBack) setTakenBack(undone);
  const [approvedAfter, setApprovedAfter] = useState<{ result: ApprovalResult; undone: ApprovalResult } | null>(null);
  if (result.status === "done" && approvedAfter?.result !== result) setApprovedAfter({ result, undone });
  const done = result.status === "done" && approvedAfter?.undone === undone;

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => {
      const focused = card.current?.contains(document.activeElement);
      // A card taller than the screen is pressed at its foot; its one line must not close out of sight above.
      const top = root.current?.getBoundingClientRect().top ?? 0;
      if (top < 0) window.scrollBy({ top: top - 16, behavior: "instant" });
      setClosed(true);
      if (focused) line.current?.focus({ preventScroll: true });
    }, HOLD_MS);
    return () => clearTimeout(timer);
  }, [done]);

  const hidden = Object.entries(fields).flatMap(([name, value]) => [value].flat().map((v) => <input key={`${name} ${v}`} type="hidden" name={name} value={v} />));
  return (
    <div ref={root} className="approval card" data-done={done || undefined}>
      <div className="folds" data-open={!closed || undefined}>
        <div ref={card}>
          <div className="flex flex-col items-start gap-2.5 p-4 text-[0.9375rem] *:max-w-full">
            {tag && <Tag tone={done ? "plain" : "attention"}>{tag}</Tag>}
            <h3 className="text-[1.0625rem] leading-snug font-semibold">{title}</h3>
            {children}
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <form action={send} className="flex flex-wrap items-center gap-3">
                {hidden}
                <button type="submit" name={answer?.name} value={answer?.value} className="btn-primary approve" disabled={sending || done}>
                  <span>
                    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                    {done ? doneLabel : sending ? "Saving…" : label}
                  </span>
                </button>
                {answer && !done && (
                  <button type="submit" name={answer.name} value={answer.second.value} disabled={sending} className="min-h-11 rounded border border-border px-3.5 font-semibold">
                    {answer.second.label}
                  </button>
                )}
              </form>
              {!done && other}
            </div>
            <p role="status" className={result.status === "error" || undone.status === "error" ? "text-sm text-negative" : "sr-only"}>
              {done ? doneText : result.status === "error" ? result.message : undone.status === "error" ? undone.message : ""}
            </p>
            {after}
          </div>
        </div>
      </div>
      <div className="folds" data-open={closed || undefined}>
        <div>
          <div className="flex min-h-13 items-center gap-2.5 px-4 text-[0.9375rem]">
            <svg aria-hidden viewBox="0 0 24 24" className="size-[18px] shrink-0 text-positive" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
            <p ref={line} tabIndex={-1} className="flex-1 outline-none">
              {doneText}
            </p>
            {undo && (
              <form action={takeBack}>
                {hidden}
                <button type="submit" disabled={undoing} className="min-h-11 font-semibold">
                  Undo
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
