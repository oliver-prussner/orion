"use client";

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

/**
 * Deletes on the second tap, so a slip on a phone loses nothing. Goes inside the
 * form that deletes. The first tap changes the word, in place; it changes back
 * after a few seconds.
 */
export function DeleteButton({ what }: { /** What goes, for screen readers: "buy on 12 Jan". */ what: string }) {
  const { pending } = useFormStatus();
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!asked) return;
    const timer = setTimeout(() => setAsked(false), 4000);
    return () => clearTimeout(timer);
  }, [asked]);
  return (
    <button
      type={asked ? "submit" : "button"}
      disabled={pending}
      aria-label={asked ? `Yes, delete ${what}` : `Delete ${what}`}
      onClick={(e) => {
        if (asked) return;
        // The same click must not go on to submit once the button has changed type.
        e.preventDefault();
        setAsked(true);
      }}
      className={`-mr-2 inline-flex min-h-11 items-center px-2 text-[0.84375rem] md:min-h-8 ${asked ? "font-semibold text-negative" : "text-muted hover:text-foreground"}`}
    >
      {pending ? "Deleting" : asked ? "Yes, delete" : "Delete"}
    </button>
  );
}
