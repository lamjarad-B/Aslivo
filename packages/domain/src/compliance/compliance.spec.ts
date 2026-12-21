import { describe, expect, it } from 'vitest';
import {
  alertLevelFor,
  daysUntil,
  evaluatePublication,
  isExpired,
  isSuperseded,
  mustUnpublish,
  type ComplianceDocument,
  type GuideLicence,
  type PublicationSubject,
} from './compliance';

/**
 * Time is injected everywhere, so expiry is asserted at exact boundaries rather
 * than only on the days a test happens to run.
 */
const NOW = new Date('2026-06-15T10:30:00Z');

const daysFromNow = (days: number): Date => new Date(Date.UTC(2026, 5, 15 + days, 8, 0, 0));

function validDocument(
  docType: ComplianceDocument['docType'],
  expiresInDays: number | null = 365,
): ComplianceDocument {
  return {
    id: `${docType}-doc`,
    docType,
    status: 'VALID',
    expiresAt: expiresInDays === null ? null : daysFromNow(expiresInDays),
  };
}

function activeGuide(licenceExpiresInDays: number): GuideLicence {
  return {
    id: 'guide-1',
    licenseExpiresAt: daysFromNow(licenceExpiresInDays),
    status: 'ACTIVE',
  };
}

/** A fully compliant, non-guided operator. */
function compliantSubject(overrides: Partial<PublicationSubject> = {}): PublicationSubject {
  return {
    requiresGuideLicense: false,
    documents: [validDocument('RCP_INSURANCE'), validDocument('RC')],
    guides: [],
    ...overrides,
  };
}

describe('daysUntil', () => {
  it('counts whole days regardless of the hour', () => {
    // The job runs at a fixed hour; a document expiring tomorrow morning must
    // not read as expiring today merely because the job runs late.
    expect(daysUntil(new Date('2026-06-16T00:01:00Z'), NOW)).toBe(1);
    expect(daysUntil(new Date('2026-06-16T23:59:00Z'), NOW)).toBe(1);
  });

  it('returns zero on the day of expiry, whatever the time', () => {
    expect(daysUntil(new Date('2026-06-15T00:00:00Z'), NOW)).toBe(0);
    expect(daysUntil(new Date('2026-06-15T23:59:00Z'), NOW)).toBe(0);
  });

  it('goes negative once the date has passed', () => {
    expect(daysUntil(new Date('2026-06-14T23:59:00Z'), NOW)).toBe(-1);
  });
});

describe('isExpired', () => {
  it('treats a document expiring today as still valid', () => {
    // Cover runs to the end of the day it expires; unpublishing at 00:01 would
    // take down an operator who is still insured.
    expect(isExpired(validDocument('RCP_INSURANCE', 0), NOW)).toBe(false);
  });

  it('treats yesterday as expired', () => {
    expect(isExpired(validDocument('RCP_INSURANCE', -1), NOW)).toBe(true);
  });

  it('treats a document with no expiry as never expiring', () => {
    expect(isExpired(validDocument('CIN', null), NOW)).toBe(false);
  });

  it('honours an explicit EXPIRED status even with a future date', () => {
    const revoked: ComplianceDocument = {
      id: 'revoked',
      docType: 'RCP_INSURANCE',
      status: 'EXPIRED',
      expiresAt: daysFromNow(200),
    };

    // An insurer can cancel a policy before its stated end date.
    expect(isExpired(revoked, NOW)).toBe(true);
  });
});

describe('alertLevelFor', () => {
  it.each([
    [31, null],
    [30, 'D30'],
    [8, 'D30'],
    [7, 'D7'],
    [1, 'D7'],
    [0, 'D0'],
    [-1, 'EXPIRED'],
  ])('at %i days out, reports %s', (days, expected) => {
    expect(alertLevelFor(validDocument('RCP_INSURANCE', days), NOW)).toBe(expected);
  });

  it('reports the most severe level reached, so a delayed job skips nothing', () => {
    // If the job has not run for a week, a document now five days out must
    // still raise D7 rather than being missed entirely.
    expect(alertLevelFor(validDocument('RCP_INSURANCE', 5), NOW)).toBe('D7');
  });

  it('is silent for a document with no expiry date', () => {
    expect(alertLevelFor(validDocument('CIN', null), NOW)).toBeNull();
  });

  it('is silent for a document that is not yet approved', () => {
    const pending: ComplianceDocument = {
      id: 'pending',
      docType: 'RCP_INSURANCE',
      status: 'PENDING',
      expiresAt: daysFromNow(3),
    };

    expect(alertLevelFor(pending, NOW)).toBeNull();
  });
});

describe('isSuperseded', () => {
  const old = { ...validDocument('RCP_INSURANCE', -1), id: 'old' };

  it('recognises a renewal already validated', () => {
    const renewed = { ...validDocument('RCP_INSURANCE', 365), id: 'new' };

    expect(isSuperseded(old, [old, renewed])).toBe(true);
    expect(isSuperseded(renewed, [old, renewed])).toBe(false);
  });

  it('ignores a renewal still pending and a document of another type', () => {
    const pending: ComplianceDocument = {
      ...validDocument('RCP_INSURANCE'),
      id: 'p',
      status: 'PENDING',
    };
    const other = { ...validDocument('RC', 365), id: 'rc' };

    expect(isSuperseded(old, [old, pending, other])).toBe(false);
  });
});

