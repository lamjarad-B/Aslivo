import { safeErrorMessage, safeErrorStack } from './common/database-error';
import 'reflect-metadata';
import cookie from '@fastify/cookie';
import cors, { type FastifyCorsOptions } from '@fastify/cors';
import helmet from '@fastify/helmet';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { IncomingMessage } from 'node:http';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { loadApiEnv, parseCorsOrigins } from '@aslivo/config';
import { CORRELATION_HEADER, createLogger, resolveCorrelationId } from '@aslivo/observability';
import { NoopAlertSink, WebhookAlertSink, type AlertSink } from '@aslivo/integrations';
import { AppModule } from './app.module';
import { ApiExceptionFilter, PinoLoggerService } from './common';
import { buildOpenApiDocument, serveOpenApiDocument } from './openapi';
import { WidgetService } from './hotel-network/widget.service';

/**
 * Widget requests, and the establishment they name.
 *
 * Matched on the path because the CORS decision has to be made before any route
 * exists to tell us which controller will handle it.
 */
const WIDGET_PATH = /^\/api\/v1\/widget\/([^/?]+)/;

async function bootstrap(): Promise<void> {
  // Validate the environment before anything else: a malformed configuration
  // must stop the process here, not surface later as a confusing failure.
  const env = loadApiEnv();
  if (
    env.NODE_ENV === 'production' &&
    !/^[a-f0-9]{64}$/i.test(process.env['TOTP_ENCRYPTION_KEY'] ?? '')
  )
    throw new Error('TOTP_ENCRYPTION_KEY invalide');

  const logger = createLogger({
    service: 'api',
    level: env.LOG_LEVEL,
    environment: env.NODE_ENV,
    pretty: env.LOG_PRETTY,
  });

  const adapter = new FastifyAdapter({
    // Our proxies by address, never `true` and never a hop count. `true`
    // believes the whole X-Forwarded-For chain, including the part the client
    // wrote, so `req.ip` becomes whatever the caller says it is — and every
    // per-IP rate limit below turns into a formality. A count is the same
    // mistake one step removed: it cannot tell our proxy from a client that
    // reached the API directly.
    trustProxy: env.API_TRUSTED_PROXIES.length === 0 ? false : env.API_TRUSTED_PROXIES,
    bodyLimit: env.API_BODY_LIMIT_BYTES,
    // Fastify hands the raw Node request to genReqId, before its own wrapper exists.
    genReqId: (req: IncomingMessage) => resolveCorrelationId(req.headers[CORRELATION_HEADER]),
  });

  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, {
    bufferLogs: true,
    // Keeps the untouched request bytes available on `request.rawBody`.
    //
    // Payment webhooks are signed over exactly what the provider sent. JSON
    // round-tripping changes key order and whitespace, so a signature verified
    // against a re-serialised object never matches — and the endpoint would
    // reject every legitimate callback while accepting nothing in their place.
    rawBody: true,
  });

  // What `bufferLogs` above was waiting for. Until this call every
  // `new Logger(SomeService)` in the application wrote through Nest's default
  // ConsoleLogger, so the structured output, the service and environment
  // bindings, and the redaction list configured on the pino instance applied to
  // nothing but the four lines main.ts logs itself.
  app.useLogger(new PinoLoggerService(logger));

  // Refresh tokens travel as httpOnly cookies rather than in the response body,
  // so that no script on any of the three front-ends can read a thirty-day
  // credential. Nothing else in the API reads a cookie.
  await app.register(cookie);

  await app.register(helmet, {
    // The API serves JSON only; a restrictive CSP is defined on the web app,
    // which is the surface that actually renders documents.
    contentSecurityPolicy: false,
  });

  // CORS is decided per request, not once.
  //
  // The platform's own front-ends are a fixed list. The white-label widget is
  // not: it is embedded on domains the platform does not control, each declared
  // by the establishment that owns it, so the answer depends on which
  // establishment the URL names.
  //
  // A static list here would answer every preflight — including the widget's —
  // before any route runs, and would answer it *without* an allow header. The
  // browser then reports a generic network failure and the widget never works,
  // while every server-side test passes because none of them speaks CORS.
  const configuredOrigins = parseCorsOrigins(env.API_CORS_ORIGINS, env.NODE_ENV);
  const widgets = app.get(WidgetService, { strict: false });

  // Registered directly rather than through `enableCors`, because the delegate
  // form — one decision per request — is @fastify/cors's own API and Nest's
  // wrapper only accepts a fixed options object.
  const corsDelegate =
    (instance: FastifyInstance) =>
    (
      request: FastifyRequest,
      callback: (error: Error | null, options: FastifyCorsOptions) => void,
    ): void => {
      const slug = WIDGET_PATH.exec(request.url ?? '')?.[1];

      if (!slug) {
        callback(null, { origin: configuredOrigins, credentials: true });
        return;
      }

      const origin = request.headers.origin;

      void widgets
        .isEmbedAllowed(decodeURIComponent(slug), origin)
        .then((allowed) => {
          callback(null, {
            // The exact origin, never a wildcard: the widget sends credentials,
            // and browsers refuse a wildcard for those outright.
            origin: allowed && origin ? origin : false,
            credentials: true,
            methods: ['GET', 'POST', 'OPTIONS'],
          });
        })
        // A rejected delegate answers with no allow header at all, which a browser
        // reports as an outage rather than a refusal. Refuse explicitly instead.
        .catch(() => {
          instance.log.warn({ slug }, 'Widget CORS check failed');
          callback(null, { origin: false, credentials: true });
        });
    };

  await app.register(cors, corsDelegate);

  app.setGlobalPrefix('api/v1', {
    // Health endpoints sit outside the versioned prefix so orchestrators keep
    // a stable probe URL across API versions.
    exclude: ['health/live', 'health/ready'],
  });

  // Where a fault goes so a person finds out (ENF-03). Absent, everything is
  // still logged — the alert is the redundant copy, and it is the one that
  // reaches somebody at four in the morning.
  const alerts: AlertSink = env.ALERT_WEBHOOK_URL
    ? new WebhookAlertSink(env.ALERT_WEBHOOK_URL, env.NODE_ENV)
    : new NoopAlertSink();

  if (!env.ALERT_WEBHOOK_URL && env.NODE_ENV === 'production') {
    // Warned, never fatal. Refusing to start would trade availability for
    // observability, in the exact direction ENF-03 is trying to move.
    logger.warn(
      'ALERT_WEBHOOK_URL is not set: faults will be logged and nobody will be told (ENF-03).',
    );
  }

  // A crash that reaches here has already escaped every handler. The process is
  // in an unknown state and will be replaced, so the only useful thing left is
  // to say so before it goes — which is precisely the moment nothing is
  // watching a log.
  process.on('uncaughtException', (error: Error) => {
    logger.fatal({ err: safeErrorStack(error) }, 'Uncaught exception');
    const stop = setTimeout(() => process.exit(1), 3000);
    stop.unref();
    void alerts
      .report({
        severity: 'FATAL',
        title: `Uncaught exception: ${error.name}`,
        detail: safeErrorMessage(error),
      })
      .finally(() => process.exit(1));
  });

  process.on('unhandledRejection', (reason: unknown) => {
    const error = reason instanceof Error ? reason : new Error(String(reason));
    logger.fatal({ err: safeErrorStack(error) }, 'Unhandled promise rejection');
    const stop = setTimeout(() => process.exit(1), 3000);
    stop.unref();
    void alerts
      .report({
        severity: 'FATAL',
        title: `Unhandled rejection: ${error.name}`,
        detail: safeErrorMessage(error),
      })
      .finally(() => process.exit(1));
  });

  // One error shape for every failure, and nothing internal in any of them.
  app.useGlobalFilters(new ApiExceptionFilter(alerts));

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
  console.error('API failed to start:', safeErrorMessage(error));
  process.exit(1);
});
