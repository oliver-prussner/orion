"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Problem } from "@/lib/ui/states";

/** Shown in place of a screen that failed to open. The menu stays, so there is always a way on. */
export default function ErrorScreen({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="page">
      <h1 className="sr-only">Something went wrong</h1>
      <Problem
        title="This screen didn't open"
        action={
          <>
            <button type="button" onClick={reset} className="btn-primary">
              Try again
            </button>
            <Link href="/" className="inline-flex min-h-11 items-center px-2 font-semibold text-accent">
              Go to Today
            </Link>
          </>
        }
      >
        <p>Something went wrong on Orion&rsquo;s side. Nothing you saved is lost.</p>
        {error.digest && <p className="mt-2 text-sm">If it keeps happening, tell Claude this code: {error.digest}</p>}
      </Problem>
    </div>
  );
}
