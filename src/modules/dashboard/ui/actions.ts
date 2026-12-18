"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { signedInUser } from "@/core/auth/server";
import { usersRepository } from "@/core/db/repositories/users";
import { getDb } from "@/core/db/server";
import { changeLayout, isDefaultLayout, readLayout, WidgetIdSchema } from "../services/layout";

const LayoutForm = z.discriminatedUnion("op", [
  z.object({ op: z.enum(["up", "down", "hide", "show"]), id: WidgetIdSchema }),
  z.object({ op: z.literal("reset") }),
]);

/** One change to the dashboard layout (issue #105): move, hide, show or reset. */
export async function layoutAction(form: FormData): Promise<void> {
  const user = await signedInUser();
  const parsed = LayoutForm.safeParse(Object.fromEntries(form));
  if (!user || !parsed.success) return;
  const repo = usersRepository(getDb(), user.id);
  const current = readLayout((await repo.get())?.dashboardLayout ?? null);
  const next = changeLayout(current, parsed.data);
  await repo.saveDashboardLayout(isDefaultLayout(next) ? null : next);
  revalidatePath("/");
}