describe('evaluatePublication', () => {
  it('publishes a fully compliant operator', () => {
    expect(evaluatePublication(compliantSubject(), NOW)).toEqual({
      publishable: true,
      blockers: [],
    });
  });

  it('blocks when insurance is absent (RG-002)', () => {
    const subject = compliantSubject({ documents: [validDocument('RC')] });

    expect(evaluatePublication(subject, NOW).blockers).toContain('MISSING_INSURANCE');
  });

  it('blocks when insurance has expired', () => {
    const subject = compliantSubject({
      documents: [validDocument('RCP_INSURANCE', -1), validDocument('RC')],
    });

    expect(evaluatePublication(subject, NOW).blockers).toContain('EXPIRED_INSURANCE');
  });

  it('blocks when legal registration is missing (RG-001)', () => {
    const subject = compliantSubject({ documents: [validDocument('RCP_INSURANCE')] });

    expect(evaluatePublication(subject, NOW).blockers).toContain('MISSING_LEGAL_REGISTRATION');
  });

  it('accepts an auto-entrepreneur registration in place of a trade register', () => {
    const subject = compliantSubject({
      documents: [validDocument('RCP_INSURANCE'), validDocument('AUTO_ENTREPRENEUR')],
    });

    expect(evaluatePublication(subject, NOW).publishable).toBe(true);
  });

  it('blocks a guided experience with no guide (RG-003, loi 05-12)', () => {
    const subject = compliantSubject({ requiresGuideLicense: true, guides: [] });

    expect(evaluatePublication(subject, NOW).blockers).toContain('MISSING_GUIDE_LICENCE');
  });

  it('blocks a guided experience whose only licence has expired', () => {
    const subject = compliantSubject({
      requiresGuideLicense: true,
      guides: [activeGuide(-1)],
    });

    expect(evaluatePublication(subject, NOW).blockers).toContain('EXPIRED_GUIDE_LICENCE');
  });

  it('allows a guided experience when at least one licence is still valid', () => {
    const subject = compliantSubject({
      requiresGuideLicense: true,
      guides: [activeGuide(-5), activeGuide(90)],
    });

    expect(evaluatePublication(subject, NOW).publishable).toBe(true);
  });

  it('ignores a suspended guide even if the licence date is valid', () => {
    const subject = compliantSubject({
      requiresGuideLicense: true,
      guides: [{ id: 'g', licenseExpiresAt: daysFromNow(90), status: 'SUSPENDED' }],
    });

    expect(evaluatePublication(subject, NOW).blockers).toContain('MISSING_GUIDE_LICENCE');
  });

  it('does not require a guide licence for a non-guided experience', () => {
    expect(evaluatePublication(compliantSubject({ guides: [] }), NOW).publishable).toBe(true);
  });

  it('reports every blocker at once, not just the first', () => {
    // An operator should see everything to fix in one pass rather than
    // discovering problems one rejection at a time.
    const subject: PublicationSubject = {
      requiresGuideLicense: true,
      documents: [],
      guides: [],
    };

    expect(evaluatePublication(subject, NOW).blockers).toEqual([
      'MISSING_INSURANCE',
      'MISSING_LEGAL_REGISTRATION',
      'MISSING_GUIDE_LICENCE',
    ]);
  });
});

describe('mustUnpublish — acceptance criteria 7 and 8', () => {
  /**
   * Criterion 8: an experience whose insurance has expired is automatically
   * unpublished.
   */
  it('unpublishes when insurance expires', () => {
    const stillCovered = compliantSubject({
      documents: [validDocument('RCP_INSURANCE', 0), validDocument('RC')],
    });
    const lapsed = compliantSubject({
      documents: [validDocument('RCP_INSURANCE', -1), validDocument('RC')],
    });

    expect(mustUnpublish(stillCovered, NOW)).toBe(false);
    expect(mustUnpublish(lapsed, NOW)).toBe(true);
  });

  /**
   * Criterion 7: a guided experience whose licence has expired is
   * automatically unpublished.
   */
  it('unpublishes a guided experience when the licence expires', () => {
    const stillLicensed: PublicationSubject = {
      ...compliantSubject(),
      requiresGuideLicense: true,
      guides: [activeGuide(0)],
    };
    const lapsed: PublicationSubject = {
      ...compliantSubject(),
      requiresGuideLicense: true,
      guides: [activeGuide(-1)],
    };

    expect(mustUnpublish(stillLicensed, NOW)).toBe(false);
    expect(mustUnpublish(lapsed, NOW)).toBe(true);
  });

  it('is the exact inverse of publishability', () => {
    // Two implementations would eventually disagree, and the day they do is the
    // day an uninsured experience stays online.
    const subjects = [
      compliantSubject(),
      compliantSubject({ documents: [validDocument('RC')] }),
      { ...compliantSubject(), requiresGuideLicense: true, guides: [activeGuide(-1)] },
    ];

    for (const subject of subjects) {
      expect(mustUnpublish(subject, NOW)).toBe(!evaluatePublication(subject, NOW).publishable);
    }
  });
});
