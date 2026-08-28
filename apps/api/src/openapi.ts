import { writeFileSync } from 'node:fs';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { INestApplication } from '@nestjs/common';

/**
 * Generates the OpenAPI document.
 *
 * The document is served as JSON and written to disk; the interactive
 * explorer is not mounted. Rendering it would pull in a static-file server —
 * extra surface on an API that otherwise speaks only JSON — for a convenience
 * any OpenAPI viewer already provides when pointed at the URL below.
 *
 * Writing the file also makes a contract change visible in review: a silently
 * altered response shape is otherwise discovered by whichever client breaks
 * first.
 */
export function buildOpenApiDocument(app: INestApplication, version: string): object {
  const config = new DocumentBuilder()
    .setTitle('Aslivo API')
    .setDescription(
      "Plateforme marocaine de réservation d'expériences touristiques. " +
        'Toute création financière exige un en-tête Idempotency-Key.',
    )
    .setVersion(version)
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .build();

  return SwaggerModule.createDocument(app, config) as unknown as object;
}

/** Serves the document at /api/docs-json. Development only. */
export function serveOpenApiDocument(app: INestApplication, document: object): void {
  const httpAdapter = app.getHttpAdapter();

  httpAdapter.get('/api/docs-json', (_request: unknown, reply: unknown) => {
    (reply as { header: (k: string, v: string) => void; send: (b: object) => void }).header(
      'content-type',
      'application/json',
    );
    (reply as { send: (body: object) => void }).send(document);
  });
}

/** Writes the document so contract changes appear in review diffs. */
export function writeOpenApiDocument(document: object, path: string): void {
  writeFileSync(path, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
}
