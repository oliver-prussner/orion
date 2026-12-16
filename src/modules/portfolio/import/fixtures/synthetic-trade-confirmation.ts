export { buildPdf } from "@/core/sources/testing/build-pdf";

/**
 * Synthetic CommSec trade confirmations for tests. Same layout and positions as
 * the real one-page PDF; every value (name, numbers, codes) is made up.
 */

export interface SyntheticText {
  text: string;
  x: number;
  y: number;
}

export interface SyntheticNoteOptions {
  side?: "buy" | "sell";
  code?: string;
  company?: string;
  date?: string;
  settlement?: string;
  confirmation?: string;
  fills?: Array<[units: string, price: string]>;
  averagePrice?: string;
  totalUnits?: string;
  consideration?: string;
  brokerage?: string;
  gst?: string;
  applicationMoney?: string;
  total?: string;
}

/** Default: buy 120 units of XYZ at 8.25 = $990.00, $10.00 brokerage, total $1,000.00. */
export function syntheticNote(options: SyntheticNoteOptions = {}): SyntheticText[] {
  const o = {
    side: "buy" as const,
    code: "XYZ",
    company: "EXAMPLE MINERALS LTD",
    date: "02/05/2025",
    settlement: "06/05/2025",
    confirmation: "100000001",
    fills: [["120", "8.250000"]] as Array<[string, string]>,
    averagePrice: "8.250000",
    totalUnits: "120",
    consideration: "$990.00",
    brokerage: "$10.00",
    gst: "$0.91",
    applicationMoney: "$0.00",
    total: "$1,000.00",
    ...options,
  };
  const out: SyntheticText[] = [
    { text: o.side === "buy" ? "BUY" : "SELL", x: 488, y: 792 },
    { text: "TAX INVOICE", x: 314, y: 775 },
    { text: "TRADE CONFIRMATION", x: 403, y: 754 },
    { text: "MR A N EXAMPLE", x: 23, y: 708 },
    { text: `WE HAVE ${o.side === "buy" ? "BOUGHT" : "SOLD"} THE FOLLOWING SECURITIES FOR YOU`, x: 26, y: 676 },
    { text: "COMPANY:", x: 23, y: 655 },
    { text: o.company, x: 81, y: 655 },
    { text: o.code, x: 498, y: 642 },
    { text: "SECURITY:", x: 25, y: 634 },
    { text: "ORDINARY FULLY PAID", x: 81, y: 634 },
    { text: "DATE:", x: 23, y: 601 },
    { text: o.date, x: 239, y: 601 },
    { text: "UNITS AT PRICE", x: 422, y: 601 },
    { text: "AS AT DATE:", x: 23, y: 580 },
    { text: o.date, x: 239, y: 580 },
    { text: "CONFIRMATION NO:", x: 23, y: 559 },
    { text: o.confirmation, x: 239, y: 559 },
    { text: "ORDER NO:", x: 24, y: 538 },
    { text: "N00000001", x: 231, y: 538 },
    { text: "ACCOUNT NO:", x: 23, y: 516 },
    { text: "0000000", x: 250, y: 516 },
    { text: "TOTAL UNITS:", x: 23, y: 495 },
    { text: o.totalUnits, x: 272, y: 495 },
    { text: "CONSIDERATION (AUD):", x: 23, y: 477 },
    { text: o.consideration, x: 244, y: 477 },
    { text: "ORDER COMPLETED", x: 389, y: 464 },
    { text: "BROKERAGE & COSTS INCL GST:", x: 23, y: 459 },
    { text: o.brokerage, x: 258, y: 459 },
    { text: "(may include printed confirmation postal fee)", x: 23, y: 442 },
    { text: "105", x: 306, y: 433 },
    { text: o.side === "buy" ? "TOTAL COST:" : "NET PROCEEDS:", x: 23, y: 405 },
    { text: o.total, x: 244, y: 405 },
    { text: "TOTAL GST:", x: 23, y: 387 },
    { text: o.gst, x: 264, y: 387 },
    { text: "SETTLEMENT DATE:", x: 23, y: 368 },
    { text: o.settlement, x: 239, y: 368 },
  ];
  if (o.side === "buy") {
    out.push({ text: "APPLICATION MONEY:", x: 23, y: 424 }, { text: o.applicationMoney, x: 264, y: 424 });
  }
  // Fills: 7 points apart from y=575, interleaving with the left column like the real PDF.
  o.fills.forEach(([units, price], i) => {
    const y = 575 - i * 7;
    out.push({ text: units, x: 391, y }, { text: price, x: 462, y });
  });
  const avgY = 575 - o.fills.length * 7 - 22;
  out.push({ text: "AVERAGE PRICE:", x: 378, y: avgY }, { text: o.averagePrice, x: 475, y: avgY });
  return out;
}
