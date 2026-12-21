import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  IMAGE_HEADER_BYTES,
  MAX_OBJECT_READ_BYTES,
  type ObjectStorage,
  type PresignedUpload,
  type StoredObject,
} from './object-storage';

/**
 * S3-compatible storage.
 *
 * One adapter for MinIO locally and for whatever object store runs in
 * production. Path-style addressing is configurable because MinIO needs it and
 * most hosted stores prefer virtual-host style — the difference is one flag,
 * and hard-coding either makes the other a rewrite.
 */

export interface S3StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
  forcePathStyle: boolean;
  /**
   * The origin browsers and crawlers use to fetch public objects.
   *
   * Distinct from `endpoint` on purpose. Inside Docker the API reaches MinIO at
   * `http://minio:9000`, a hostname that resolves nowhere outside the network —
   * building public URLs from it would put an unreachable address into every
   * page and every sitemap.
   */
  publicBaseUrl: string;
}

/** Fifteen minutes: long enough for a large photo on a poor connection. */
const DEFAULT_UPLOAD_TTL_SECONDS = 15 * 60;
/** Five minutes for a voucher: it is opened immediately or not at all. */
const DEFAULT_DOWNLOAD_TTL_SECONDS = 5 * 60;

export class S3ObjectStorage implements ObjectStorage {
  readonly name = 's3';

  /** Server-side operations, over the internal endpoint. */
  private readonly client: S3Client;

  /**
   * Signing only, against the public origin.
   *
   * A presigned URL is consumed by a **browser**, and the host is part of what
   * is signed. Signing against the internal endpoint produces a URL that names
   * a hostname resolving only inside the Docker network — and even rewritten by
   * hand afterwards, the signature would no longer match the host it was
   * computed for. Two clients is the honest expression of two audiences.
   */
  private readonly signer: S3Client;

  constructor(private readonly config: S3StorageConfig) {
    const credentials = { accessKeyId: config.accessKey, secretAccessKey: config.secretKey };

    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials,
    });

    this.signer =
      config.publicBaseUrl === config.endpoint
        ? this.client
        : new S3Client({
            endpoint: config.publicBaseUrl,
            region: config.region,
            forcePathStyle: config.forcePathStyle,
            credentials,
          });
  }

  async presignUpload(input: {
    key: string;
    contentType: string;
    expiresIn?: number;
  }): Promise<PresignedUpload> {
    const command = new PutObjectCommand({
      Bucket: this.config.bucket,
      Key: input.key,
      // Signed into the URL, so the client cannot upload a different type than
      // the one that was authorised — an HTML file served from the media origin
      // would be a stored cross-site script.
      ContentType: input.contentType,
      // `ContentLength` is deliberately **not** signed.
      //
      // Signing it would commit the uploader to one exact byte count, and a
      // real upload never matches a ceiling — every request would be refused
      // with SignatureDoesNotMatch, which reads as a credentials problem rather
      // than as the size rule it actually is.
      //
      // A presigned PUT cannot cap a body at all; only a POST policy can, and
      // that is a different, browser-form-shaped flow. So the ceiling is
      // enforced where the object can actually be measured: the API reads the
      // stored size before the charter judges it, and an oversized file is
      // refused there rather than reaching the catalogue.
    });

    const expiresIn = input.expiresIn ?? DEFAULT_UPLOAD_TTL_SECONDS;
    const url = await getSignedUrl(this.signer, command, {
      expiresIn,
      signableHeaders: new Set(['content-type']),
    });

    return { url, key: input.key, expiresIn };
  }

  async put(input: { key: string; body: Buffer; contentType: string }): Promise<StoredObject> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
      }),
    );

    return { key: input.key, contentType: input.contentType, size: input.body.byteLength };
  }

  async head(key: string): Promise<StoredObject | null> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }),
      );

      return {
        key,
        contentType: result.ContentType ?? 'application/octet-stream',
        size: Number(result.ContentLength ?? 0),
      };
    } catch {
      // A missing object is a normal answer here — a client that never
      // completed its upload — not an exceptional one.
      return null;
    }
  }

  /**
   * The first bytes of an object.
   *
   * A ranged read, so measuring an image costs a few kilobytes rather than
   * pulling fifteen megabytes back through the API — which is the exact cost
   * that uploading directly to storage exists to avoid.
   */
  async readPrefix(key: string, bytes: number = IMAGE_HEADER_BYTES): Promise<Buffer | null> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({
          Bucket: this.config.bucket,
          Key: key,
          Range: `bytes=0-${bytes - 1}`,
        }),
      );

      const body = result.Body;
      if (!body) return null;

      return Buffer.from(await body.transformToByteArray());
    } catch {
      return null;
    }
  }

  /**
   * A whole object.
   *
   * Only the variant encoder calls this, and only in the worker. The ceiling is
   * checked against `ContentLength` on the response **before** the body is
   * read: that header arrives with every response, ahead of the body stream,
   * so this still measures before it pays the cost of fetching — the same
   * guarantee a separate `head()` call would give, without a second round trip
   * to storage for every photograph the worker encodes.
   */
  async get(key: string, maxBytes: number = MAX_OBJECT_READ_BYTES): Promise<Buffer | null> {
    try {
      const result = await this.client.send(
        new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
      );

      if (Number(result.ContentLength ?? 0) > maxBytes) return null;

      const body = result.Body;
      if (!body) return null;

      return Buffer.from(await body.transformToByteArray());
    } catch {
      // A missing object is a normal answer here — a client that never
      // completed its upload — not an exceptional one.
      return null;
    }
  }

  publicUrl(key: string): string {
    const base = this.config.publicBaseUrl.replace(/\/+$/, '');

    return this.config.forcePathStyle ? `${base}/${this.config.bucket}/${key}` : `${base}/${key}`;
  }

  async presignDownload(key: string, expiresIn = DEFAULT_DOWNLOAD_TTL_SECONDS): Promise<string> {
    return getSignedUrl(
      this.signer,
      new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
      { expiresIn },
    );
  }

  async remove(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
  }
}
