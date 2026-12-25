"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { linkDraftsRepository } from "@/core/db/repositories/link-drafts";
import { relationshipsRepository, RelationshipError, type NewRelationship, type Side } from "@/core/db/repositories/relationships";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { getDb } from "@/core/db/server";
import { RELATION_CHOICES, OTHER_KINDS } from "./relationship-choices";
import { requireUserDb } from "@/core/auth/require-user-db";

export type RelationshipState = { status: "idle" | "ok" | "error"; message: string };

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);

const Input = z.object({
  securityId: z.uuid(),
  relation: z.enum(RELATION_CHOICES.map((c) => c.value) as [string, ...string[]]),
  otherKind: z.enum(OTHER_KINDS.map((k) => k.value) as [string, ...string[]]),
  other: z.string().trim().min(1, "Name the other side: a code like ASX:WA1, or a name.").max(200),
  category: z.enum(["verified_fact", "company_reported", "company_guidance", "analyst_consensus", "external_opinion", "analytical_inference", "speculation"]),
  sourceUrl: optionalText(2000).pipe(z.url({ protocol: /^https?$/, message: "Give the source's web address (http or https)." }).nullable()),
  sourceTitle: optionalText(300),
  sourcePublisher: optionalText(200),
  sourceType: z.enum(["annual_report", "company_announcement", "investor_presentation", "regulatory_filing", "news", "website", "other"]),
  validFrom: optionalText(10).pipe(z.iso.date({ message: "Use a date like 2026-12-19." }).nullable()),
  note: optionalText(1000),
});

/** Adds a link between this security and another company, theme, person or other entity. */
export async function addRelationshipAction(_prev: RelationshipState, form: FormData): Promise<RelationshipState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = Input.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  const input = parsed.data;
  const repo = relationshipsRepository(db, user.id);
  const choice = RELATION_CHOICES.find((c) => c.value === input.relation)!;

  let other: Side;
  if (input.otherKind === "security") {
    const [first, second] = input.other.toUpperCase().split(":");
    const exchange = second === undefined ? "ASX" : first!.trim();
    const ticker = (second ?? first ?? "").trim();
    const found = (await securityMasterRepository(db).findActive(exchange, [ticker])).get(ticker);
    if (!found) return { status: "error", message: `${exchange}:${ticker} is not in Orion yet. Add it from Research search first, or choose "Unlisted company".` };
    other = { securityId: found.id };
  } else {
    try {
      const entity = await repo.ensureEntity({ kind: input.otherKind as Exclude<(typeof OTHER_KINDS)[number]["value"], "security">, name: input.other });
      other = { entityId: entity.id };
    } catch (error) {
      if (error instanceof RelationshipError) return { status: "error", message: error.message };
      throw error;
    }
  }

  const here: Side = { securityId: input.securityId };
  const source =
    input.sourceUrl === null
      ? null
      : {
          type: input.sourceType,
          url: input.sourceUrl,
          title: input.sourceTitle ?? input.sourceUrl,
          publisher: input.sourcePublisher ?? new URL(input.sourceUrl).hostname,
        };
  const relationship: NewRelationship = {
    kind: choice.kind,
    from: choice.thisIs === "from" ? here : other,
    to: choice.thisIs === "from" ? other : here,
    category: input.category,
    source,
    note: input.note,
    validFrom: input.validFrom,
  };
  try {
    await repo.add(relationship);
  } catch (error) {
    if (error instanceof RelationshipError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath(`/research/security/${input.securityId}`);
  return { status: "ok", message: "Link added." };
}

const EndInput = z.object({ securityId: z.uuid(), relationshipId: z.uuid(), validTo: z.iso.date({ message: "Choose the date it stopped." }) });

/** Marks a link as no longer holding. */
export async function endRelationshipAction(_prev: RelationshipState, form: FormData): Promise<RelationshipState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = EndInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0]?.message ?? "Check the form." };
  try {
    await relationshipsRepository(db, user.id).end(parsed.data.relationshipId, parsed.data.validTo);
  } catch (error) {
    if (error instanceof RelationshipError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath(`/research/security/${parsed.data.securityId}`);
  return { status: "ok", message: "Link ended." };
}

/** Deletes a link entered by mistake. */
export async function removeRelationshipAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const parsed = z.object({ securityId: z.uuid(), relationshipId: z.uuid() }).safeParse(Object.fromEntries(form));
  if (!user || !parsed.success) return;
  await relationshipsRepository(getDb(), user.id).remove(parsed.data.relationshipId);
  revalidatePath(`/research/security/${parsed.data.securityId}`);
}

const DraftInput = z.object({ securityId: z.uuid(), draftId: z.uuid(), decision: z.enum(["accept", "discard"]) });

/** Accepts a proposed link (recording it as ollie's own) or discards it. */
export async function decideLinkDraftAction(_prev: RelationshipState, form: FormData): Promise<RelationshipState> {
  const ctx = await requireUserDb();
  if (!ctx.ok) return { status: "error", message: ctx.message };
  const { db, user } = ctx;
  const parsed = DraftInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { status: "error", message: "Reload the page and try again." };
  const repo = linkDraftsRepository(db, user.id);
  let message: string;
  if (parsed.data.decision === "accept") {
    try {
      const linkId = await repo.accept(parsed.data.draftId);
      if (!linkId) return { status: "error", message: "That proposal was already decided." };
    } catch (error) {
      if (error instanceof RelationshipError) return { status: "error", message: error.message };
      throw error;
    }
    message = "Link added.";
  } else {
    if (!(await repo.discard(parsed.data.draftId))) return { status: "error", message: "That proposal was already decided." };
    message = "Proposal discarded.";
  }
  revalidatePath(`/research/security/${parsed.data.securityId}`);
  return { status: "ok", message };
}
