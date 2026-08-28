import { z } from 'zod';

/**
 * Environment is validated once, at boot, and never read from `process.env`
 * again. A malformed environment must crash the process immediately rather
 * than surface as a confusing runtime failure hours later.
 */

const port = z.coerce.number().int().min(1).max(65535);

const baseSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  /**
   * Human-readable log output. Explicit rather than inferred from NODE_ENV:
   * containers should emit structured JSON even in development, since that is
   * what log collectors read. Only a developer running the process directly
   * wants pretty output.
   */
  LOG_PRETTY: z
    .enum(['0', '1', 'true', 'false'])
    .default('0')
    .transform((value) => value === '1' || value === 'true'),

  BRAND_NAME: z.string().min(1).default('Aslivo'),
  BRAND_DOMAIN: z.string().min(1).default('localhost:3000'),
  BRAND_LEGAL_NAME: z.string().min(1).default('Aslivo'),
  BRAND_SUPPORT_EMAIL: z.string().min(1).default('support@example.invalid'),
});

const apiSchema = baseSchema.extend({
  API_PORT: port.default(3001),
  API_HOST: z.string().min(1).default('0.0.0.0'),
  API_CORS_ORIGINS: z.string().default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
});

export type BaseEnv = z.infer<typeof baseSchema>;
export type ApiEnv = z.infer<typeof apiSchema>;

/** Formats Zod issues into an operator-readable list — never dumps values. */
function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
}

function parseOrExit<T>(schema: z.ZodType<T>, source: NodeJS.ProcessEnv): T {
  const result = schema.safeParse(source);
  if (!result.success) {
    // Values are deliberately omitted: the environment holds secrets.
    throw new Error(`Invalid environment configuration:\n${describeIssues(result.error)}`);
  }
  return result.data;
}

export function loadApiEnv(source: NodeJS.ProcessEnv = process.env): ApiEnv {
  return parseOrExit(apiSchema, source);
}

export function loadBaseEnv(source: NodeJS.ProcessEnv = process.env): BaseEnv {
  return parseOrExit(baseSchema, source);
}

/** Comma-separated origins. Wildcards are rejected outside development. */
export function parseCorsOrigins(value: string, nodeEnv: BaseEnv['NODE_ENV']): string[] {
  const origins = value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (nodeEnv !== 'development' && origins.includes('*')) {
    throw new Error('API_CORS_ORIGINS must not contain "*" outside development.');
  }

  return origins;
}
