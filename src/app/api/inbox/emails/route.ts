import { z } from "zod";
import { inboxEmailsRepository, MAX_EMAIL_TEXT } from "@/core/db/repositories/inbox-emails";
import { userForInboxKey } from "@/core/db/repositories/inbox";
import { databaseConfigured, getDb } from "@/core/db/server";
import { parseAlertEmail } from "@/core/sources/email-alerts";

// Alert and investor-relations emails from ollie's Gmail (issue #250), sent by
// the Apps Script shown in Settings with the same key as contract notes.

const MAX_BODY_BYTES = 200_000;

const EmailDelivery = z.object({
  messageId: z.string().trim().min(1).max(200),
  from: z.string().trim().min(1).max(300),
  subject: z.string().max(1000),
  sentAt: z.iso.datetime({ offset: true }),
  // Longer text is cut, not refused: the start of an alert is what matters.
  text: z.string().max(MAX_BODY_BYTES).transform((t) => t.slice(0, MAX_EMAIL_TEXT)),
  links: z.array(z.string().max(2000)).max(200).default([]),
});

export async function POST(request: Request) {
  // Read the header outside try/catch: Next.js signals "render at request time" by throwing here.
  const authorization = request.headers.get("authorization") ?? "";
  if (!databaseConfigured()) return Response.json({ error: "Orion's database is not connected" }, { status: 503 });
  const key = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  const db = getDb();
  const userId = key ? await userForInboxKey(db, key) : null;
  if (!userId) return Response.json({ error: "Unknown or revoked key" }, { status: 401 });

  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return Response.json({ error: "Body too large" }, { status: 413 });
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return Response.json({ error: "Body too large" }, { status: 413 });
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return Response.json({ error: "Body is not JSON" }, { status: 400 });
  }
  const parsed = EmailDelivery.safeParse(json);
  if (!parsed.success) return Response.json({ error: `Invalid delivery: ${parsed.error.issues[0]?.message}` }, { status: 400 });

  const email = { ...parsed.data, sentAt: new Date(parsed.data.sentAt), links: parsed.data.links.filter((l) => /^https?:\/\//i.test(l)) };
  try {
    const reading = parseAlertEmail(email);
    const result = await inboxEmailsRepository(db, userId).receive(email, reading);
    return Response.json({ id: result.id, created: result.created, kind: reading.kind, code: reading.code });
  } catch (error) {
    console.error(error);
    return Response.json({ error: "Orion could not store the email" }, { status: 500 });
  }
}
