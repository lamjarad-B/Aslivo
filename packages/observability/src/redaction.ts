/**
 * Fields that must never reach a log sink, in any service.
 *
 * Two categories, both non-negotiable:
 *   - credentials and tokens — leaking them is an immediate security incident;
 *   - personal data — RGPD and loi 09-08 apply, the majority of customers being
 *     European. Logs are not a lawful place to accumulate customer identities.
 *
 * Redaction is applied at the logger level rather than at each call site,
 * because a single forgotten call site is enough to leak.
 */
export const REDACTED_PATHS: readonly string[] = [
  // Credentials and secrets
  'password',
  'passwordHash',
  'password_hash',
  'pin',
  'pinCode',
  'pin_code_hash',
  'otp',
  'otpCode',
  'secret',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'api_key',
  'authorization',
  'totpSecret',
  'totp_secret',

  // Nested under common request shapes
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.token',
  '*.secret',
  '*.authorization',

  // Payment data must never transit our logs — tokenisation is provider-side
  'card',
  'cardNumber',
  'card_number',
  'cvv',
  'iban',
  'bank_iban',

  // Personal data
  'email',
  'phone',
  'whatsapp',
  'fullName',
  'full_name',
  'cin',
  'customer.email',
  'customer.phone',
  'customer.fullName',
] as const;

export const REDACTION_PLACEHOLDER = '[redacted]';
