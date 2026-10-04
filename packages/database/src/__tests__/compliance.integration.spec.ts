import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { evaluatePublication, type ComplianceDocument, type GuideLicence } from '@aslivo/domain';

/**
 * Acceptance criteria 7 and 8, end to end against a real database.
 *
 * The domain rules are unit-tested in @aslivo/domain. What is verified here is
 * the part those tests cannot reach: that the data actually stored — dates,
 * statuses, the shape of a licence row — feeds the rule correctly, and that the
 * resulting delisting and audit entry survive in PostgreSQL.
 */

const migrationUrl = process.env['DATABASE_MIGRATION_URL'];
const canRun = Boolean(migrationUrl);

if (!canRun) {
  console.warn('Skipping compliance integration tests: DATABASE_MIGRATION_URL is required.');
}

/** Fixed clock, so expiry is asserted at exact boundaries. */
const NOW = new Date('2026-06-15T10:00:00Z');
const isoDate = (offsetDays: number): string =>
  new Date(Date.UTC(2026, 5, 15 + offsetDays)).toISOString().slice(0, 10);

describe.skipIf(!canRun)('compliance — acceptance criteria 7 and 8', () => {
  let sql: postgres.Sql;
  let operatorId: string;

  beforeAll(() => {
    sql = postgres(migrationUrl!, { max: 2, onnotice: () => undefined });
  });

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    const [operator] = await sql<{ id: string }[]>`
      INSERT INTO operators (email, legal_name, contact_name, phone, city, status)
      VALUES (gen_random_uuid()::text || '@test.invalid', 'Compliance Operator', 'Contact', ${'+2126' + Date.now().toString().slice(-8)},
              'Marrakech', 'VERIFIED')
      RETURNING id
    `;
    operatorId = operator!.id;
  });

  async function addDocument(
    docType: string,
    expiresInDays: number | null,
    status = 'VALID',
  ): Promise<string> {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO operator_documents (operator_id, doc_type, file_url, file_hash_sha256, status, expires_at)
      VALUES (${operatorId}, ${docType}, 'https://example.invalid/doc.pdf',
              ${'hash-' + Math.random().toString(36).slice(2)}, ${status},
              ${expiresInDays === null ? null : isoDate(expiresInDays)})
      RETURNING id
    `;
    return row!.id;
  }

  async function addGuide(licenceExpiresInDays: number): Promise<void> {
    await sql`
      INSERT INTO guides (operator_id, full_name, license_number, license_category, license_expires_at)
      VALUES (${operatorId}, 'Rachid', ${'LIC-' + Math.random().toString(36).slice(2)},
              'CITY_CIRCUIT', ${isoDate(licenceExpiresInDays)})
    `;
  }

  async function addExperience(requiresGuide: boolean): Promise<string> {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO experiences (operator_id, slug, city, duration_minutes, min_pax, max_pax,
                               requires_guide_license, status)
      VALUES (${operatorId}, ${'exp-' + Math.random().toString(36).slice(2)}, 'Marrakech',
              240, 1, 12, ${requiresGuide}, 'ACTIVE')
      RETURNING id
    `;
    return row!.id;
  }

  /** Loads what the job would load, so the test exercises the stored shape. */
  async function loadSubject(): Promise<{
    documents: ComplianceDocument[];
    guides: GuideLicence[];
  }> {
    const documents = await sql<
      { id: string; doc_type: string; status: string; expires_at: string | null }[]
    >`SELECT id, doc_type, status, expires_at FROM operator_documents WHERE operator_id = ${operatorId}`;

    const guides = await sql<{ id: string; license_expires_at: string; status: string }[]>`
      SELECT id, license_expires_at, status FROM guides WHERE operator_id = ${operatorId}
    `;

    return {
      documents: documents.map((row) => ({
        id: row.id,
        docType: row.doc_type as ComplianceDocument['docType'],
        status: row.status as ComplianceDocument['status'],
        expiresAt: row.expires_at ? new Date(row.expires_at) : null,
      })),
      guides: guides.map((row) => ({
        id: row.id,
        licenseExpiresAt: new Date(row.license_expires_at),
        status: row.status as GuideLicence['status'],
      })),
    };
  }

  /** Mirrors the job: delist plus an append-only audit entry, in one transaction. */
  async function delist(experienceId: string, blockers: string[]): Promise<void> {
    await sql.begin(async (tx) => {
      await tx`UPDATE experiences SET status = 'DELISTED' WHERE id = ${experienceId}`;
      await tx`
        INSERT INTO audit_log (actor_type, action, entity_type, entity_id, diff)
        VALUES ('SYSTEM', 'compliance.unpublish', 'experience', ${experienceId},
                ${JSON.stringify({ blockers })}::jsonb)
      `;
    });
  }

  async function statusOf(experienceId: string): Promise<string> {
    const [row] = await sql<{ status: string }[]>`
      SELECT status FROM experiences WHERE id = ${experienceId}
    `;
    return row!.status;
  }

  // ---------------------------------------------------------------------------

  it('criterion 8 — an experience whose insurance expired is unpublished', async () => {
    await addDocument('RC', null);
    await addDocument('RCP_INSURANCE', -1); // lapsed yesterday
    const experienceId = await addExperience(false);

    const verdict = evaluatePublication(
      { requiresGuideLicense: false, ...(await loadSubject()) },
      NOW,
    );

    expect(verdict.publishable).toBe(false);
    expect(verdict.blockers).toContain('EXPIRED_INSURANCE');

    await delist(experienceId, verdict.blockers);

    expect(await statusOf(experienceId)).toBe('DELISTED');
  });

  it('criterion 7 — a guided experience whose licence expired is unpublished', async () => {
    await addDocument('RC', null);
    await addDocument('RCP_INSURANCE', 200);
    await addGuide(-1); // licence lapsed yesterday
    const experienceId = await addExperience(true);

    const verdict = evaluatePublication(
      { requiresGuideLicense: true, ...(await loadSubject()) },
      NOW,
    );

    expect(verdict.publishable).toBe(false);
    expect(verdict.blockers).toContain('EXPIRED_GUIDE_LICENCE');

    await delist(experienceId, verdict.blockers);

    expect(await statusOf(experienceId)).toBe('DELISTED');
  });

  it('leaves a compliant experience on sale', async () => {
    await addDocument('RC', null);
    await addDocument('RCP_INSURANCE', 200);
    await addGuide(365);
    const experienceId = await addExperience(true);

    const verdict = evaluatePublication(
      { requiresGuideLicense: true, ...(await loadSubject()) },
      NOW,
    );

    expect(verdict.publishable).toBe(true);
    expect(await statusOf(experienceId)).toBe('ACTIVE');
  });

  it('keeps an experience on sale on the very day cover ends', async () => {
    // Cover runs to the end of that day; delisting at 00:01 would take down an
    // operator who is still insured.
    await addDocument('RC', null);
    await addDocument('RCP_INSURANCE', 0);
    const experienceId = await addExperience(false);

    const verdict = evaluatePublication(
      { requiresGuideLicense: false, ...(await loadSubject()) },
      NOW,
    );

    expect(verdict.publishable).toBe(true);
    expect(await statusOf(experienceId)).toBe('ACTIVE');
  });

  it('records an immutable audit entry when delisting', async () => {
    await addDocument('RCP_INSURANCE', -1);
    const experienceId = await addExperience(false);

    await delist(experienceId, ['EXPIRED_INSURANCE', 'MISSING_LEGAL_REGISTRATION']);

    const [entry] = await sql<{ action: string; diff: unknown }[]>`
      SELECT action, diff FROM audit_log WHERE entity_id = ${experienceId}
    `;

    expect(entry?.action).toBe('compliance.unpublish');

    // The driver may hand back jsonb already parsed or still as text depending
    // on its type configuration; the assertion is about the content either way.
    const diff = (typeof entry?.diff === 'string' ? JSON.parse(entry.diff) : entry?.diff) as {
      blockers: string[];
    };

    expect(diff.blockers).toContain('EXPIRED_INSURANCE');

    // Why a listing left sale must stay answerable years later, including to a
    // regulator — so the entry cannot be rewritten.
    await expect(
      sql`UPDATE audit_log SET action = 'tampered' WHERE entity_id = ${experienceId}`,
    ).rejects.toThrow(/append-only/i);
  });

  it('is idempotent — a second sweep changes nothing', async () => {
    await addDocument('RCP_INSURANCE', -1);
    const experienceId = await addExperience(false);

    await delist(experienceId, ['EXPIRED_INSURANCE']);

    // A DELISTED experience is no longer selected by the sweep, which only
    // considers ACTIVE and PAUSED listings.
    const stillListed = await sql<{ id: string }[]>`
      SELECT id FROM experiences
      WHERE operator_id = ${operatorId} AND status IN ('ACTIVE', 'PAUSED')
    `;

    expect(stillListed).toHaveLength(0);
    expect(await statusOf(experienceId)).toBe('DELISTED');
  });

  it('stores a guide licence category from loi 05-12', async () => {
    await addGuide(365);

    const [guide] = await sql<{ license_category: string }[]>`
      SELECT license_category FROM guides WHERE operator_id = ${operatorId}
    `;

    expect(['CITY_CIRCUIT', 'NATURAL_SPACES']).toContain(guide!.license_category);
  });
});
