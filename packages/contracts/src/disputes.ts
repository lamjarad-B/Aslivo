import { z } from 'zod';

/**
 * Disputes and incidents.
 *
 * A dispute is opened against a booking, and the person opening it holds the
 * voucher reference — same capability as a review. Travellers have no account,
 * and asking someone to create one before they can complain is how complaints
 * become chargebacks instead.
 */

export const disputeReasonSchema = z.enum([
  'SERVICE_NOT_DELIVERED',
  'NOT_AS_DESCRIBED',
  'SAFETY',
  'OPERATOR_NO_SHOW',
  'CUSTOMER_NO_SHOW',
  'BILLING',
  'OTHER',
]);
export type DisputeReasonInput = z.infer<typeof disputeReasonSchema>;

const bookingReference = z
  .string()
  .trim()
  .min(8)
  .max(64)
  .regex(/^[A-Z0-9-]+$/i, 'Référence de bon attendue');

/**
 * The six-digit code printed beside the reference on the voucher.
 *
 * Required on every route a traveller reaches with their voucher. The
 * reference comes from a sequence so support can take it over the phone, which
 * means anyone can count through it: accepted alone, it let a stranger post a
 * one-star review on a competitor's departures or open disputes that freeze
 * their payouts. The pair is what the traveller was actually given.
 */
export const voucherShortCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Code à six chiffres attendu');

export const disputeOpenSchema = z.object({
  bookingReference,
  shortCode: voucherShortCodeSchema,
  reason: disputeReasonSchema,
  /**
   * Long enough to be investigable.
   *
   * A one-word claim cannot be ruled on: somebody has to ask what happened,
   * which costs a round trip and a day of the five-day target.
   */
  description: z.string().trim().min(20, 'Décrivez ce qui s’est passé').max(4000),
});
export type DisputeOpen = z.infer<typeof disputeOpenSchema>;

export const disputeMessageSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  /** Back-office only. Never returned to an operator or a traveller. */
  internal: z.boolean().optional(),
});
export type DisputeMessageInput = z.infer<typeof disputeMessageSchema>;

export const disputeEvidenceSchema = z.object({
  fileUrl: z.string().trim().min(1).max(2048),
  /** Proves the file examined is the file still served. */
  fileHashSha256: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{64}$/i, 'Empreinte SHA-256 attendue'),
  caption: z.string().trim().max(500).optional(),
});
export type DisputeEvidenceInput = z.infer<typeof disputeEvidenceSchema>;

export const disputeStatusChangeSchema = z.object({
  status: z.enum(['IN_REVIEW', 'AWAITING_EVIDENCE']),
});
export type DisputeStatusChange = z.infer<typeof disputeStatusChangeSchema>;

/**
 * A resolution moves money, so every field it needs is required rather than
 * defaulted. A refund amount that defaults to zero is a refund somebody meant
 * to enter and did not.
 */
export const disputeResolutionSchema = z.object({
  outcome: z.enum(['REFUND_FULL', 'REFUND_PARTIAL', 'NO_REFUND', 'GOODWILL', 'WITHDRAWN']),
  refundCents: z.number().int().min(0),
  note: z.string().trim().min(1, 'Expliquez la décision').max(2000),
});
export type DisputeResolution = z.infer<typeof disputeResolutionSchema>;

// -----------------------------------------------------------------------------
// Incidents (EF-187)
// -----------------------------------------------------------------------------

export const incidentReportSchema = z.object({
  bookingReference: bookingReference.optional(),
  slotId: z.string().uuid().optional(),
  severity: z.enum(['MINOR', 'MAJOR', 'CRITICAL']).default('MINOR'),
  description: z.string().trim().min(10, 'Décrivez l’incident').max(4000),
});
export type IncidentReport = z.infer<typeof incidentReportSchema>;

/**
 * A traveller's incident: always against their own booking, proved by the pair
 * on their voucher. An operator reports against a departure they run instead.
 */
export const travellerIncidentReportSchema = incidentReportSchema.extend({
  bookingReference,
  shortCode: voucherShortCodeSchema,
});
export type TravellerIncidentReport = z.infer<typeof travellerIncidentReportSchema>;
