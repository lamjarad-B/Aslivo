import { isIP } from 'node:net';
import { z } from 'zod';

/**
 * Environment is validated once, at boot, and never read from `process.env`
 * again. A malformed environment must crash the process immediately rather
 * than surface as a confusing runtime failure hours later.
 */

const port = z.coerce.number().int().min(1).max(65535);

/** What `@fastify/proxy-addr` accepts as one trusted proxy. */
function isProxyAddress(entry: string): boolean {
  if (entry === 'loopback' || entry === 'linklocal' || entry === 'uniquelocal') return true;

  const [address, prefix, ...rest] = entry.split('/');
  if (rest.length > 0 || !address) return false;

  const family = isIP(address);
  if (family === 0) return false;
  if (prefix === undefined) return true;

  const bits = Number(prefix);
  return /^\d+$/.test(prefix) && bits <= (family === 4 ? 32 : 128);
}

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

  /**
   * The reverse proxies in front of the API, by address: IPs, CIDR ranges, or
   * the `loopback`, `linklocal` and `uniquelocal` presets, comma-separated.
   *
   * This decides which entry of `X-Forwarded-For` is believed to be the client,
   * and therefore what the per-IP rate limits are actually counting. Trusting
   * a peer that is not one of our proxies hands the attacker the value: they
   * write their own header, the API reads it as the client address, and every
   * IP budget resets on demand — which is the same as not having one.
   *
   * By address rather than by hop count. A count cannot tell our proxy from a
   * client that reached the API directly and wrote the same number of hops;
   * Fastify 5.12 stopped honouring it for that reason (GHSA-p68q-wchp-6fh7)
   * and now ignores a number entirely.
   *
   * The default is empty — trust nothing, use the socket address. Getting this
   * too narrow throttles everyone behind the proxy together, which breaks
   * loudly and gets fixed within the hour. Too wide fails open and stays silent
   * until the SMS bill arrives, so the default errs towards the failure that is
   * visible.
   */
  API_TRUSTED_PROXIES: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
    )
    .pipe(z.array(z.string().refine(isProxyAddress, 'expected an IP, a CIDR range or a preset'))),

  /**
   * Retired: see `API_TRUSTED_PROXIES`. Refused rather than ignored, because
   * Fastify now ignores it — a deployment still setting it would boot, read
   * every client as the proxy, and lock everybody out of every per-IP budget.
   */
  API_TRUSTED_PROXY_HOPS: z
    .string()
    .optional()
    .refine(
      (value) => value === undefined || value === '' || value === '0',
      'replaced by API_TRUSTED_PROXIES: list the proxies by address instead of counting them',
    ),

  /**
   * Largest accepted request body, in bytes.
   *
   * Fastify defaults to 1 MiB. Made explicit because it is a security control
   * rather than a tuning knob: every write endpoint here takes a small JSON
   * document, and the ceiling should be stated where it can be reviewed.
   */
  API_BODY_LIMIT_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(16 * 1024 * 1024)
    .default(512 * 1024),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),

  // Outbound email. Locally this is Mailpit, which speaks real SMTP and holds
  // what it receives, so development exercises the same path as production.
  SMTP_HOST: z.string().min(1).default('mailpit'),
  SMTP_PORT: port.default(1025),
  SMTP_SECURE: z
    .enum(['0', '1', 'true', 'false'])
    .default('0')
    .transform((value) => value === '1' || value === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().min(1).default('Aslivo <no-reply@example.invalid>'),

  /**
   * Signs the QR payload on vouchers.
   *
   * Long enough that a forged voucher is not worth attempting: the signature is
   * what a guide with no signal verifies against, so a weak secret means anyone
   * who works out the scheme can walk onto a departure.
   */
  VOUCHER_SIGNING_SECRET: z.string().min(32),

  /** Public origin used to build voucher links inside messages. */
  PUBLIC_WEB_URL: z.string().min(1).default('http://localhost:3000'),

  /**
   * Where a fault goes so a person finds out (ENF-03).
   *
   * 99.7 % availability over a month is a little over two hours of downtime,
   * and the difference between two hours and two days is entirely whether
   * somebody was told without having to look. Any endpoint that accepts a JSON
   * POST works — a chat webhook, a pager, a script.
   *
   * Optional, and absent by default. A developer on a laptop has no webhook and
   * should not need one — and, more importantly, a missing alerting
   * configuration must never be the reason an API refuses to start. Reducing
   * availability to enforce an observability rule is the wrong trade in the
   * exact direction of the requirement. Its absence in production is warned
   * about at startup and listed in the deployment runbook instead.
   */
  ALERT_WEBHOOK_URL: z.string().url().optional(),

  /**
   * Verifies the signature on payment webhooks.
   *
   * A webhook is an unauthenticated public endpoint that moves money: the
   * signature is the only thing separating a provider's callback from anyone
   * who guesses the URL. Same length floor as the voucher secret, for the same
   * reason.
   */
  PAYMENT_WEBHOOK_SECRET: z.string().min(32),

  // Object storage. MinIO locally, an S3-compatible store in production — one
  // adapter for both, because the difference is addressing style and nothing
  // else.
  S3_ENDPOINT: z.string().min(1).default('http://minio:9000'),
  S3_REGION: z.string().min(1).default('eu-west-1'),
  S3_BUCKET: z.string().min(1).default('aslivo-media'),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: z
    .enum(['0', '1', 'true', 'false'])
    .default('true')
    .transform((value) => value === '1' || value === 'true'),

  /**
   * Where browsers and crawlers fetch public objects.
   *
   * Deliberately distinct from `S3_ENDPOINT`. Inside Docker the API reaches
   * MinIO at `http://minio:9000`, a hostname that resolves nowhere outside the
   * network — building public URLs from it would put an unreachable address
   * into every catalogue page and every sitemap entry.
   */
  S3_PUBLIC_URL: z.string().min(1).default('http://localhost:9002'),

  /**
   * Shared secret between the traveller site and the API.
   *
   * Catalogue pages render on the server, so every one of their API calls
   * arrives from one address. Without a way for the renderer to say which
   * visitor it is acting for, every visitor in the world shares a single
   * per-address budget and the site rate-limits itself.
   *
   * Optional, and its absence is safe: with no secret configured the API
   * believes nobody and falls back to the socket address.
   */
  INTERNAL_API_TOKEN: z.string().min(16).optional(),

  /**
   * Where an address is turned into a point (EF-146).
   *
   * The only upstream the public catalogue depends on. It defaults to
   * OpenStreetMap's own service, which is the same project the map tiles come
   * from and is free under a usage policy the geocoding service is written to
   * respect — cached hard, never queried per keystroke, and identified by
   * agent and contact address.
   *
   * A deployment at real traffic should point this at a paid provider or a
   * self-hosted Nominatim; that is a variable, not a code change, precisely so
   * it can happen the week the traffic arrives.
   */
  GEOCODER_URL: z.string().url().default('https://nominatim.openstreetmap.org'),

  /**
   * Who to write to before blocking us.
   *
   * Optional, and falls back to the brand's support address. Sending nothing
   * at all is what turns a rate warning into a silent block on an address
   * range, which is discovered by a traveller and not by us.
   */
  GEOCODER_EMAIL: z.string().min(1).optional(),
});

