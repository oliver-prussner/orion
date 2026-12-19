"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { catalystsRepository } from "@/core/db/repositories/catalysts";
import { researchRepository } from "@/core/db/repositories/research";
import { getDb } from "@/core/db/server";
import { plainDate } from "@/core/finance";
import { AnalystFieldsSchema } from "@/core/research/analyst-fields";

const Input = z.object({ versionId: z.uuid(), index: z.coerce.number().int().min(0).max(19) });

/** Copies one catalyst from a research version into the catalyst calendar (issue #248), so its reminders run. */
export async function addAnalystCatalystAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const input = Input.safeParse({ versionId: form.get("versionId"), index: form.get("index") });
  if (!user || !input.success) return;
  const db = getDb();
  const view = await researchRepository(db, user.id).getVersion(input.data.versionId);
  const analyst = AnalystFieldsSchema.safeParse(view?.version.analyst);
  const catalyst = analyst.success ? analyst.data.catalysts[input.data.index] : undefined;
  if (!view || !catalyst) return;
  const calendar = catalystsRepository(db, user.id);
  const date = plainDate(catalyst.date);
  // Once only: the same title on the same day is already in the calendar.
  const existing = await calendar.between(date, date, [view.security.id]);
  if (!existing.some((e) => e.title === catalyst.description)) {
    await calendar.add({
      securityId: view.security.id,
      kind: "other",
      eventDate: date,
      confirmed: catalyst.certainty === "confirmed",
      title: catalyst.description,
      sourceDescription: `Research version ${view.version.versionNumber} (as of ${view.version.asOf})`,
    });
  }
  revalidatePath(`/research/${input.data.versionId}`);
}
