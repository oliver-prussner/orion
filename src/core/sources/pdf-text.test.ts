import { describe, expect, it } from "vitest";
import { buildPdf } from "./testing/build-pdf";
import { extractPdfCells, groupIntoLines, PdfTextError } from "./pdf-text";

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
