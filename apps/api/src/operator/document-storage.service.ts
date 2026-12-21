import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DOCUMENT_MIME_TYPES } from '@aslivo/contracts';
import { OBJECT_STORAGE, imageContentType, type ObjectStorage } from '@aslivo/integrations';
import { ApiException } from '../common';

/**
 * Compliance documents, between the operator's browser and storage (EF-201).
 *
 * The same shape as `MediaStorageService` — a presigned target, then the API
 * measuring what actually landed rather than believing the uploader — for the
 * same reason: a claim in a request is not evidence, and these documents are
 * the platform's regulatory differentiator rather than decoration.
 *
 * Two things differ from a photograph.
 *
 * **These objects are private.** The bucket's anonymous read policy covers the
 * `experiences/` prefix and nothing else, so a document written under
 * `documents/` is unreachable without a signed link. A registre de commerce
 * carries a company's address and its director's name; a public URL for one is
 * a permanent, indexable disclosure.
 *
 * **The hash is computed here, over the whole file.** `file_hash_sha256` exists
 * so a substituted document is detectable, and a hash the uploader supplied
 * proves nothing — it would be the hash of whatever they wanted the record to
 * say. That means reading the object into memory on the request path, which
 * `ObjectStorage.get` warns against for fifteen-megabyte photographs; the
 * ceiling below is a tenth of that, this runs a handful of times in an
 * operator's life, and there is no worker stage between upload and review to
 * defer it to.
 */

/**
 * Ceiling on a compliance document.
 *
 * A scanned RC is a few hundred kilobytes; a phone photograph of one is under
 * three megabytes. Ten leaves generous room for a badly-scanned multi-page PDF
 * while keeping a whole-object read on the request path bounded.
 */
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

@Injectable()
export class DocumentStorageService {
  private readonly logger = new Logger(DocumentStorageService.name);

  constructor(@Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage) {}

  async presign(operatorId: string, contentType: string) {
    if (!DOCUMENT_MIME_TYPES.includes(contentType as (typeof DOCUMENT_MIME_TYPES)[number])) {
      throw new ApiException('VALIDATION_FAILED', `Format non accepté : ${contentType}`);
    }

    // The operator is in the key, so an object can be tied back to whose file
    // it belongs in — and so `inspect` can refuse a key from anyone else's.
    const key = `documents/${operatorId}/${randomUUID()}.${extensionFor(contentType)}`;

    return { ...(await this.storage.presignUpload({ key, contentType })), key };
  }

  /**
   * Measures and fingerprints what is actually stored.
   *
   * Scoped to the operator, so a registration cannot point at another
   * operator's document — or at a voucher, which lives one prefix away and is
   * equally private.
   */
  async inspect(
    key: string,
    operatorId: string,
  ): Promise<{ sha256: string; fileSize: number; mimeType: string }> {
    if (!key.startsWith(`documents/${operatorId}/`)) {
      throw new ApiException('VALIDATION_FAILED', 'Ce document n’appartient pas à ce compte');
    }

    const stored = await this.storage.head(key);

    // No object means the upload never completed. Said plainly, because the
    // operator watched it fail and needs to know to retry rather than be told
    // their document was refused.
    if (!stored) throw new ApiException('VALIDATION_FAILED', 'Le téléversement n’a pas abouti');

    if (stored.size > MAX_DOCUMENT_BYTES) {
      throw new ApiException('VALIDATION_FAILED', 'Ce document dépasse 10 Mo');
    }

    const body = await this.storage.get(key, MAX_DOCUMENT_BYTES);
    if (!body) throw new ApiException('VALIDATION_FAILED', 'Document illisible');

    const detected =
      body.subarray(0, 5).toString('ascii') === '%PDF-'
        ? 'application/pdf'
        : imageContentType(body);
    if (!detected || stored.contentType !== detected)
      throw new ApiException('VALIDATION_FAILED', 'Format de fichier incohérent');
    const sha256 = createHash('sha256').update(body).digest('hex');

    this.logger.log({ operatorId, key, size: stored.size }, 'Compliance document fingerprinted');

    // The stored content type, not the declared one: what the object was
    // uploaded as is what a reviewer will open.
    return { sha256, fileSize: stored.size, mimeType: stored.contentType };
  }

  /** A short-lived link, for the reviewer and for the operator's own copy. */
  async readUrl(key: string): Promise<string> {
    return this.storage.presignDownload(key);
  }
}

function extensionFor(contentType: string): string {
  const map: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
  };

  return map[contentType] ?? 'bin';
}
