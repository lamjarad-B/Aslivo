import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { INestApplication } from '@nestjs/common';

/**
 * Generates and serves the OpenAPI document.
 *
 * Versioned and committed so a contract change is visible in review: a silent
 * breaking change to a response shape is otherwise only discovered by whichever
 * client breaks first.
 */
export function setupOpenApi(app: INestApplication, version: string): void {
  const config = new DocumentBuilder()
    .setTitle('Aslivo API')
    .setDescription(
      "Plateforme marocaine de réservation d'expériences touristiques. " +
        'Toutes les créations financières exigent un en-tête Idempotency-Key.',
    )
    .setVersion(version)
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .build();

  const document = SwaggerModule.createDocument(app, config);

  // The interactive explorer is a development convenience; exposing the full
  // API surface publicly hands an attacker a map.
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true },
  });
}
