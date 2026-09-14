import { describe, expect, it } from 'vitest';
import {
  emailSchema,
  operatorOtpRequestSchema,
  operatorOtpVerifySchema,
  phoneSchema,
} from './auth';
import {
  experienceDraftRefined,
  externalBlockSchema,
  noShowSchema,
  operatorRegistrationSchema,
} from './operator';

/**
 * The contracts are the only definition of what may cross the wire, so the
 * rules that protect an operator from their own typing are asserted here rather
 * than in each caller.
 */

describe('phone normalisation', () => {
  it.each([
    ['national form', '0612345678'],
    ['spaced national form', '06 12 34 56 78'],
    ['dotted national form', '06.12.34.56.78'],
    ['international form', '+212612345678'],
    ['spaced international form', '+212 612 345 678'],
    ['double-zero prefix', '00212612345678'],
  ])('normalises %s to E.164', (_label, input) => {
    // An operator types their number the way they know it. Rejecting the shape
    // a Moroccan operator actually uses, on the sign-in screen, with no
    // explanation, is how an onboarding is lost.
    expect(phoneSchema.parse(input)).toBe('+212612345678');
  });

  it('leaves an already-canonical number alone', () => {
    expect(phoneSchema.parse('+33612345678')).toBe('+33612345678');
  });

  it('rejects something that is not a phone number', () => {
    expect(() => phoneSchema.parse('pas-un-numero')).toThrow();
  });

  it('rejects a number that is too short to dial', () => {
    expect(() => phoneSchema.parse('+2126')).toThrow();
  });
});

describe('operator registration', () => {
  const valid = {
    legalName: 'Atlas Trek SARL',
    legalForm: 'SARL' as const,
    contactName: 'Youssef Alami',
    phone: '0612345678',
    email: 'contact@example.invalid',
    city: 'Marrakech',
  };

  it('accepts a registration without a baseline fill rate', () => {
    // An operator who does not know must be able to say so rather than invent a
    // figure that then reads as measured.
    expect(operatorRegistrationSchema.parse(valid).baselineFillRatePct).toBeUndefined();
  });

  it('keeps the baseline fill rate when declared', () => {
    // Captured now or never: once selling through the platform, there is no way
    // to recover what occupancy was before.
    const parsed = operatorRegistrationSchema.parse({ ...valid, baselineFillRatePct: 42.5 });

    expect(parsed.baselineFillRatePct).toBe(42.5);
  });

  it('rejects a fill rate above 100 percent', () => {
    expect(() =>
      operatorRegistrationSchema.parse({ ...valid, baselineFillRatePct: 140 }),
    ).toThrow();
  });

  it('normalises the phone on the way in', () => {
    expect(operatorRegistrationSchema.parse(valid).phone).toBe('+212612345678');
  });

  it('normalises the email the way sign-in will', () => {
    // The email is the sign-in identity. An operator who registers as
    // `Contact@…` and later types `contact@…` at the sign-in screen must reach
    // the same account, not a message saying no code was sent.
    const parsed = operatorRegistrationSchema.parse({
      ...valid,
      email: ' Contact@Example.INVALID ',
    });

    expect(parsed.email).toBe('contact@example.invalid');
  });
});

describe('email normalisation', () => {
  it.each([
    ['upper case', 'YOUSSEF@ATLAS-TREK.MA'],
    ['mixed case', 'Youssef@Atlas-Trek.ma'],
    ['surrounding whitespace', '  youssef@atlas-trek.ma\n'],
  ])('lower-cases and trims %s', (_label, input) => {
    expect(emailSchema.parse(input)).toBe('youssef@atlas-trek.ma');
  });

  it('rejects something that is not an address', () => {
    expect(() => emailSchema.parse('youssef.atlas-trek.ma')).toThrow();
  });

  it('is what both sign-in steps validate against', () => {
    expect(operatorOtpRequestSchema.parse({ email: 'A@B.CO' })).toEqual({ email: 'a@b.co' });
    expect(operatorOtpVerifySchema.parse({ email: 'A@B.CO', code: '123456' })).toEqual({
      email: 'a@b.co',
      code: '123456',
    });
  });
});

describe('experience draft', () => {
  const draft = {
    categoryId: '11111111-1111-4111-8111-111111111111',
    city: 'Marrakech',
    durationMinutes: 240,
    minPax: 2,
    maxPax: 12,
    requiresGuideLicense: true,
    languages: ['fr', 'en'],
    content: {
      lang: 'fr' as const,
      title: "Randonnée dans la vallée de l'Ourika",
      summary:
        "Une journée dans l'Atlas avec un guide local, déjeuner chez l'habitant et retour en fin d'après-midi.",
      description: 'x'.repeat(200),
    },
  };

  it('accepts a complete draft', () => {
    expect(experienceDraftRefined.parse(draft).minPax).toBe(2);
  });

  it('refuses a minimum above the maximum', () => {
    // A group cannot have a floor above its ceiling, and the operator must see
    // it on the step where they typed it.
    expect(() => experienceDraftRefined.parse({ ...draft, minPax: 20 })).toThrow();
  });

  it('refuses a summary too long to serve as a meta description', () => {
    const long = { ...draft, content: { ...draft.content, summary: 'x'.repeat(400) } };

    expect(() => experienceDraftRefined.parse(long)).toThrow();
  });

  it('requires at least one language', () => {
    expect(() => experienceDraftRefined.parse({ ...draft, languages: [] })).toThrow();
  });
});

describe('no-show', () => {
  it('requires a reason in the operator own words', () => {
    // A no-show withholds money from someone who paid; a one-word entry is not
    // an account of what happened.
    expect(() =>
      noShowSchema.parse({ bookingId: '11111111-1111-4111-8111-111111111111', reason: 'absent' }),
    ).toThrow();
  });

  it('accepts a stated reason', () => {
    const parsed = noShowSchema.parse({
      bookingId: '11111111-1111-4111-8111-111111111111',
      reason: 'Attendu 30 minutes au point de rendez-vous, joignable sur aucun numéro.',
    });

    expect(parsed.reason).toContain('30 minutes');
  });
});

describe('external block', () => {
  it('accepts releasing every externally sold seat', () => {
    // Zero is a legitimate correction: the operator sold none after all.
    const parsed = externalBlockSchema.parse({
      slotId: '11111111-1111-4111-8111-111111111111',
      seats: 0,
    });

    expect(parsed.seats).toBe(0);
  });

  it('refuses a negative seat count', () => {
    expect(() =>
      externalBlockSchema.parse({ slotId: '11111111-1111-4111-8111-111111111111', seats: -1 }),
    ).toThrow();
  });
});
