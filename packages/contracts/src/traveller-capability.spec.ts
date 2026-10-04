import { describe, expect, it } from 'vitest';
import { disputeOpenSchema, travellerIncidentReportSchema } from './disputes';
import { reviewSubmissionSchema } from './reviews';

/**
 * Every route a traveller reaches with their voucher needs the pair printed on
 * it — reference *and* six-digit code. The reference comes from a sequence, so
 * on its own it let anyone review, dispute or report against bookings that
 * were not theirs.
 */
describe('traveller routes require the voucher code', () => {
  const reference = 'ASL-2026-0001234-1';

  it('refuses a review without the code', () => {
    expect(
      reviewSubmissionSchema.safeParse({ bookingReference: reference, rating: 1 }).success,
    ).toBe(false);
    expect(
      reviewSubmissionSchema.safeParse({
        bookingReference: reference,
        shortCode: '123456',
        rating: 5,
      }).success,
    ).toBe(true);
  });

  it('refuses a dispute without the code', () => {
    const dispute = {
      bookingReference: reference,
      reason: 'NOT_AS_DESCRIBED',
      description: 'La sortie ne correspondait pas du tout à la description.',
    };

    expect(disputeOpenSchema.safeParse(dispute).success).toBe(false);
    expect(disputeOpenSchema.safeParse({ ...dispute, shortCode: '654321' }).success).toBe(true);
  });

  it('refuses a traveller incident without the booking and its code', () => {
    const incident = { severity: 'MAJOR', description: 'Le véhicule est tombé en panne.' };

    expect(travellerIncidentReportSchema.safeParse(incident).success).toBe(false);
    expect(
      travellerIncidentReportSchema.safeParse({
        ...incident,
        bookingReference: reference,
        shortCode: '000042',
      }).success,
    ).toBe(true);
  });

  it('accepts digits only, exactly six of them', () => {
    for (const shortCode of ['12345', '1234567', 'abcdef', 'dddddd']) {
      expect(
        reviewSubmissionSchema.safeParse({ bookingReference: reference, shortCode, rating: 4 })
          .success,
      ).toBe(false);
    }
  });
});
