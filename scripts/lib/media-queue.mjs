/**
 * Mirrors `QUEUE_NAMES.media` / `JOB_NAMES.generateMediaVariants` in
 * `apps/api/src/queue/queues.ts`.
 *
 * A standalone script cannot import that file without a build step neither
 * script otherwise needs, so the two literal values are pinned here instead of
 * retyped at each call site. If either constant is ever renamed there, mirror
 * the rename here too — a script that keeps compiling but enqueues onto a
 * queue or job name the worker no longer listens for reports success while
 * nothing is ever encoded.
 */
export const MEDIA_QUEUE_NAME = 'media';
export const MEDIA_VARIANTS_JOB_NAME = 'generate-media-variants';

/**
 * Enqueues (or re-enqueues) variant generation for every photograph id given.
 *
 * Removals run first, in parallel, then every add is issued as one batch.
 * BullMQ keeps a completed job for an hour and silently discards an `add`
 * whose id it still holds — without the removal, retrying a photograph whose
 * earlier attempt declined (an unreadable object, a key since repaired) would
 * be refused re-encoding with no error anywhere. An active job refuses
 * removal, which is the wanted answer: it is already being encoded.
 */
export async function enqueueMediaVariants(queue, mediaIds) {
  if (mediaIds.length === 0) return;

  await Promise.all(mediaIds.map((id) => queue.remove(`media-${id}`).catch(() => undefined)));

  await queue.addBulk(
    mediaIds.map((id) => ({
      name: MEDIA_VARIANTS_JOB_NAME,
      data: { mediaId: id },
      opts: { jobId: `media-${id}` },
    })),
  );
}
