import { Global, Module } from '@nestjs/common';
import { loadApiEnv } from '@aslivo/config';
import { OBJECT_STORAGE, S3ObjectStorage } from '@aslivo/integrations';

/**
 * Object storage, bound once.
 *
 * Global because two unrelated parts need it — experience photographs on the
 * request path, voucher PDFs on the worker — and neither should own the
 * credentials.
 *
 * The adapter is S3-compatible rather than MinIO-specific: locally it is MinIO,
 * in production whatever object store is chosen, and the difference is an
 * addressing flag rather than a second implementation.
 */
@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE,
      useFactory: () => {
        const env = loadApiEnv();

        return new S3ObjectStorage({
          endpoint: env.S3_ENDPOINT,
          region: env.S3_REGION,
          bucket: env.S3_BUCKET,
          accessKey: env.S3_ACCESS_KEY,
          secretKey: env.S3_SECRET_KEY,
          forcePathStyle: env.S3_FORCE_PATH_STYLE,
          publicBaseUrl: env.S3_PUBLIC_URL,
        });
      },
    },
  ],
  exports: [OBJECT_STORAGE],
})
export class StorageModule {}