export type BaseEnv = z.infer<typeof baseSchema>;
export type ApiEnv = z.infer<typeof apiSchema>;

/** Formats Zod issues into an operator-readable list — never dumps values. */
function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
}

/**
 * An unset variable, whatever the orchestrator says.
 *
 * Docker Compose materialises `${FOO:-}` as an **empty string**, not as an
 * absent variable — so a setting nobody configured arrives here as `''`, and
 * `.optional()` does not cover it: it admits `undefined` and nothing else.
 * The first optional URL to be added this way took the whole API down at boot
 * with "ALERT_WEBHOOK_URL: Invalid URL", on a deployment that had deliberately
 * not set it.
 *
 * Emptied here rather than in each schema entry, because the trap is not a
 * property of any one variable: it catches the next optional setting somebody
 * adds, and it catches it in production, where the compose file has the
 * placeholder and no value.
 *
 * A variable whose value is genuinely the empty string does not survive this —
 * and nothing in this schema wants one. Every field either has a default, a
 * minimum length, or a format; an empty string satisfies none of them.
 */
function withoutBlanks(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const cleaned: NodeJS.ProcessEnv = {};

  for (const [key, value] of Object.entries(source)) {
    if (value !== '') cleaned[key] = value;
  }

  return cleaned;
}

function parseOrExit<T>(schema: z.ZodType<T>, source: NodeJS.ProcessEnv): T {
  const result = schema.safeParse(withoutBlanks(source));
  if (!result.success) {
    // Values are deliberately omitted: the environment holds secrets.
    throw new Error(`Invalid environment configuration:\n${describeIssues(result.error)}`);
  }
  return result.data;
}

export function loadApiEnv(source: NodeJS.ProcessEnv = process.env): ApiEnv {
  const env = parseOrExit(apiSchema, source);
  if (env.NODE_ENV === 'production') {
    for (const url of [
      env.PUBLIC_WEB_URL,
      env.S3_PUBLIC_URL,
      ...(source.API_CORS_ORIGINS ? env.API_CORS_ORIGINS.split(',') : []),
    ]) {
      if (
        new URL(url.trim()).protocol !== 'https:' ||
        ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].includes(new URL(url.trim()).hostname)
      )
        throw new Error('URL HTTPS publique requise en production');
    }
    if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD))
      throw new Error('Configuration SMTP incomplète');
  }
  return env;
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
