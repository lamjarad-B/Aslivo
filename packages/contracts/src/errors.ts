import { z } from 'zod';

/**
 * One error shape for the whole API.
 *
 * Clients — the traveller site, three internal SPAs, and later the widget —
 * must be able to handle failures uniformly. An API that returns three
 * different error shapes forces every caller to guess.
 *
 * Deliberately absent: stack traces, SQL fragments, internal identifiers.
 * An error message is read by an attacker as readily as by a developer; the
 * detail belongs in the logs, correlated by `correlationId`.
 */

export const ERROR_CODES = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  /** Seats no longer available — the booking funnel's expected failure. */
  CAPACITY_UNAVAILABLE: 'CAPACITY_UNAVAILABLE',
  IDEMPOTENCY_KEY_REQUIRED: 'IDEMPOTENCY_KEY_REQUIRED',
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
  RATE_LIMITED: 'RATE_LIMITED',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  /** A dispute cannot be opened, or a resolution is incoherent. */
  DISPUTE_NOT_ALLOWED: 'DISPUTE_NOT_ALLOWED',
  /** A date change or a promotional code was refused for a stated reason. */
  CHANGE_NOT_ALLOWED: 'CHANGE_NOT_ALLOWED',
  /**
   * The booking exists but cannot be reviewed — most often because the guide
   * has not scanned the traveller in yet (EF-250). Its own code because the
   * client shows a different screen for it: this is a "not yet", not a refusal.
   */
  REVIEW_NOT_ALLOWED: 'REVIEW_NOT_ALLOWED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** One field-level validation problem. */
export const fieldErrorSchema = z.object({
  path: z.string(),
  message: z.string(),
});

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(Object.values(ERROR_CODES) as [ErrorCode, ...ErrorCode[]]),
    /** Safe to display; never contains internal detail. */
    message: z.string(),
    /** Present only for VALIDATION_FAILED. */
    fields: z.array(fieldErrorSchema).optional(),
    /** Ties the response to the server logs for this exact request. */
    correlationId: z.string(),
  }),
});

export type ApiError = z.infer<typeof apiErrorSchema>;
export type FieldError = z.infer<typeof fieldErrorSchema>;

/** HTTP status for each code, so mapping is decided once rather than per route. */
export const ERROR_STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  CAPACITY_UNAVAILABLE: 409,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  IDEMPOTENCY_KEY_REUSED: 409,
  RATE_LIMITED: 429,
  PAYMENT_FAILED: 402,
  DISPUTE_NOT_ALLOWED: 409,
  CHANGE_NOT_ALLOWED: 409,
  // 409 rather than 403: nothing is forbidden to this caller, the booking is
  // simply not yet in a state that admits a review.
  REVIEW_NOT_ALLOWED: 409,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
};
