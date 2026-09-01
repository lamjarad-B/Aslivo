import { z } from 'zod';

/**
 * Shared resources, surcharges, promotions and date changes.
 *
 * The operator-facing half is a fleet and a roster; the traveller-facing half
 * is a code and a new date. They share a file because they share a phase, not
 * because they share a concern.
 */

// -----------------------------------------------------------------------------
// Resources (EF-127, EF-128)
// -----------------------------------------------------------------------------

export const resourceKindSchema = z.enum(['GUIDE', 'VEHICLE', 'VENUE', 'EQUIPMENT']);

export const resourceCreateSchema = z.object({
  kind: resourceKindSchema,
  name: z.string().trim().min(2).max(120),
  /**
   * How many exist and can run at once.
   *
   * Three interchangeable guides are one resource of capacity three, not three
   * resources — otherwise the operator names a guide months ahead and
   * reshuffles everything the first time one is ill.
   */
  capacity: z.number().int().min(1).max(500).default(1),
  seats: z.number().int().min(1).max(500).optional(),
});
export type ResourceCreate = z.infer<typeof resourceCreateSchema>;

export const resourceAssignmentSchema = z.object({
  experienceId: z.string().uuid(),
  /** Units taken per departure, never per passenger. */
  units: z.number().int().min(1).max(50).default(1),
});
export type ResourceAssignment = z.infer<typeof resourceAssignmentSchema>;

// -----------------------------------------------------------------------------
// Date surcharges (EF-110)
// -----------------------------------------------------------------------------

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Une date AAAA-MM-JJ est attendue');

export const surchargeCreateSchema = z
  .object({
    experienceId: z.string().uuid(),
    label: z.string().trim().min(2).max(120),
    validFrom: isoDate,
    validTo: isoDate,
    rateBps: z.number().int().min(1).max(10_000).optional(),
    amountCents: z.number().int().min(1).optional(),
  })
  .refine((value) => (value.rateBps === undefined) !== (value.amountCents === undefined), {
    path: ['rateBps'],
    // Both has no defined value; neither is a row that does nothing but will
    // still be read by whatever query trusts it.
    message: 'Indiquez soit un taux, soit un montant — jamais les deux.',
  })
  .refine((value) => value.validFrom <= value.validTo, {
    path: ['validTo'],
    message: 'La fin de période ne peut pas précéder son début.',
  });
export type SurchargeCreate = z.infer<typeof surchargeCreateSchema>;

// -----------------------------------------------------------------------------
// Promotions (EF-168, EF-303)
// -----------------------------------------------------------------------------

export const promotionCreateSchema = z
  .object({
    /** Normalised to upper case; the database refuses anything else. */
    code: z
      .string()
      .trim()
      .min(3)
      .max(32)
      .regex(/^[A-Z0-9-]+$/i, 'Lettres, chiffres et tirets uniquement')
      .transform((value) => value.toUpperCase()),
    label: z.string().trim().min(2).max(160),

    rateBps: z.number().int().min(1).max(10_000).optional(),
    amountCents: z.number().int().min(1).optional(),

    validFrom: z.string().datetime().optional(),
    validTo: z.string().datetime().optional(),

    maxRedemptions: z.number().int().min(1).optional(),
    minOrderCents: z.number().int().min(0).optional(),
    experienceId: z.string().uuid().optional(),

    funding: z.enum(['PLATFORM', 'OPERATOR', 'SHARED']).default('PLATFORM'),
    operatorFundedBps: z.number().int().min(0).max(10_000).default(0),
  })
  .refine((value) => (value.rateBps === undefined) !== (value.amountCents === undefined), {
    path: ['rateBps'],
    message: 'Indiquez soit un taux, soit un montant — jamais les deux.',
  })
  .refine(
    (value) =>
      value.funding === 'SHARED' ? value.operatorFundedBps > 0 : value.operatorFundedBps === 0,
    {
      path: ['operatorFundedBps'],
      // An operator share on a platform-funded campaign is a contradiction that
      // would sit in the table waiting for a query to trust it.
      message: 'Une part opérateur n’a de sens que sur une campagne cofinancée.',
    },
  );
export type PromotionCreate = z.infer<typeof promotionCreateSchema>;

/** What a traveller sends to see whether a code applies, before committing. */
export const promotionQuoteSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(32)
    .transform((value) => value.toUpperCase()),
  experienceId: z.string().uuid(),
  grossAmountCents: z.number().int().min(1),
});
export type PromotionQuote = z.infer<typeof promotionQuoteSchema>;

// -----------------------------------------------------------------------------
// Date change (EF-167)
// -----------------------------------------------------------------------------

export const rescheduleSchema = z.object({
  /** The voucher reference — half of the capability a traveller actually holds. */
  bookingReference: z
    .string()
    .trim()
    .min(8)
    .max(64)
    .regex(/^[A-Z0-9-]+$/i, 'Référence de bon attendue'),
  /**
   * The six digits printed beside it, and the reason this endpoint is safe to
   * leave public.
   *
   * A reference comes from a sequence — support has to be able to take one over
   * the phone — so anybody holding one can count to the next. On its own it
   * authorises nothing: the pair is what reaches a traveller by email and on
   * their voucher, and it is the same pair the voucher endpoint demands to show
   * a name and a meeting point. Without it, a stranger could walk the sequence
   * and move an operator's week onto whatever dates they liked.
   */
  shortCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Code à six chiffres attendu'),
  targetSlotId: z.string().uuid(),
});
export type RescheduleInput = z.infer<typeof rescheduleSchema>;
