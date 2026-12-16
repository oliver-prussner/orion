import type { PlacedText } from "@/core/sources/testing/build-pdf";

/**
 * A synthetic CommSec Financial Year statement "Transaction Summary" page, laid
 * out like the real one. All names, codes, numbers and references are made up.
 */
export interface SyntheticBlock {
  code: string;
  name: string;
  /** [date, type, quantity, price, trade value, brokerage, gst, cnote, total] as printed. */
  rows: string[][];
  subTotal: [brokerage: string, gst: string, total: string];
}

export interface SyntheticStatementOptions {
  period?: string;
  totalBuys?: string;
  totalSells?: string;
  blocks?: SyntheticBlock[];
  extraLines?: Array<{ text: string; afterRowOf: string }>;
}

export const DEFAULT_BLOCKS: SyntheticBlock[] = [
  {
    code: "XYZ",
    name: "EXAMPLE MINERALS LTD ORDINARY FULLY PAID",
    rows: [
      ["12-Mar-2025", "Buy", "1,000", "$2.1050", "$2,105.00", "$10.00", "$0.91", "200000002", "$2,115.00"],
      ["03-Sep-2024", "Buy", "50", "$20.0000", "$1,000.00", "$0.00", "$0.00", "200000001", "$1,000.00"],
    ],
    subTotal: ["$10.00", "$0.91", "$3,115.00"],
  },
  {
    code: "ABC",
    name: "SAMPLE INDEX ETF UNITS",
    rows: [["15-Jan-2025", "Sell", "10", "$.5000", "$5.00", "$4.99", "$0.45", "200000003", "$0.01"]],
    subTotal: ["$4.99", "$0.45", "$0.01"],
  },
];

export function syntheticStatement(options: SyntheticStatementOptions = {}): PlacedText[] {
  const blocks = options.blocks ?? DEFAULT_BLOCKS;
  const out: PlacedText[] = [
    { text: options.period ?? "1 JULY 2024 - 30 JUNE 2025", x: 43, y: 774 },
    { text: "Total Buys and Sells", x: 264, y: 742 },
    { text: "Total Buys (inc. Brokerage + GST)", x: 264, y: 725 },
    { text: options.totalBuys ?? "$3,115.00", x: 524, y: 725 },
    // The holder's name sits 2 points below Total Buys, so they group into one line.
    { text: "MR A N EXAMPLE", x: 26, y: 723 },
    { text: "Total Sells (inc. Brokerage + GST)", x: 264, y: 708 },
    { text: options.totalSells ?? "$0.01", x: 546, y: 708 },
    { text: "SHARES - 0000000 - HIN 0000000000", x: 26, y: 686 },
  ];
  const headers = ["Date", "Type", "Quantity", "Unit Price", "Trade Value", "Brokerage+GST", "GST", "CNote", "Total Value"];
  const headerX = [24, 79, 145, 191, 250, 310, 418, 461, 519];
  const rowX = [23, 79, 167, 195, 264, 349, 414, 442, 530];
  let y = 620;
  for (const block of blocks) {
    out.push({ text: `${block.code} - ${block.name}`, x: 24, y });
    y -= 18;
    headers.forEach((text, i) => out.push({ text, x: headerX[i]!, y }));
    for (const row of block.rows) {
      y -= 18;
      // The real PDF sometimes prints date and type as one run of text.
      if (row[1] === "Buy") {
        out.push({ text: `${row[0]} ${row[1]}`, x: rowX[0]!, y });
        row.slice(2).forEach((text, i) => out.push({ text, x: rowX[i + 2]!, y }));
      } else {
        row.forEach((text, i) => out.push({ text, x: rowX[i]!, y }));
      }
      for (const extra of options.extraLines ?? []) {
        if (extra.afterRowOf === row[7]) {
          y -= 18;
          out.push({ text: extra.text, x: 23, y });
        }
      }
    }
    y -= 18;
    out.push({ text: "Sub Total", x: 263, y }, { text: block.subTotal[0], x: 349, y }, { text: block.subTotal[1], x: 414, y }, { text: block.subTotal[2], x: 527, y });
    y -= 36;
  }
  out.push({ text: "Generated 1 July 2025", x: 24, y: 13 }, { text: "Transaction Summary", x: 260, y: 13 }, { text: "Page 1 of 2", x: 529, y: 13 });
  return out;
}
