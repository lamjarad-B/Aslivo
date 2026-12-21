import { z } from 'zod';
import { emailSchema, phoneSchema } from './auth';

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
  // The sign-in identity, normalised the same way sign-in normalises it.
  email: emailSchema,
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
// Compliance documents (EF-201)
// -----------------------------------------------------------------------------

/**
 * What a compliance document may be.
 *
 * Narrower than a photograph's list on purpose. A registre de commerce or an
 * insurance certificate arrives as a PDF or a phone photograph of a paper
 * document, and nothing else needs accepting — every additional format is one
 * more parser standing between an unverified upload and a reviewer's screen.
 */
export const DOCUMENT_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;

export const documentUploadUrlSchema = z.object({
  docType: documentTypeSchema,
  contentType: z.enum(DOCUMENT_MIME_TYPES),
});

export type DocumentUploadUrl = z.infer<typeof documentUploadUrlSchema>;

/**
 * Registering an uploaded document against the operator's file.
 *
 * `expiresAt` is what the nightly compliance sweep reads: when it passes, the
 * operator's experiences are withdrawn from sale without anyone intervening
 * (RG-101, RG-102). It is required for the documents that actually expire and
 * cannot be guessed from the file, so the operator states it — a wrong date
 * here delists a compliant operator, which is why the reviewer checks it
 * against the document itself before the status becomes VALID.
 */
