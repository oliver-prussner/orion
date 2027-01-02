import { z } from "zod";

/** Event source of the readings: the notice's text from FinancialFilings, read by Orion. Personal use only (D-053). */
export const ASX_NOTICES_SOURCE = "asx-notices";

/** Event source of the quarterly cash flow reports Orion has read (D-191). Personal use only (D-053). */
export const ASX_CASH_SOURCE = "asx-cash-flow";

const Percent = z.string().regex(/^\d{1,3}(\.\d+)?$/);
const Unread = z.object({ status: z.literal("unreadable"), reason: z.string() });

/** What the reader found, as kept on the event. */
export const NoticeDetails = z.object({
  directors: z
    .array(
      z.discriminatedUnion("status", [
        z.object({ status: z.literal("read"), director: z.string(), side: z.enum(["buy", "sell", "other"]), valueAud: z.string().regex(/^\d+\.\d{2}$/).nullable(), nature: z.string() }),
        Unread,
      ]),
    )
    .optional(),
  holding: z
    .discriminatedUnion("status", [
      z.object({ status: z.literal("read"), company: z.string(), holder: z.string(), beforePercent: Percent, afterPercent: Percent, passive: z.boolean(), sameCompany: z.boolean() }),
      Unread,
    ])
    .optional(),
});
export type NoticeDetails = z.infer<typeof NoticeDetails>;

export interface NoticeTrade {
  readonly director: string;
  readonly side: "buy" | "sell";
  /** Null when the notice does not state the value plainly. */
  readonly valueAud: string | null;
}

/** The on-market trades by directors in one stored reading. */
export function noticeTrades(details: NoticeDetails): NoticeTrade[] {
  return (details.directors ?? []).flatMap((t) => (t.status === "read" && t.side !== "other" ? [{ director: t.director, side: t.side, valueAud: t.valueAud }] : []));
}
