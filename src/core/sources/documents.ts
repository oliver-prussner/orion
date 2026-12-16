import { z } from "zod";

/** Upload limits for source documents (CLAUDE.md §6). Matches the storage bucket settings. */
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

const EXTENSIONS = {
  "application/pdf": "pdf",
  "text/html": "html",
  "text/plain": "txt",
  "text/csv": "csv",
} as const;
export type DocumentContentType = keyof typeof EXTENSIONS;

export class InvalidDocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidDocumentError";
  }
}

/** Checks size and type, including that a "PDF" really starts with the PDF signature. */
export function validateDocument(bytes: Uint8Array, contentType: string): DocumentContentType {
  if (!(contentType in EXTENSIONS)) {
    throw new InvalidDocumentError(`Unsupported document type ${contentType}; allowed: ${Object.keys(EXTENSIONS).join(", ")}`);
  }
  if (bytes.byteLength === 0) throw new InvalidDocumentError("Document is empty");
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) {
    throw new InvalidDocumentError(`Document is ${bytes.byteLength} bytes; the limit is ${MAX_DOCUMENT_BYTES}`);
  }
  if (contentType === "application/pdf" && new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
    throw new InvalidDocumentError("File claims to be a PDF but does not start with %PDF-");
  }
  return contentType as DocumentContentType;
}

/** Storage path inside the private "sources" bucket. The first folder must be the owner's id (bucket policy). */
export function documentStoragePath(userId: string, sha256: string, contentType: DocumentContentType): string {
  z.uuid().parse(userId);
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new InvalidDocumentError("Invalid SHA-256");
  return `${userId}/${sha256}.${EXTENSIONS[contentType]}`;
}

/** Where documents are kept. Supabase Storage implements this once the Supabase client lands (A3). */
export interface DocumentStorage {
  /** Stores bytes at `path`; storing the same path twice must be harmless. */
  put(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(path: string): Promise<Uint8Array | null>;
}

export class InMemoryDocumentStorage implements DocumentStorage {
  readonly files = new Map<string, { bytes: Uint8Array; contentType: string }>();
  async put(path: string, bytes: Uint8Array, contentType: string) {
    this.files.set(path, { bytes, contentType });
  }
  async get(path: string) {
    return this.files.get(path)?.bytes ?? null;
  }
}
