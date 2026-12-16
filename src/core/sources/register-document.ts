import type { EvidenceRepository, NewSource, SourceRow } from "@/core/db/repositories/evidence";
import { sha256Hex } from "@/lib/sha256";
import { documentStoragePath, validateDocument, type DocumentStorage } from "./documents";

export interface RegisterDocumentInput {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly metadata: Omit<NewSource, "storagePath" | "contentType" | "byteSize" | "contentSha256">;
}

/**
 * Stores a source document and records it in `sources`. The same file registered
 * twice returns the existing source instead of a duplicate (matched by SHA-256).
 * The file is stored before the row is written, so a row never points at a
 * missing file; storing the same path again is harmless.
 */
export async function registerDocument(
  deps: { userId: string; repo: EvidenceRepository; storage: DocumentStorage },
  input: RegisterDocumentInput,
): Promise<{ source: SourceRow; created: boolean }> {
  const contentType = validateDocument(input.bytes, input.contentType);
  const contentSha256 = await sha256Hex(input.bytes);

  const existing = await deps.repo.findSourceByHash(contentSha256);
  if (existing) return { source: existing, created: false };

  const storagePath = documentStoragePath(deps.userId, contentSha256, contentType);
  await deps.storage.put(storagePath, input.bytes, contentType);
  const source = await deps.repo.insertSource({
    ...input.metadata,
    storagePath,
    contentType,
    byteSize: input.bytes.byteLength,
    contentSha256,
  });
  return { source, created: true };
}
