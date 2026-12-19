import { inboxRepository, userForInboxKey } from "@/core/db/repositories/inbox";
import { databaseConfigured, getDb } from "@/core/db/server";
import { ContractNoteDelivery, DeliveryRefusedError, receiveContractNote } from "@/modules/portfolio/services/inbox";

// Contract notes from ollie's Gmail (issue #30), sent by the Apps Script shown in
// Settings. The key in the Authorization header says whose inbox it goes to.

const MAX_BODY_BYTES = 1_500_000;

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
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return Response.json({ error: "Body too large" }, { status: 413 });
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return Response.json({ error: "Body is not JSON" }, { status: 400 });
  }
  const parsed = ContractNoteDelivery.safeParse(json);
  if (!parsed.success) return Response.json({ error: `Invalid delivery: ${parsed.error.issues[0]?.message}` }, { status: 400 });

  try {
    const result = await receiveContractNote(inboxRepository(db, userId), parsed.data);
    // 200 even for an unreadable note: Orion kept it and shows the problem; the script should not resend it.
    return Response.json({ id: result.id, created: result.created, readable: result.problem === null, problem: result.problem });
  } catch (error) {
    if (error instanceof DeliveryRefusedError) return Response.json({ error: error.message }, { status: 422 });
    console.error(error);
    return Response.json({ error: "Orion could not store the note" }, { status: 500 });
  }
}
