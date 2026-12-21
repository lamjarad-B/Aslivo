/**
 * Compliance rules for operators and their experiences.
 *
 * These are regulatory obligations, not product features. Loi 05-12 governs the
 * guide profession, and an experience running without valid professional
 * liability insurance exposes the customer, the operator and the platform.
 *
 * Everything here is a pure function of (documents, clock). Time is injected
 * rather than read from the system, so expiry behaviour is testable at exact
 * boundaries instead of only on the days it happens to be true.
 */

export type DocumentType =
  'RC' | 'CIN' | 'GUIDE_LICENSE' | 'RCP_INSURANCE' | 'AUTO_ENTREPRENEUR' | 'VEHICLE_PERMIT' | 'RIB';

export type DocumentStatus = 'PENDING' | 'VALID' | 'EXPIRED' | 'REJECTED';

export type AlertLevel = 'D30' | 'D7' | 'D0' | 'EXPIRED';

export interface ComplianceDocument {
  id: string;
  docType: DocumentType;
  status: DocumentStatus;
  /** Null for documents that do not expire, such as a national identity card. */
  expiresAt: Date | null;
}

export interface GuideLicence {
  id: string;
  licenseExpiresAt: Date;
  status: 'ACTIVE' | 'SUSPENDED';
}

/** Alert thresholds, in days before expiry. */
export const ALERT_THRESHOLDS: ReadonlyArray<{ level: AlertLevel; daysBefore: number }> = [
  { level: 'D30', daysBefore: 30 },
  { level: 'D7', daysBefore: 7 },
  { level: 'D0', daysBefore: 0 },
];

const MS_PER_DAY = 86_400_000;

/**
 * Whole days from `now` until `date`.
 *
 * Compared at UTC midnight rather than by elapsed milliseconds: an operator
 * whose insurance expires "today" must read as day 0 whatever the hour, and a
 * document expiring tomorrow morning must not be reported as expiring today
 * merely because the job runs at 23:00.
 */
export function daysUntil(date: Date, now: Date): number {
  const startOfDay = (value: Date): number =>
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());

  return Math.round((startOfDay(date) - startOfDay(now)) / MS_PER_DAY);
}

export function isExpired(document: ComplianceDocument, now: Date): boolean {
  if (document.status === 'EXPIRED') return true;
  if (!document.expiresAt) return false;

  return daysUntil(document.expiresAt, now) < 0;
}

/**
 * The alert level a document has reached, or null if it is not yet due.
 *
 * Returns the *most severe* level reached, so a job that has not run for a week
 * still raises D7 rather than silently skipping it.
 */
export function alertLevelFor(document: ComplianceDocument, now: Date): AlertLevel | null {
  if (!document.expiresAt || document.status !== 'VALID') return null;

  const days = daysUntil(document.expiresAt, now);

  if (days < 0) return 'EXPIRED';

  // Most severe first. Scanning in declaration order would match D30 for a
  // document expiring tomorrow, and the operator would be told they have a
  // month.
  const bySeverity = [...ALERT_THRESHOLDS].sort((a, b) => a.daysBefore - b.daysBefore);

  for (const { level, daysBefore } of bySeverity) {
    if (days <= daysBefore) return level;
  }

  return null;
}

/**
 * Whether a more recent valid document of the same type already replaces this
 * one: a renewal uploaded and validated before the old one lapsed. Telling the
 * operator to "upload the renewed document" again is a warning they learn to
 * ignore.
 */
export function isSuperseded(
  document: ComplianceDocument,
  documents: ComplianceDocument[],
): boolean {
  if (!document.expiresAt) return false;
  const expiresAt = document.expiresAt.getTime();

  return documents.some(
    (other) =>
      other.id !== document.id &&
      other.docType === document.docType &&
      other.status === 'VALID' &&
      (!other.expiresAt || other.expiresAt.getTime() > expiresAt),
  );
}

