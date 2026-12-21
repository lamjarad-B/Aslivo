import { z } from 'zod';

/**
 * Authentication contracts.
 *
 * Three distinct mechanisms, one per audience, because the audiences are
 * genuinely different: internal staff at a desk, an operator on a phone in the
 * field, and a receptionist on a shared tablet. Forcing one scheme on all three
 * would either be unusable for someone or too weak for the admin surface.
 */

// -----------------------------------------------------------------------------
// Roles
// -----------------------------------------------------------------------------

/** Internal Aslivo staff. */
export const adminRoleSchema = z.enum(['ADMIN', 'OPS', 'CONTENT', 'SUPPORT']);
export type AdminRole = z.infer<typeof adminRoleSchema>;

/** Which kind of principal a token belongs to. */
export const principalTypeSchema = z.enum(['ADMIN', 'OPERATOR', 'HOTEL_USER']);
export type PrincipalType = z.infer<typeof principalTypeSchema>;

/**
 * JWT payload.
 *
 * Deliberately minimal. Anything placed here is readable by whoever holds the
 * token, and cannot be revoked before expiry — so it carries identity and
 * nothing else. Permissions are resolved server-side on every request.
 */
export const accessTokenClaimsSchema = z.object({
  sub: z.string().uuid(),
  typ: principalTypeSchema,
  role: adminRoleSchema.optional(),
  hotelRole: z.enum(['MANAGER', 'RECEPTION']).optional(),
  /** Present for HOTEL_USER: which establishment the session belongs to. */
  hotelId: z.string().uuid().optional(),
  /** Invalidates outstanding tokens when incremented. */
  ver: z.number().int().nonnegative(),
});
export type AccessTokenClaims = z.infer<typeof accessTokenClaimsSchema>;

// -----------------------------------------------------------------------------
// Admin — password + mandatory TOTP
// -----------------------------------------------------------------------------

export const adminLoginSchema = z.object({
  email: z.string().email().max(320),
  /**
   * No maximum-complexity rules and a generous length limit: length is what
   * matters, and composition rules push people towards predictable patterns.
   * The upper bound only guards against a hashing denial of service.
   */
  password: z.string().min(12).max(256),
});
export type AdminLogin = z.infer<typeof adminLoginSchema>;

export const totpCodeSchema = z.string().regex(/^\d{6}$/, 'A six-digit code is expected');

export const adminTotpVerifySchema = z.object({
  /** Short-lived, single-use, issued only after the password step succeeds. */
  challengeToken: z.string().min(1),
  code: totpCodeSchema,
});
export type AdminTotpVerify = z.infer<typeof adminTotpVerifySchema>;

// -----------------------------------------------------------------------------
// Operator — email plus one-time code
// -----------------------------------------------------------------------------

/**
 * The operator's sign-in identity, after normalisation.
 *
 * Lower-cased and trimmed before validation, so `Contact@Atlas-Trek.ma` and
 * `contact@atlas-trek.ma ` are the same operator rather than two rows and a
 * support call. The local part of an address is case-sensitive by RFC 5321 and
 * case-insensitive at every mail provider anyone actually uses; the second
 * fact is the one that matters at a sign-in screen.
 *
 * 320 is the RFC's ceiling, which is generous — the bound is against abuse,
 * not against real addresses.
 */
export const emailSchema = z.string().trim().toLowerCase().email().max(320);

/**
 * E.164, after normalisation.
 *
 * Operators are onboarded in the field and type their number the way they know
 * it — `0612345678`, `+212 612 345 678`, `06 12 34 56 78`. Accepting only the
 * canonical form would reject the shape a Moroccan operator actually knows,
 * with nothing to tell them what is wrong.
 *
 * So the input is normalised first and validated after: separators dropped, a
 * national leading zero replaced by the country code. What reaches the database
 * is always E.164 — the number is the contact a traveller or a guide will
 * actually call, and a roadsheet with two shapes of the same number is a
 * roadsheet somebody misreads.
 */
export const phoneSchema = z
  .string()
  .trim()
  .transform((value) => {
    // Spaces, dots, dashes and brackets carry no information in a phone number
    // and appear in every combination.
    const compact = value.replace(/[\s.\-()]/g, '');

    // 00 is the international prefix used across Morocco and Europe.
    if (compact.startsWith('00')) return `+${compact.slice(2)}`;
    // A leading zero is the national trunk prefix; +212 replaces it.
    if (compact.startsWith('0')) return `+212${compact.slice(1)}`;

    return compact;
  })
  .refine((value) => /^\+[1-9]\d{7,14}$/.test(value), {
    message: 'An international number is expected, e.g. +212600000000',
  });

export const operatorOtpRequestSchema = z.object({
  email: emailSchema,
});
export type OperatorOtpRequest = z.infer<typeof operatorOtpRequestSchema>;

export const operatorOtpVerifySchema = z.object({
  email: emailSchema,
  code: z.string().regex(/^\d{6}$/, 'A six-digit code is expected'),
});
export type OperatorOtpVerify = z.infer<typeof operatorOtpVerifySchema>;

// -----------------------------------------------------------------------------
// Concierge — individual PIN
// -----------------------------------------------------------------------------

/**
 * A receptionist will not manage a password, and a shared credential destroys
 * accountability. The PIN is individual and short; brute force is contained by
 * rate limiting and lockout, not by length.
 */
export const conciergePinLoginSchema = z.object({
  hotelSlug: z.string().min(1).max(120),
  userId: z.string().uuid(),
  pin: z.string().regex(/^\d{4,8}$/, 'A four to eight digit PIN is expected'),
});
export type ConciergePinLogin = z.infer<typeof conciergePinLoginSchema>;

// -----------------------------------------------------------------------------
// Responses
// -----------------------------------------------------------------------------

/**
 * The refresh token is deliberately absent: it is set as an httpOnly cookie
 * and never exposed to JavaScript, so an XSS flaw cannot exfiltrate a
 * long-lived credential. The access token is short-lived and kept in memory.
 */
export const authSessionSchema = z.object({
  accessToken: z.string(),
  expiresInSeconds: z.number().int().positive(),
  principal: z.object({
    id: z.string().uuid(),
    type: principalTypeSchema,
    displayName: z.string(),
    role: adminRoleSchema.optional(),
    hotelId: z.string().uuid().optional(),
  }),
});
export type AuthSession = z.infer<typeof authSessionSchema>;

/** Returned when the password step succeeds and TOTP is still required. */
export const totpChallengeSchema = z.object({
  challengeToken: z.string(),
  expiresInSeconds: z.number().int().positive(),
});
export type TotpChallenge = z.infer<typeof totpChallengeSchema>;

/**
 * Acknowledges an OTP request without revealing whether the number is known.
 * Returning "unknown number" would turn this endpoint into a directory of
 * registered operators.
 */
export const otpRequestAckSchema = z.object({
  /** Always true, whatever the outcome. */
  accepted: z.literal(true),
  expiresInSeconds: z.number().int().positive(),
});
export type OtpRequestAck = z.infer<typeof otpRequestAckSchema>;
