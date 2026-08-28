import 'reflect-metadata';
import helmet from '@fastify/helmet';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { IncomingMessage } from 'node:http';
import { loadApiEnv, parseCorsOrigins } from '@aslivo/config';
import { CORRELATION_HEADER, createLogger, resolveCorrelationId } from '@aslivo/observability';
import { AppModule } from './app.module';
import { ApiExceptionFilter } from './common';
import { buildOpenApiDocument, serveOpenApiDocument } from './openapi';

async function bootstrap(): Promise<void> {
  // Validate the environment before anything else: a malformed configuration
  // must stop the process here, not surface later as a confusing failure.
  const env = loadApiEnv();

  const logger = createLogger({
    service: 'api',
    level: env.LOG_LEVEL,
    environment: env.NODE_ENV,
    pretty: env.LOG_PRETTY,
  });

  const adapter = new FastifyAdapter({
    // Trust the reverse proxy for client IP and protocol, which rate limiting
    // and canonical URL generation both depend on.
    trustProxy: true,
    // Fastify hands the raw Node request to genReqId, before its own wrapper exists.
    genReqId: (req: IncomingMessage) => resolveCorrelationId(req.headers[CORRELATION_HEADER]),
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    bufferLogs: true,
  });

  await app.register(helmet, {
    // The API serves JSON only; a restrictive CSP is defined on the web app,
    // which is the surface that actually renders documents.
    contentSecurityPolicy: false,
  });

  app.enableCors({
    origin: parseCorsOrigins(env.API_CORS_ORIGINS, env.NODE_ENV),
    credentials: true,
  });

  app.setGlobalPrefix('api/v1', {
    // Health endpoints sit outside the versioned prefix so orchestrators keep
    // a stable probe URL across API versions.
    exclude: ['health/live', 'health/ready'],
  });

  // One error shape for every failure, and nothing internal in any of them.
  app.useGlobalFilters(new ApiExceptionFilter());

  // Not exposed in production: a full map of the API surface is of more use
  // to an attacker than to anyone else.
  if (env.NODE_ENV !== 'production') {
    serveOpenApiDocument(app, buildOpenApiDocument(app, '1.0.0'));
  }

  app.enableShutdownHooks();

  await app.listen(env.API_PORT, env.API_HOST);

  logger.info({ port: env.API_PORT, host: env.API_HOST, env: env.NODE_ENV }, 'API listening');
}

bootstrap().catch((error: unknown) => {
  // The logger may not exist yet if the environment failed to load.
  console.error('API failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
