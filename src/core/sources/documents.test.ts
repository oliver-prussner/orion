import { describe, expect, it } from "vitest";
import { sha256Hex } from "@/lib/sha256";
import { EVIDENCE_CATEGORIES, evidenceCategory } from "./evidence";
import { InvalidDocumentError, MAX_DOCUMENT_BYTES, documentStoragePath, validateDocument } from "./documents";

const pdf = new TextEncoder().encode("%PDF-1.7 made-up test document");
const USER = "00000000-0000-4000-8000-00000000000a";

describe("evidence categories", () => {
  it("lists the eight categories in spec order, with sources required for 1 to 5", () => {
    expect(EVIDENCE_CATEGORIES.map((c) => c.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(EVIDENCE_CATEGORIES.filter((c) => c.needsSource).map((c) => c.number)).toEqual([1, 2, 3, 4, 5]);
    expect(evidenceCategory("company_guidance").label).toBe("Company guidance");
  });
});

describe("validateDocument", () => {
  it("accepts a real PDF and plain text", () => {
    expect(validateDocument(pdf, "application/pdf")).toBe("application/pdf");
    expect(validateDocument(new TextEncoder().encode("hello"), "text/plain")).toBe("text/plain");
  });

  it("rejects wrong types, fake PDFs, empty and oversized files", () => {
    expect(() => validateDocument(pdf, "application/zip")).toThrow(InvalidDocumentError);
    expect(() => validateDocument(new TextEncoder().encode("<html>"), "application/pdf")).toThrow(/%PDF-/);
    expect(() => validateDocument(new Uint8Array(), "text/plain")).toThrow(/empty/);
    expect(() => validateDocument(new Uint8Array(MAX_DOCUMENT_BYTES + 1), "text/plain")).toThrow(/limit/);
  });
});

describe("documentStoragePath", () => {
  it("puts files under the owner's folder, named by hash", async () => {
    const hash = await sha256Hex(pdf);
    expect(documentStoragePath(USER, hash, "application/pdf")).toBe(`${USER}/${hash}.pdf`);
  });

  it("rejects anything that could escape the folder", () => {
    expect(() => documentStoragePath("../other", "a".repeat(64), "text/plain")).toThrow();
    expect(() => documentStoragePath(USER, "../../x", "text/plain")).toThrow(InvalidDocumentError);
  });
});
