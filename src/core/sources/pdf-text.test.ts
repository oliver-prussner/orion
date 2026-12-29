import { describe, expect, it } from "vitest";
import { buildPdf } from "./testing/build-pdf";
import { extractPdfCells, groupIntoLines, lineText, PdfTextError } from "./pdf-text";

describe("extractPdfCells", () => {
  it("returns each text run with its position", async () => {
    const cells = await extractPdfCells(buildPdf([{ text: "TOTAL:", x: 20, y: 700 }, { text: "$5.00", x: 200, y: 700 }]));
    expect(cells.map((c) => [c.text, Math.round(c.x), Math.round(c.y), c.page])).toEqual([
      ["TOTAL:", 20, 700, 1],
      ["$5.00", 200, 700, 1],
    ]);
  });

  it("refuses files over the size limit", async () => {
    await expect(extractPdfCells(new Uint8Array(11), { maxBytes: 10 })).rejects.toMatchObject({ reason: "too_large" });
  });

  it("refuses files that are not PDFs", async () => {
    await expect(extractPdfCells(new TextEncoder().encode("date,code\n"))).rejects.toBeInstanceOf(PdfTextError);
  });

  it("refuses a PDF with no text", async () => {
    await expect(extractPdfCells(buildPdf([]))).rejects.toMatchObject({ reason: "no_text" });
  });
});

describe("groupIntoLines", () => {
  it("groups cells within 2 points vertically, top first, left to right", () => {
    const lines = groupIntoLines([
      { text: "b", x: 100, y: 500, page: 1 },
      { text: "a", x: 10, y: 501.5, page: 1 },
      { text: "top", x: 10, y: 700, page: 1 },
      { text: "next page", x: 10, y: 800, page: 2 },
    ]);
    expect(lines.map((l) => l.cells.map((c) => c.text))).toEqual([["top"], ["a", "b"], ["next page"]]);
  });
});

describe("lineText", () => {
  /** Widths of Helvetica at 9 points, as the test PDF draws them. */
  const WIDTH: Record<string, number> = { R: 6.5, " ": 2.5, ",": 2.5, f: 2.5, i: 2, l: 2, v: 4.5, r: 3, m: 7.5 };
  const printedTwice = (text: string, x: number) => {
    const out: { text: string; x: number; y: number }[] = [];
    for (const letter of text) {
      if (letter !== " ") out.push({ text: letter, x, y: 700 }, { text: letter, x: x + 0.3, y: 700 });
      x += WIDTH[letter] ?? 5;
    }
    return out;
  };
  const read = async (texts: { text: string; x: number; y: number }[]) => groupIntoLines(await extractPdfCells(buildPdf(texts))).map(lineText);

  it("undoes bold made by printing each letter twice", async () => {
    expect(await read([...printedTwice("Revenue from fill", 20), ...printedTwice("425,658", 300), ...printedTwice("2,200", 400)])).toEqual(["Revenue from fill | 425,658 | 2,200"]);
  });

  it("undoes bold made by printing the whole text twice", async () => {
    expect(await read([{ text: "Revenue", x: 20, y: 700 }, { text: "Revenue", x: 20.3, y: 700 }, { text: "2200", x: 300, y: 700 }])).toEqual(["Revenue | 2200"]);
  });

  it("leaves figures whose digits really come in pairs", async () => {
    expect(await read([{ text: "Note 11", x: 20, y: 700 }, { text: "4455", x: 200, y: 700 }, { text: "1", x: 300, y: 700 }, { text: "1", x: 305, y: 700 }])).toEqual(["Note 11 | 4455 | 11"]);
  });
});
