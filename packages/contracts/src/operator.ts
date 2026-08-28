import { z } from 'zod';
import { phoneSchema } from './auth';

/**
 * The operator space.
 *
 * These schemas are the single definition of what the PRO client may send and
 * what it gets back. The client imports the inferred types, so a field renamed
 * here fails the client's typecheck rather than at runtime in front of an
 * operator standing at a departure point.
 *
 * Validation is deliberately strict on the things an operator gets wrong, and
 * permissive on the things they get right in their own way — a phone number
 * written six ways is a real cost; a description one character over a guessed
 * limit is not.
 */

export const legalFormSchema = z.enum(['SARL', 'SA', 'AUTO_ENTREPRENEUR', 'COOPERATIVE']);

export const documentTypeSchema = z.enum([
  'RC',
  'CIN',
  'GUIDE_LICENSE',
  'RCP_INSURANCE',
  'AUTO_ENTREPRENEUR',
  'VEHICLE_PERMIT',
  'RIB',
]);

// -----------------------------------------------------------------------------
// Registration
// -----------------------------------------------------------------------------

export const operatorRegistrationSchema = z.object({
  legalName: z.string().trim().min(2).max(200),
  legalForm: legalFormSchema,
  contactName: z.string().trim().min(2).max(120),
  phone: phoneSchema,
  email: z.string().trim().email().max(200),
  city: z.string().trim().min(2).max(100),

  /**
   * Fill rate before Aslivo, as the operator declares it.
   *
   * Captured at signup and nowhere else, because it cannot be reconstructed
   * afterwards: once an operator is selling through the platform there is no
   * way to recover what their occupancy was before. It is the baseline the
   * marketing indicator "+25% fill rate" is measured against, so a missing
   * value makes that number unprovable rather than merely imprecise.
   *
   * Optional, and explicitly so — an operator who does not know must be able to
   * say that rather than invent a figure that then reads as measured.
   */
  baselineFillRatePct: z.number().min(0).max(100).optional(),
});

export type OperatorRegistration = z.infer<typeof operatorRegistrationSchema>;

// -----------------------------------------------------------------------------
// Experience wizard — acceptance criterion 1: publishable in under ten minutes
// -----------------------------------------------------------------------------

/**
 * Step one: what it is.
 *
 * Kept to what an operator can answer without looking anything up. Everything
 * that needs a document, a price grid or a photo session comes later, so the
 * first screen is never the one they abandon.
 */
export const experienceBasicsSchema = z.object({
  categoryId: z.string().uuid(),
  city: z.string().trim().min(2).max(100),
  durationMinutes: z
    .number()
    .int()
    .min(15)
    .max(24 * 60),
  minPax: z.number().int().min(1).max(100),
  maxPax: z.number().int().min(1).max(100),
  requiresGuideLicense: z.boolean(),
  languages: z.array(z.string().length(2)).min(1),
});

export const experienceContentSchema = z.object({
  lang: z.enum(['fr', 'en', 'ar', 'es']),
  title: z.string().trim().min(10).max(120),
  /** Doubles as the meta description, which is why it is capped this tightly. */
  summary: z.string().trim().min(40).max(200),
  description: z.string().trim().min(120),
  highlights: z.array(z.string().trim().min(3).max(120)).max(8).optional(),
  included: z.array(z.string().trim().min(2).max(120)).max(15).optional(),
  notIncluded: z.array(z.string().trim().min(2).max(120)).max(15).optional(),
  toBring: z.array(z.string().trim().min(2).max(120)).max(10).optional(),
  meetingInstructions: z.string().trim().max(500).optional(),
});

export const experienceDraftSchema = experienceBasicsSchema.extend({
  content: experienceContentSchema,
});

export type ExperienceDraft = z.infer<typeof experienceDraftSchema>;

/**
 * A cross-field rule the schema alone cannot express: a group cannot have a
 * floor above its ceiling. Checked here so both the API and the wizard reject
 * it identically, and the operator sees it on the step where they typed it.
 */
export const experienceDraftRefined = experienceDraftSchema.refine(
  (draft) => draft.minPax <= draft.maxPax,
  { message: 'Le minimum de participants ne peut pas dépasser le maximum', path: ['minPax'] },
);

// -----------------------------------------------------------------------------
// Roadsheet and check-in
// -----------------------------------------------------------------------------

export const scanRequestSchema = z.object({
  /** A full signed QR payload, or the six digits read from a printed voucher. */
  code: z.string().trim().min(4).max(400),
  method: z.enum(['QR', 'SHORT_CODE']),
});

export type ScanRequest = z.infer<typeof scanRequestSchema>;

export const noShowSchema = z.object({
  bookingId: z.string().uuid(),
  /**
   * Required, and free text rather than a dropdown.
   *
   * A no-show withholds money from a customer who paid, so the operator must
   * state what happened in their own words. A list of canned reasons invites
   * clicking the first one.
   */
  reason: z.string().trim().min(10).max(500),
});

/**
 * Capacity the operator sold elsewhere.
 *
 * Declared rather than deduced: an operator who fills four of twelve seats at
 * their own desk has to be able to say so, or the platform oversells a
 * departure that is already half gone.
 */
export const externalBlockSchema = z.object({
  slotId: z.string().uuid(),
  seats: z.number().int().min(0).max(1000),
  note: z.string().trim().max(200).optional(),
});

export type ExternalBlock = z.infer<typeof externalBlockSchema>;
