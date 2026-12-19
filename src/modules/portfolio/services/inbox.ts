import { createHash } from "node:crypto";
import { z } from "zod";
import { MAX_INBOX_DOCUMENT_BYTES, type InboxRepository } from "@/core/db/repositories/inbox";
import { PdfTextError } from "@/core/sources/pdf-text";
import { parseCommsecTradeConfirmationPdf, TradeConfirmationError } from "../import/commsec-trade-confirmation";

/**
 * Contract notes delivered from Gmail (issue #30). Every delivered PDF is kept;
 * one Orion cannot read is kept as "unreadable" with the reason, so a CommSec
 * format change is seen, never skipped. Nothing reaches an account until ollie
 * imports it.
 */

export const ContractNoteDelivery = z.object({
  fileName: z.string().trim().min(1).max(200),
  /** The PDF, base64-encoded (Apps Script's Utilities.base64Encode). */
  pdfBase64: z.string().min(8).max(Math.ceil((MAX_INBOX_DOCUMENT_BYTES * 4) / 3) + 8),
  emailSubject: z.string().max(300).optional(),
  emailDate: z.iso.datetime({ offset: true }).optional(),
});
export type ContractNoteDelivery = z.infer<typeof ContractNoteDelivery>;

export class DeliveryRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeliveryRefusedError";
  }
}

export interface DeliveryResult {
  id: string;
  created: boolean;
  /** Null when Orion read the note; otherwise why it could not. */
  problem: string | null;
}

export async function receiveContractNote(inbox: InboxRepository, delivery: ContractNoteDelivery): Promise<DeliveryResult> {
  const bytes = new Uint8Array(Buffer.from(delivery.pdfBase64, "base64"));
  if (bytes.byteLength === 0) throw new DeliveryRefusedError("The PDF is empty.");
  if (bytes.byteLength > MAX_INBOX_DOCUMENT_BYTES) throw new DeliveryRefusedError("The PDF is larger than 1 MB, so it is not a contract note.");
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new DeliveryRefusedError("The file is not a PDF.");

  let problem: string | null = null;
  try {
    await parseCommsecTradeConfirmationPdf(bytes);
  } catch (error) {
    if (error instanceof TradeConfirmationError || error instanceof PdfTextError) problem = error.message;
    else throw error;
  }
  const stored = await inbox.receive({
    kind: "contract_note",
    fileName: delivery.fileName,
    fileSha256: createHash("sha256").update(bytes).digest("hex"),
    content: bytes,
    emailSubject: delivery.emailSubject ?? null,
    emailDate: delivery.emailDate ? new Date(delivery.emailDate) : null,
    problem,
  });
  return { ...stored, problem };
}
