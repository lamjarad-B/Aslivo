import { sql } from 'drizzle-orm';
import {
  checkMediaSet,
  evaluatePublication,
  guideLicencesFromDocuments,
  type ComplianceDocument,
  type GuideLicence,
} from '@aslivo/domain';
import { ApiException } from '../common';
import type { Db } from '../database/database.module';

/**
 * What stands between a listing and the catalogue.
 *
 * One reading of an operator's file, used by the decision that publishes and by
 * the nightly sweep that withdraws. They disagreed until now — the publication
 * path read nothing at all, and the sweep looked for guides in a table no screen
 * writes to — so a guided listing was approved in the afternoon and withdrawn
 * that same night.
 */

type Executor = Pick<Db, 'execute'>;

export type PhotoOrientation = 'PORTRAIT' | 'LANDSCAPE' | 'SQUARE';

/**
 * What each blocker means to the person who has to fix it.
 *
 * In French because the recipient is a Moroccan operator, and naming the exact
 * document is the difference between a message they can act on this morning and
 * one that sends them to support.
 */
const BLOCKER_LABELS: Record<string, string> = {
  MISSING_INSURANCE: 'attestation d’assurance responsabilité civile professionnelle manquante',
  EXPIRED_INSURANCE: 'attestation d’assurance responsabilité civile professionnelle expirée',
  MISSING_LEGAL_REGISTRATION: 'registre de commerce manquant ou non validé',
  MISSING_GUIDE_LICENCE: 'agrément de guide manquant ou non validé',
  EXPIRED_GUIDE_LICENCE: 'agrément de guide expiré',
  OPERATOR_NOT_VERIFIED: 'compte opérateur non vérifié ou suspendu',
  NOT_ENOUGH_PHOTOS: 'moins de cinq photos approuvées',
  NO_PORTRAIT_PHOTO: 'aucune photo verticale approuvée',
  NOT_ENOUGH_LANDSCAPE_PHOTOS: 'moins de deux photos horizontales approuvées',
};

export function describeBlocker(blocker: string): string {
  return BLOCKER_LABELS[blocker] ?? blocker;
}

export function describeBlockers(blockers: readonly string[]): string {
  return blockers.map(describeBlocker).join(', ');
}

/** The SQL that names a photograph's orientation, the way the charter counts it. */
export const MEDIA_ORIENTATION = sql`
  CASE WHEN m.is_portrait THEN 'PORTRAIT'
       WHEN m.width IS NOT NULL AND m.width = m.height THEN 'SQUARE'
       ELSE 'LANDSCAPE' END`;

export async function loadComplianceFile(
  db: Executor,
  operatorId: string,
): Promise<{ documents: ComplianceDocument[]; guides: GuideLicence[] }> {
  const documentRows = await db.execute<{
    id: string;
    doc_type: ComplianceDocument['docType'];
    status: ComplianceDocument['status'];
    expires_at: string | null;
  }>(sql`
    SELECT id, doc_type::text AS doc_type, status::text AS status, expires_at::text AS expires_at
    FROM operator_documents WHERE operator_id = ${operatorId}
  `);

  const documents = documentRows.map((row) => ({
    id: row.id,
    docType: row.doc_type,
    status: row.status,
    expiresAt: row.expires_at ? new Date(row.expires_at) : null,
  }));

  return {
    documents,
    guides: guideLicencesFromDocuments(documents),
  };
}

/** Everything that keeps this listing off sale, or an empty list. */
export async function publicationBlockers(
  db: Executor,
  experienceId: string,
  now: Date = new Date(),
): Promise<string[]> {
  // FOR SHARE on the operator: a suspension committing between this read and
  // the publication would otherwise pause every listing but this one.
  const [subject] = await db.execute<{
    operator_id: string;
    operator_status: string;
    requires_guide_license: boolean;
  }>(sql`
    SELECT o.id AS operator_id, CASE WHEN o.deleted_at IS NULL THEN o.status::text ELSE 'OFFBOARDED' END AS operator_status, e.requires_guide_license
    FROM experiences e JOIN operators o ON o.id = e.operator_id
    WHERE e.id = ${experienceId}
    FOR SHARE OF o
  `);

  if (!subject) throw ApiException.notFound('Experience');

  const { documents, guides } = await loadComplianceFile(db, subject.operator_id);
  const verdict = evaluatePublication(
    { requiresGuideLicense: subject.requires_guide_license, documents, guides },
    now,
  );

  const photos = await db.execute<{ orientation: PhotoOrientation }>(sql`
    SELECT ${MEDIA_ORIENTATION} AS orientation
    FROM experience_media m
    WHERE m.experience_id = ${experienceId} AND m.type = 'PHOTO' AND m.review_status = 'APPROVED'
  `);

  return [
    ...(subject.operator_status === 'VERIFIED' ? [] : ['OPERATOR_NOT_VERIFIED']),
    ...verdict.blockers,
    ...checkMediaSet([...photos]).shortfalls,
  ];
}