/**
 * The guiding licences an operator's own file proves.
 *
 * The professional card reaches the platform as a document: uploaded by the
 * operator, dated and validated by a reviewer. One still PENDING proves
 * nothing, so it is absent here; one marked EXPIRED is kept with a date in the
 * past, so the operator reads "expired" rather than "missing".
 */
export function guideLicencesFromDocuments(documents: ComplianceDocument[]): GuideLicence[] {
  return documents
    .filter(
      (document) =>
        document.docType === 'GUIDE_LICENSE' &&
        (document.status === 'VALID' || document.status === 'EXPIRED'),
    )
    .map((document) => ({
      id: document.id,
      licenseExpiresAt:
        document.status === 'EXPIRED'
          ? new Date(0)
          : (document.expiresAt ?? new Date('9999-12-31T00:00:00Z')),
      status: 'ACTIVE' as const,
    }));
}

// -----------------------------------------------------------------------------
// Publication rules
// -----------------------------------------------------------------------------

export interface PublicationSubject {
  /** True when the experience involves guiding, per loi 05-12. */
  requiresGuideLicense: boolean;
  documents: ComplianceDocument[];
  guides: GuideLicence[];
}

export type PublicationBlocker =
  | 'MISSING_INSURANCE'
  | 'EXPIRED_INSURANCE'
  | 'MISSING_GUIDE_LICENCE'
  | 'EXPIRED_GUIDE_LICENCE'
  | 'MISSING_LEGAL_REGISTRATION';

export interface PublicationVerdict {
  publishable: boolean;
  blockers: PublicationBlocker[];
}

function validOf(
  documents: ComplianceDocument[],
  docType: DocumentType,
  now: Date,
): ComplianceDocument | undefined {
  return documents.find(
    (document) =>
      document.docType === docType && document.status === 'VALID' && !isExpired(document, now),
  );
}

function anyOf(documents: ComplianceDocument[], docType: DocumentType): boolean {
  return documents.some((document) => document.docType === docType);
}

/**
 * Decides whether an experience may be published or must stay published.
 *
 * Every blocker is returned rather than only the first, so an operator sees
 * everything they must fix in one pass instead of discovering problems one
 * rejection at a time.
 *
 * The same function answers both "may this be published" and "must this be
 * unpublished": using two implementations would let them drift, and the day
 * they disagree is the day an uninsured experience stays online.
 */
export function evaluatePublication(subject: PublicationSubject, now: Date): PublicationVerdict {
  const blockers: PublicationBlocker[] = [];

  // RG-002: no experience is published without valid professional liability
  // insurance. Applies to every experience, guided or not.
  if (!anyOf(subject.documents, 'RCP_INSURANCE')) {
    blockers.push('MISSING_INSURANCE');
  } else if (!validOf(subject.documents, 'RCP_INSURANCE', now)) {
    blockers.push('EXPIRED_INSURANCE');
  }

  // RG-001: legal existence, as a company or as an auto-entrepreneur.
  const hasLegalRegistration =
    validOf(subject.documents, 'RC', now) ?? validOf(subject.documents, 'AUTO_ENTREPRENEUR', now);
  if (!hasLegalRegistration) {
    blockers.push('MISSING_LEGAL_REGISTRATION');
  }

  // RG-003: guiding requires a valid professional card under loi 05-12.
  if (subject.requiresGuideLicense) {
    const activeGuides = subject.guides.filter((guide) => guide.status === 'ACTIVE');

    if (activeGuides.length === 0) {
      blockers.push('MISSING_GUIDE_LICENCE');
    } else if (!activeGuides.some((guide) => daysUntil(guide.licenseExpiresAt, now) >= 0)) {
      blockers.push('EXPIRED_GUIDE_LICENCE');
    }
  }

  return { publishable: blockers.length === 0, blockers };
}

/**
 * Whether a currently published experience must be taken down.
 *
 * Deliberately the exact inverse of publishability, with no softer threshold:
 * a rule that permits staying online under conditions that would block
 * publication is a rule that lets non-compliant listings persist.
 */
export function mustUnpublish(subject: PublicationSubject, now: Date): boolean {
  return !evaluatePublication(subject, now).publishable;
}
