import Link from "next/link";
import type { WaitFor } from "@/core/research/pick-price";
import { companyHref } from "@/lib/company-links";

/** With no picks: the share prices to wait for, on Today and in the weekly briefing. */
export function WaitForLine({ looked, waiting }: { looked: number; waiting: readonly WaitFor[] }) {
  if (looked === 0) return null;
  if (waiting.length === 0) return <span className="mt-2 block text-muted">Even at half today&apos;s price {looked === 1 ? "the best one would not be a pick" : `the best ${looked} would not be picks`}, so the next pick is more likely to be a new company.</span>;
  return (
    <span className="mt-2 block text-foreground">
      What to wait for, if nothing else changes:{" "}
      {waiting.map((w, i) => (
        <span key={w.securityId}>
          {i > 0 && "; "}
          <Link className="tap font-semibold text-accent" href={companyHref(w.securityId, "scores")}>
            {w.code}
          </Link>{" "}
          at about {w.price} ({w.percentLower}% lower)
        </span>
      ))}
      .
    </span>
  );
}
