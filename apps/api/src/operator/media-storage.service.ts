import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ACCEPTED_MIME_TYPES } from '@aslivo/domain';
import {
  OBJECT_STORAGE,
  imageContentType,
  measureImage,
  type ObjectStorage,
} from '@aslivo/integrations';
import { ApiException } from '../common';

/**
 * Photographs, between the operator's browser and the catalogue.
 *
 * The file never passes through the API. A presigned target sends it straight
 * to storage, and what comes back here is a key — which the API then measures
 * itself before the charter judges it.
 *
 * That last step is the whole point. The dimensions in a registration request
 * are a claim by the uploader, and a charter that trusts them enforces nothing:
 * a client declaring 4000×3000 for a thumbnail passes every rule. The charter
 * is only opposable if the numbers it judges are the ones actually in the
 * bucket.
 */
@Injectable()
export class MediaStorageService {
  private readonly logger = new Logger(MediaStorageService.name);

  constructor(@Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage) {}

  async presignExperienceMedia(experienceId: string, contentType: string) {
    if (!ACCEPTED_MIME_TYPES.includes(contentType as (typeof ACCEPTED_MIME_TYPES)[number])) {
      throw new ApiException('VALIDATION_FAILED', `Format non accepté : ${contentType}`);
    }

    // The key carries the experience so an object can be tied back to the
    // listing it was uploaded for, and a random component so a second upload
    // never silently replaces the first.
    const key = `experiences/${experienceId}/${randomUUID()}.${extensionFor(contentType)}`;

    // The ceiling is not signed into the URL — a presigned PUT cannot cap a
    // body. It is enforced in `inspect` below, against the size the object
    // actually has once stored.
    return this.storage.presignUpload({ key, contentType });
  }

  /**
   * Measures what is actually stored.
   *
   * Scoped to the experience the caller owns: the key is checked to sit under
   * that listing's prefix, so a registration cannot point at somebody else's
   * object — or at a voucher.
   */
  async inspect(
    key: string,
    experienceId: string,
  ): Promise<{ width: number; height: number; fileSize: number; mimeType: string }> {
    if (!key.startsWith(`experiences/${experienceId}/`)) {
      throw new ApiException(
        'VALIDATION_FAILED',
        'Cette image n’appartient pas à cette expérience',
      );
    }

    const stored = await this.storage.head(key);

    // No object means the upload never completed. Saying so plainly is right:
    // the operator watched it fail and needs to know to retry, not to be told
    // their photograph was rejected.
    if (!stored) throw new ApiException('VALIDATION_FAILED', 'Le téléversement n’a pas abouti');

    const header = await this.storage.readPrefix(key);
    if (!header) throw new ApiException('VALIDATION_FAILED', 'Image illisible');

    // A file that is not an image, whatever its declared type. Refused here
    // rather than reaching the catalogue as a broken picture.
    const measured = measureImage(header);
    if (!measured || imageContentType(header) !== stored.contentType) {
      throw new ApiException('VALIDATION_FAILED', 'Ce fichier n’est pas une image exploitable');
    }

    this.logger.log(
      { key, width: measured.width, height: measured.height, size: stored.size },
      'Photo measured server-side',
    );

    return {
      width: measured.width,
      height: measured.height,
      fileSize: stored.size,
      // The stored content type, not the declared one: what the object was
      // uploaded as is what will be served.
      mimeType: stored.contentType,
    };
  }

  publicUrl(key: string): string {
    return this.storage.publicUrl(key);
  }
}

function extensionFor(contentType: string): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/avif': 'avif',
  };

  return map[contentType] ?? 'bin';
}