export const documentRegistrationSchema = z.object({
  docType: documentTypeSchema,
  /** The storage key returned with the upload target. */
  storageKey: z.string().trim().min(1).max(500),
  issuedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  expiresAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export type DocumentRegistration = z.infer<typeof documentRegistrationSchema>;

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
  /**
   * The operator sells this departure privately (EF-110).
   *
   * Separate from having a PRIVATE pricing rule, and both are needed: this is
   * what an operator switches off for a season without deleting the price they
   * worked out, and a private rate with the flag off simply never sells.
   */
  privatisable: z.boolean().default(false),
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

/**
 * Everything on a draft is optional to change.
 *
 * The wizard saves on every step rather than at the end, because acceptance
 * criterion 1 gives an operator ten minutes and the one thing that guarantees
 * losing them is a form that discards work when the phone rings.
 */
export const experienceUpdateSchema = experienceBasicsSchema
  .partial()
  .extend({ content: experienceContentSchema.partial().optional() });

export type ExperienceUpdate = z.infer<typeof experienceUpdateSchema>;

/**
 * Pricing, as one rule and its tiers.
 *
 * A single rule per submission rather than a grid: an operator publishing their
 * first experience has one price. Seasons and resident rates are additional
 * rules, added later from the same route, and the exclusion constraint in the
 * database refuses two that overlap rather than resolving them ambiguously.
 */
export const priceTierSchema = z.object({
  minPax: z.number().int().min(1).max(100),
  maxPax: z.number().int().min(1).max(100),
  priceCents: z.number().int().nonnegative(),
});

export const pricingRuleSchema = z
  .object({
    pricingMode: z.enum(['PER_PERSON', 'PER_GROUP', 'TIERED']).default('PER_PERSON'),
    audience: z.enum(['STANDARD', 'RESIDENT_MA', 'PRIVATE']).default('STANDARD'),
    priority: z.number().int().min(0).max(1000).default(0),

    priceAdultCents: z.number().int().nonnegative(),
    priceChildCents: z.number().int().nonnegative().nullable().optional(),
    /** Null is not zero: null means children pay the adult rate. */
    priceInfantCents: z.number().int().nonnegative().nullable().optional(),
    priceGroupCents: z.number().int().nonnegative().nullable().optional(),

    validFrom: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    validTo: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),

    tiers: z.array(priceTierSchema).max(10).default([]),
  })
  .refine(
    (rule) =>
      rule.pricingMode !== 'PER_GROUP' ||
      (rule.priceGroupCents !== null && rule.priceGroupCents !== undefined),
    {
      message: 'Un tarif au groupe exige un prix de groupe',
      path: ['priceGroupCents'],
    },
  )
  // A private departure is bought whole, so it is priced whole. A per-person
  // private rate would be charged for the party's headcount while the booking
  // consumes every seat — the operator would sell a twelve-seat vehicle for
  // four fares and only notice at the payout.
  .refine((rule) => rule.audience !== 'PRIVATE' || rule.pricingMode === 'PER_GROUP', {
    message: 'Un tarif de privatisation se fixe au groupe',
    path: ['pricingMode'],
  })
  .refine((rule) => rule.pricingMode !== 'TIERED' || rule.tiers.length > 0, {
    message: 'Un tarif par palier exige au moins un palier',
    path: ['tiers'],
  });

export type PricingRuleInput = z.infer<typeof pricingRuleSchema>;

/**
 * A photograph the operator has uploaded, declared for review.
 *
 * The dimensions are sent by the client and **re-derived server-side** before
 * anything is trusted: the charter is only enforceable if the numbers it judges
 * are not the ones the uploader chose. What the client sends here is a claim,
 * and the API says whether it holds.
 */
export const mediaRegistrationSchema = z.object({
  /** The storage key returned by the upload, not an arbitrary URL. */
  storageKey: z.string().trim().min(1).max(400),
  width: z.number().int().min(1).max(20_000),
  height: z.number().int().min(1).max(20_000),
  fileSize: z.number().int().min(1),
  mimeType: z.string().trim().min(3).max(100),
  altFr: z.string().trim().min(3).max(200),
  altEn: z.string().trim().min(3).max(200).optional(),
  altEs: z.string().trim().min(3).max(200).optional(),
  position: z.number().int().min(0).max(50).default(0),
  /** Required attribution for a photograph the operator did not shoot themselves. */
  credit: z.string().trim().min(1).max(200).optional(),
});

export type MediaRegistration = z.infer<typeof mediaRegistrationSchema>;

/**
 * Departures, generated from a weekly pattern.
 *
 * A pattern rather than a list of dates: an operator running a tour every
 * Tuesday and Thursday for a season would otherwise enter sixty dates by hand,
 * which is most of the ten minutes criterion 1 allows for the whole listing.
 */
export const availabilityRuleSchema = z
  .object({
    /** ISO weekdays, 1 = Monday. */
    daysOfWeek: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    /** Local departure time in Africa/Casablanca, HH:MM. */
    startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Attendu HH:MM'),
    capacity: z.number().int().min(1).max(1000),
    validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** Minimum lead time before departure, in minutes. */
    cutoffMinutes: z.number().int().min(0).max(20_160).default(240),
  })
  .refine((rule) => rule.validFrom <= rule.validTo, {
    message: 'La fin de période ne peut pas précéder son début',
    path: ['validTo'],
  });

export type AvailabilityRuleInput = z.infer<typeof availabilityRuleSchema>;

/** A single extra departure, outside the pattern. */
export const singleSlotSchema = z.object({
  /** Local departure instant in Africa/Casablanca. */
  startsAt: z.string().datetime({ offset: true }),
  capacity: z.number().int().min(1).max(1000),
  /** Minimum lead time before departure, in minutes. */
  cutoffMinutes: z.number().int().min(0).max(20_160).default(240),
});

export type SingleSlotInput = z.infer<typeof singleSlotSchema>;

/** Admin decision on a submitted experience. RG-104: never automatic. */
export const reviewDecisionSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    /** Required on a rejection: an operator cannot fix "no". */
    reason: z.string().trim().min(10).max(1000).optional(),
    /**
     * The version the reviewer read, echoed back.
     *
     * An operator can withdraw a submission, change it and submit again while
     * a reviewer still has the first one open. Without this, the approval would
     * land on a text nobody read.
     */
    version: z.string().max(64).optional(),
  })
  .refine((body) => body.decision === 'APPROVE' || Boolean(body.reason), {
    message: 'Un refus doit être motivé',
    path: ['reason'],
  });

export type ReviewDecision = z.infer<typeof reviewDecisionSchema>;

// -----------------------------------------------------------------------------
// Roadsheet and check-in
// -----------------------------------------------------------------------------

export const scanRequestSchema = z
  .object({
    /** A full signed QR payload, or the six digits read from a printed voucher. */
    code: z.string().trim().min(4).max(400),
    method: z.enum(['QR', 'SHORT_CODE']),
    reference: z.string().trim().toUpperCase().max(64).optional(),
  })
  .refine((v) => v.method === 'QR' || (!!v.reference && /^\d{6}$/.test(v.code)), {
    message: 'Référence et code à six chiffres requis',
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
 * An operator calling off a whole departure — weather, a breakdown, an ill guide.
 *
 * The reason is sent to every traveller on it, so it is required and written by
 * the operator: "annulé" alone leaves a family wondering whether to rebook.
 */
export const departureCancellationSchema = z.object({
  reason: z.string().trim().min(10, 'Expliquez la raison aux voyageurs').max(500),
});
export type DepartureCancellationInput = z.infer<typeof departureCancellationSchema>;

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
