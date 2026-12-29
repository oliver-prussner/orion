import { fullDate, savedDay } from "@/lib/ui/dates";
import { Fold, Topic } from "@/lib/ui/kit";
import Link from "next/link";
import type { Db } from "@/core/db/client";
import { linkDraftsRepository } from "@/core/db/repositories/link-drafts";
import { relationshipsRepository, RELATIONSHIP_WORDING, type LinkEnd, type RelationshipView } from "@/core/db/repositories/relationships";
import { EvidenceLabel } from "./evidence-label";
import { removeRelationshipAction } from "./relationship-actions";
import { ENTITY_KIND_LABELS } from "./relationship-choices";
import { AddRelationshipForm } from "./add-relationship-form";
import { EndRelationshipForm, LinkDraftDecision } from "./relationship-forms";

/** Where a link end goes: a security page or an entity page. */
export function LinkEndLink({ end }: { end: LinkEnd }) {
  const href = end.kind === "security" ? `/research/security/${end.id}` : `/research/entity/${end.id}`;
  return (
    <Link href={href} className="underline">
      {end.label}
    </Link>
  );
}

/** "supplies ASX:RLB" or "is supplied by ASX:RLA", read from `viewpointId`'s side. */
export function describeLink(r: RelationshipView, viewpointId: string) {
  const fromHere = r.from.id === viewpointId;
  const other = fromHere ? r.to : r.from;
  const words = fromHere ? RELATIONSHIP_WORDING[r.kind].forward : RELATIONSHIP_WORDING[r.kind].backward;
  return { words, other };
}

export function LinkDetails({ r }: { r: RelationshipView }) {
  return (
    <span className="text-xs text-muted">
      <EvidenceLabel category={r.category} />
      {r.source && (
        <>
          {" "}
          {r.source.url ? (
            <a href={r.source.url} className="underline" rel="noreferrer" target="_blank">
              {r.source.title}
            </a>
          ) : (
            r.source.title
          )}
        </>
      )}
      {r.validFrom && `, since ${fullDate(r.validFrom)}`}
      {r.validTo && `, ended ${fullDate(r.validTo)}`}
      {`, recorded ${fullDate(savedDay(r.recordedAt))}`}
      {r.note && `. ${r.note}`}
    </span>
  );
}

/**
 * Competitors, suppliers, customers, exposures and directors of one company
 * (issue #204), each sourced and dated, plus the companies related to it.
 */
export async function RelationshipsSection({ db, userId, securityId, label, today }: { db: Db; userId: string; securityId: string; label: string; today: string }) {
  const repo = relationshipsRepository(db, userId);
  const [links, related, proposed] = await Promise.all([repo.forSecurity(securityId), repo.relatedSecurities(securityId), linkDraftsRepository(db, userId).pending(securityId)]);
  const current = links.filter((r) => !r.validTo);
  const ended = links.filter((r) => r.validTo);

  return (
    <Topic
      id="relationships"
      title="Links to other companies and themes"
      waits={proposed.length > 0}
      answer={
        proposed.length > 0
          ? `${proposed.length} proposed ${proposed.length === 1 ? "link" : "links"} to check`
          : current.length > 0
            ? `${current.length} ${current.length === 1 ? "link" : "links"}: ${current.slice(0, 3).map((r) => describeLink(r, securityId).other.label).join(", ")}${current.length > 3 ? " and more" : ""}`
            : "No competitors, suppliers or customers linked yet"
      }
    >
      {links.length === 0 ? (
        <p className="text-sm text-muted">No links yet. Add competitors, suppliers, customers, themes it depends on and its directors, with where you read it.</p>
      ) : (
        <ul aria-label="Current links" className="flex flex-col gap-2 text-sm">
          {current.map((r) => {
            const { words, other } = describeLink(r, securityId);
            return (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 border-t border-border pt-2">
                <div className="flex flex-col">
                  <span>
                    {label} {words} <LinkEndLink end={other} /> <span className="text-xs text-muted">({ENTITY_KIND_LABELS[other.kind]})</span>
                  </span>
                  <LinkDetails r={r} />
                </div>
                <div className="flex items-center gap-3">
                  <EndRelationshipForm securityId={securityId} relationshipId={r.id} today={today} />
                  <form action={removeRelationshipAction}>
                    <input type="hidden" name="securityId" value={securityId} />
                    <input type="hidden" name="relationshipId" value={r.id} />
                    <button type="submit" className="tap text-xs text-muted underline hover:text-negative">
                      Delete (entered by mistake)
                    </button>
                  </form>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {ended.length > 0 && (
        <details className="text-sm">
          <summary className="flex min-h-11 items-center">Ended links ({ended.length})</summary>
          <ul className="mt-2 flex flex-col gap-2">
            {ended.map((r) => {
              const { words, other } = describeLink(r, securityId);
              return (
                <li key={r.id} className="flex flex-col border-t border-border pt-2">
                  <span>
                    {label} {words} <LinkEndLink end={other} />
                  </span>
                  <LinkDetails r={r} />
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {related.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">Related listed companies</p>
          <ul aria-label="Related listed companies" className="list-disc pl-5">
            {related.map((r) => (
              <li key={r.securityId}>
                <Link href={`/research/security/${r.securityId}`} className="underline">
                  {r.label}
                </Link>{" "}
                <span className="text-muted">({r.via})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {proposed.length > 0 && (
        <div className="flex flex-col gap-2 card p-3 text-sm">
          <p className="font-medium">Proposed links ({proposed.length})</p>
          <p className="text-xs text-muted">Proposed by Claude through the Orion connector. Nothing is recorded until you accept a proposal.</p>
          <ul aria-label="Proposed links" className="flex flex-col gap-2">
            {proposed.map((d) => (
              <li key={d.id} className="flex flex-wrap items-start justify-between gap-2 border-t border-border pt-2">
                <div className="flex flex-col">
                  <span>
                    {label} {d.words}{" "}
                    {d.otherSecurityId ? (
                      <Link href={`/research/security/${d.otherSecurityId}`} className="underline">
                        {d.otherLabel}
                      </Link>
                    ) : (
                      d.otherLabel
                    )}{" "}
                    <span className="text-xs text-muted">({ENTITY_KIND_LABELS[d.otherKind]})</span>
                  </span>
                  <span className="text-xs text-muted">
                    <EvidenceLabel category={d.category} />
                    {d.source && (
                      <>
                        {" "}
                        <a href={d.source.url} className="underline" rel="noreferrer" target="_blank">
                          {d.source.title}
                        </a>
                      </>
                    )}
                    {d.validFrom && `, since ${fullDate(d.validFrom)}`}
                    {d.note && `. ${d.note}`}
                  </span>
                </div>
                <LinkDraftDecision securityId={securityId} draftId={d.id} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <Fold summary="Add a link">
        <AddRelationshipForm securityId={securityId} label={label} />
      </Fold>
    </Topic>
  );
}
