/**
 * Object storage.
 *
 * Two things live here and they have opposite access rules, which is why the
 * interface distinguishes them rather than exposing one generic bucket.
 *
 * **Experience photographs are public.** They are served to every visitor and
 * to every crawler, and putting them behind signed URLs would make them
 * uncacheable and invisible to search — the first acquisition channel.
 *
 * **Voucher PDFs are private.** One carries a traveller's name, their meeting
 * point and their headcount; the URL is the credential. They are read through
 * short-lived signed links and never listed.
 */

export interface PresignedUpload {
  /** Where the client PUTs the bytes. Short-lived. */
  url: string;
  /** The key to send back when registering the object. */
  key: string;
  /** Seconds until the target stops working. */
  expiresIn: number;
}

export interface StoredObject {
  key: string;
  contentType: string;
  size: number;
}

export interface ObjectStorage {
  readonly name: string;

  /**
   * A one-time upload target.
   *
   * The file goes straight from the browser to storage and never through the
   * API. Proxying it would put a fifteen-megabyte body on the request path that
   * has to answer inside ENF-04's budget, and would make API memory scale with
   * how many operators upload at once.
   */
  presignUpload(input: {
    key: string;
    contentType: string;
    expiresIn?: number;
  }): Promise<PresignedUpload>;

  /** Uploads bytes the server itself produced — a rendered voucher. */
  put(input: { key: string; body: Buffer; contentType: string }): Promise<StoredObject>;

  /**
   * Reads the first bytes of a stored object.
   *
   * Enough to measure an image, not the whole file. The photographic charter is
   * only enforceable if the dimensions it judges are the real ones: a client
   * declaring 4000×3000 for a thumbnail would otherwise pass every rule.
   */
  head(key: string): Promise<StoredObject | null>;
  /** `bytes` defaults to `IMAGE_HEADER_BYTES`, which every caller wants. */
  readPrefix(key: string, bytes?: number): Promise<Buffer | null>;

  /**
   * Reads a whole object into memory.
   *
   * Deliberately distinct from `readPrefix`, and deliberately rare: this is the
   * call that pulls a fifteen-megabyte photograph through the process. Only the
   * variant encoder needs it, in the worker, where a slow job costs nobody a
   * response. Nothing on the request path may call it.
   *
   * `maxBytes` is a hard ceiling, not a hint — an object larger than it comes
   * back `null` rather than being truncated, because half a JPEG decodes into a
   * plausible-looking image rather than an error.
   */
  get(key: string, maxBytes?: number): Promise<Buffer | null>;

  /** A stable public URL. Only ever called for objects that are public. */
  publicUrl(key: string): string;

  /** A short-lived read link for something private. */
  presignDownload(key: string, expiresIn?: number): Promise<string>;

  remove(key: string): Promise<void>;
}

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

/**
 * How many bytes to read to measure an image.
 *
 * Dimensions live in the header of every format accepted by the charter, well
 * inside the first 64 KiB. Reading the whole file to learn two numbers would
 * pull fifteen megabytes through the API for each photograph — the exact cost
 * that presigned uploads exist to avoid.
 */
export const IMAGE_HEADER_BYTES = 64 * 1024;

/**
 * The ceiling on a whole-object read.
 *
 * Set to the charter's own maximum photograph size, deliberately: an object
 * larger than that either predates the rule or was not written by the upload
 * path, and in both cases the encoder should decline rather than pull an
 * unbounded body into the worker's heap.
 */
export const MAX_OBJECT_READ_BYTES = 15 * 1024 * 1024;
