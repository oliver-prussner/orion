/** Test helper: one run of text placed at a position, in PDF points (y from the bottom). */
export interface PlacedText {
  text: string;
  x: number;
  y: number;
}

/** Builds a minimal one-page PDF; see buildPdfPages. */
export function buildPdf(texts: readonly PlacedText[]): Uint8Array {
  return buildPdfPages([texts]);
}

/**
 * Builds a minimal PDF (Helvetica, A4) that draws each text at its position,
 * one list of texts a page. Enough for pdf.js to read back; not a general PDF writer.
 */
export function buildPdfPages(pages: readonly (readonly PlacedText[])[]): Uint8Array {
  const escape = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const pageId = (i: number) => 4 + i * 2;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pages.flatMap((texts, i) => {
      const stream = texts.map((t) => `BT /F1 9 Tf ${t.x} ${t.y} Td (${escape(t.text)}) Tj ET`).join("\n");
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId(i) + 1} 0 R >>`,
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      ];
    }),
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}
