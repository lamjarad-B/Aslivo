import { z } from 'zod';
import { voucherShortCodeSchema } from './disputes';

/**
 * Reviews.
 *
 * A traveller has no account — that is the whole point of the booking funnel —
 * so the thing they hold is the voucher reference. It is the capability: it
 * arrived by email and WhatsApp, it is on the PDF, and it identifies exactly one
 * booking. Asking someone to create an account to review the trip they already
 * took is how a review system ends up with no reviews.
 */

const mark = z
  .number()
  .int('Une note est un entier')
  .min(1, 'La note minimale est 1')
  .max(5, 'La note maximale est 5');

export const detailedRatingsSchema = z.object({
  valueForMoney: mark,
  guide: mark,
  organisation: mark,
  accuracy: mark,
});
export type DetailedRatingsInput = z.infer<typeof detailedRatingsSchema>;

export const reviewSubmissionSchema = z.object({
  /** The voucher reference, e.g. `ASL-2026-0001234-1`. */
  bookingReference: z
    .string()
    .trim()
    .min(8)
    .max(64)
    .regex(/^[A-Z0-9-]+$/i, 'Référence de bon attendue'),

  /** The six-digit code beside it on the voucher: the reference alone is countable. */
  shortCode: voucherShortCodeSchema,

  rating: mark,

  /**
   * Optional as a group: a traveller who gives an overall mark and stops has
   * still said something useful, and four extra required fields is where people
   * abandon the form.
   */
  detailed: detailedRatingsSchema.optional(),

  title: z.string().trim().max(120).optional(),
  /**
   * Capped well above what anyone writes. The limit exists so a single
   * submission cannot fill a page, not to cut anybody short.
   */
  body: z.string().trim().max(4000).optional(),
});
export type ReviewSubmission = z.infer<typeof reviewSubmissionSchema>;

/**
 * A report, from anyone who can see the review.
 *
 * The reason is required. A report with no stated problem cannot be moderated —
 * someone would have to guess what offended, and would usually guess wrong.
 */
export const reviewReportSchema = z.object({
  reason: z.string().trim().min(10, 'Décrivez le problème en quelques mots').max(1000),
});
export type ReviewReport = z.infer<typeof reviewReportSchema>;

/** EF-252. One reply, from the operator whose experience it concerns. */
export const reviewReplySchema = z.object({
  reply: z.string().trim().min(1).max(2000),
});
export type ReviewReply = z.infer<typeof reviewReplySchema>;

/**
 * EF-301. `reason` is required on a rejection and refused by the database
 * otherwise — refusing someone's account of their own day out is a real act,
 * and one that cannot be explained afterwards should not be taken.
 */
export const reviewModerationSchema = z
  .object({
    action: z.enum(['UPHOLD', 'REJECT']),
    reason: z.string().trim().max(1000).optional(),
  })
  .refine((value) => value.action !== 'REJECT' || Boolean(value.reason?.trim()), {
    path: ['reason'],
    message: 'Un motif est obligatoire pour refuser un avis.',
  });
export type ReviewModeration = z.infer<typeof reviewModerationSchema>;
