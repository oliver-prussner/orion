import Link from "next/link";
import { claimHomePath, type WaitingClaimCheck } from "@/core/db/repositories/evidence-checks";
import { Approval } from "@/lib/ui/approval";
import { Folded } from "@/lib/ui/folded";
import { acceptMatchingChecksAction } from "./evidence-actions";

const words = (n: number) => n.toLocaleString("en-AU");

/** Claims Claude read against their sources: one press for those that match, a link for each that does not (D-091). */
export function ClaimChecksWaiting({ checks, labels }: { checks: readonly WaitingClaimCheck[]; labels: ReadonlyMap<string, string> }) {
  const label = (securityId: string) => labels.get(securityId) ?? "Unknown security";
  const matching = checks.filter((c) => c.verdict === "supported");
  // A source that says otherwise is worse than one without the passage, so it comes first.
  const others = checks.filter((c) => c.verdict !== "supported").sort((a, b) => Number(b.verdict === "contradicted") - Number(a.verdict === "contradicted"));
  const n = matching.length;
  const versions = [...new Set(matching.map((c) => c.versionId))]
    .map((id) => {
      const own = matching.filter((c) => c.versionId === id);
      return { id, href: claimHomePath(own[0]!), label: `${label(own[0]!.securityId)}${own[0]!.kind === "bear_case" ? ", the case against" : ""}`, count: own.length };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  return (
    <div id="claim-checks" className="flex scroll-mt-4 flex-col gap-3">
      {n > 0 && (
        <Approval
          tag="Decide"
          title={n === 1 ? "One research claim matches its source" : `${words(n)} research claims match their sources`}
          label={n === 1 ? "Accept it" : `Accept all ${words(n)}`}
          doneLabel="Accepted"
          doneText={n === 1 ? "Claim marked as checked." : `${words(n)} claims marked as checked.`}
          action={acceptMatchingChecksAction}
          fields={{ checkIds: matching.map((c) => c.checkId).join(",") }}
        >
          <p className="text-muted">Claude opened each source and found the passage behind the claim. Open a company to read them.</p>
          <Folded
            label="Claims that match"
            shown={5}
            inCard
            items={versions.map((v) => (
              <li key={v.id}>
                <Link href={v.href} className="flex min-h-11 items-center justify-between gap-3">
                  <span className="font-semibold">{v.label}</span>
                  <span className="text-muted">
                    {v.count} {v.count === 1 ? "claim" : "claims"}
                  </span>
                </Link>
              </li>
            ))}
          />
        </Approval>
      )}
      {others.length > 0 && (
        <div className="card flex flex-col gap-2 p-4 text-[0.9375rem]">
          <p className="font-semibold">{others.length === 1 ? "One claim does not match its source" : `${words(others.length)} claims do not match their sources`}</p>
          <Folded
            label="Claims that do not match"
            shown={5}
              inCard
            items={others.map((c) => (
              <li key={c.checkId}>
                <Link href={`${claimHomePath(c)}#${c.ref}`} className="flex min-h-11 flex-col justify-center py-2">
                  <span className="font-semibold">
                    {label(c.securityId)}, {c.verdict === "contradicted" ? "the source says otherwise" : "not found in the source"}
                  </span>
                  <span className="text-muted">{c.text}</span>
                </Link>
              </li>
            ))}
          />
        </div>
      )}
    </div>
  );
}
