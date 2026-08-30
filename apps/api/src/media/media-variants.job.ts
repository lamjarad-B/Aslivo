import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  OBJECT_STORAGE,
  generateVariants,
  variantKey,
  type ObjectStorage,
} from '@aslivo/integrations';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Generates the responsive renditions of one photograph.
 *
 * Acceptance criterion 4. The charter's floor is 1600 px on the long edge and
 * the catalogue renders into a grid track of roughly 200 CSS pixels, so an
 * unprocessed listing page ships tens of times the pixels a phone can show.
 * That is the Largest Contentful Paint, and it is the one thing the API's 42 ms
 * cannot compensate for.
 *
 * Runs in the worker, off any request path, and is safe to run twice: the
 * variant keys are derived from the original's, so a retry overwrites the same
 * objects rather than accumulating a second set.
 */
@Injectable()
export class MediaVariantsJob {
  private readonly logger = new Logger(MediaVariantsJob.name);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async run(mediaId: string): Promise<{ generated: number; skipped?: string }> {
    const [media] = await this.db.execute<{ storage_key: string | null }>(sql`
      SELECT storage_key FROM experience_media WHERE id = ${mediaId}
    `);

    // Deleted between the enqueue and the run — an operator who removed the
    // photograph while it sat in the queue. Not an error.
    if (!media) return { generated: 0, skipped: 'MEDIA_GONE' };

    // A row from before this pipeline existed, or one written by a path that
    // does not record the key. Nothing to read, so nothing to encode; the
    // catalogue keeps serving the original.
    if (!media.storage_key) return { generated: 0, skipped: 'NO_STORAGE_KEY' };

    const original = await this.storage.get(media.storage_key);

    if (!original) {
      // Either the object is gone or it is above the read ceiling. Throwing
      // would retry five times and change nothing; the row stays in the
      // backlog index, where a later sweep can pick it up if the object
      // reappears.
      this.logger.warn({ mediaId, key: media.storage_key }, 'Original unreadable; no variants');
      return { generated: 0, skipped: 'ORIGINAL_UNREADABLE' };
    }

    const variants = await generateVariants(original);

    // Uploaded before the row is updated. The other order would publish URLs
    // for objects that are not in the bucket yet, and a browser that asked for
    // one during that window would get a 404 for the largest element on the
    // page — precisely the metric this exists to protect.
    const stored = await Promise.all(
      variants.map(async (variant) => {
        const key = variantKey(media.storage_key!, variant.format, variant.width);

        await this.storage.put({
          key,
          body: variant.body,
          contentType: variant.contentType,
        });

        return {
          format: variant.format,
          width: variant.width,
          url: this.storage.publicUrl(key),
          bytes: variant.body.byteLength,
        };
      }),
    );

    await this.db.execute(sql`
      UPDATE experience_media
      SET variants = ${JSON.stringify(stored)}::jsonb,
          variants_generated_at = now()
      WHERE id = ${mediaId}
    `);

    const originalBytes = original.byteLength;
    const smallest = Math.min(...stored.map((variant) => variant.bytes));

    this.logger.log(
      {
        mediaId,
        variants: stored.length,
        originalBytes,
        smallestBytes: smallest,
        // The number the criterion is actually about: what a phone on the
        // narrowest layout now downloads instead of the original.
        saved: `${Math.round((1 - smallest / originalBytes) * 100)}%`,
      },
      'Generated responsive variants',
    );

    return { generated: stored.length };
  }

  /**
   * Enqueues nothing and encodes nothing — reports what is still outstanding.
   *
   * Used by the backfill script and worth having on its own: "how many
   * photographs are still being served at full size" is the question that says
   * whether the pipeline is actually keeping up.
   */
  async backlog(): Promise<{ pending: number }> {
    const [row] = await this.db.execute<{ pending: number }>(sql`
      SELECT count(*)::int AS pending
      FROM experience_media
      WHERE variants_generated_at IS NULL AND type = 'PHOTO' AND storage_key IS NOT NULL
    `);

    return { pending: row?.pending ?? 0 };
  }
}
