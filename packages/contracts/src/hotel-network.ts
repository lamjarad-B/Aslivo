import { z } from 'zod';

/**
 * The extended hotel network: widget, dashboard, house selection, pre-arrival.
 */

// -----------------------------------------------------------------------------
// Widget (EF-239)
// -----------------------------------------------------------------------------

export const widgetSettingsSchema = z.object({
  enabled: z.boolean(),
  /**
   * Exact origins, scheme included. No wildcards.
   *
   * `*.riad.ma` includes whatever subdomain the hosting provider hands to the
   * next customer, and an establishment that cannot name its own domains has
   * not decided where its widget runs.
   */
  origins: z.array(z.string().trim().min(8).max(255)).max(10),
  theme: z
    .object({
      primaryColour: z
        .string()
        .regex(/^#[0-9a-f]{6}$/i, 'Couleur hexadécimale attendue')
        .optional(),
      logoUrl: z.string().trim().max(2048).optional(),
      locale: z.enum(['fr', 'en', 'es']).optional(),
    })
    .default({}),
});
export type WidgetSettings = z.infer<typeof widgetSettingsSchema>;

export const widgetSearchSchema = z.object({
  /** Days ahead, from today in Moroccan time. */
  horizonDays: z.coerce.number().int().min(1).max(60).default(14),
  pax: z.coerce.number().int().min(1).max(30).default(2),
});
export type WidgetSearch = z.infer<typeof widgetSearchSchema>;

// -----------------------------------------------------------------------------
// House selection (EF-238)
// -----------------------------------------------------------------------------

export const hotelSelectionSchema = z.object({
  experienceId: z.string().uuid(),
  sortOrder: z.number().int().min(0).max(999).default(0),
  note: z.string().trim().max(500).optional(),
});
export type HotelSelectionInput = z.infer<typeof hotelSelectionSchema>;

// -----------------------------------------------------------------------------
// Establishment dashboard (EF-237)
// -----------------------------------------------------------------------------

export const dashboardMonthSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Un mois AAAA-MM est attendu'),
});
export type DashboardMonth = z.infer<typeof dashboardMonthSchema>;

// -----------------------------------------------------------------------------
// Pre-arrival message (EF-240)
// -----------------------------------------------------------------------------

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Une date AAAA-MM-JJ est attendue');

/**
 * An arrival list.
 *
 * The consent basis and its reference are required and cannot be defaulted.
 * These are people with no relationship to the platform who have not been asked
 * anything, and an import that cannot say why they may be contacted is not one
 * anybody should be able to run by accident.
 */
export const prearrivalImportSchema = z.object({
  consentBasis: z.enum(['HOTEL_BOOKING_CONSENT', 'LEGITIMATE_INTEREST', 'GUEST_REQUEST']),
  consentReference: z.string().trim().min(4, 'Référencez l’accord ou l’analyse invoquée').max(255),

  guests: z
    .array(
      z
        .object({
          fullName: z.string().trim().min(2).max(160),
          phone: z.string().trim().max(20).optional(),
          email: z.string().trim().email().max(255).optional(),
          language: z.enum(['fr', 'en', 'es', 'ar']).default('fr'),
          arrivalDate: isoDate,
          departureDate: isoDate.optional(),
        })
        .refine((guest) => Boolean(guest.phone ?? guest.email), {
          path: ['phone'],
          message: 'Un téléphone ou un courriel est nécessaire pour joindre la personne.',
        }),
    )
    .min(1)
    .max(2000),
});
export type PrearrivalImport = z.infer<typeof prearrivalImportSchema>;

/** A guest declining further messages, from the link in the message itself. */
export const prearrivalOptOutSchema = z.object({
  token: z.string().trim().min(16).max(255),
});
export type PrearrivalOptOut = z.infer<typeof prearrivalOptOutSchema>;
