import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  complianceAlerts,
  experiences,
  guides as guidesTable,
  operatorDocuments,
  operators,
} from '@aslivo/database';
import {
  alertLevelFor,
  evaluatePublication,
  type AlertLevel,
  type ComplianceDocument,
  type GuideLicence,
} from '@aslivo/domain';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Daily compliance sweep.
 *
 * A regulatory control, not a convenience: an experience whose guide licence or
 * professional liability insurance has lapsed must leave sale without waiting
 * for anyone to notice. Acceptance criteria 7 and 8 are this job working.
 *
 * The clock is a parameter. Without that, expiry behaviour could only be tested
 * on the days it happened to be true, which is no test at all.
 */

export interface ComplianceSweepResult {
  operatorsExamined: number;
  alertsRaised: number;
  experiencesUnpublished: number;
}

@Injectable()
export class ComplianceJob {
  private readonly logger = new Logger(ComplianceJob.name);

  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /**
   * Idempotent. Job runners retry, and a retry that re-warns an operator about
   * the same document trains them to ignore warnings.
   */
  async run(now: Date = new Date()): Promise<ComplianceSweepResult> {
    const result: ComplianceSweepResult = {
      operatorsExamined: 0,
      alertsRaised: 0,
      experiencesUnpublished: 0,
    };

    const verified = await this.db
      .select({ id: operators.id })
      .from(operators)
      .where(eq(operators.status, 'VERIFIED'));

    for (const operator of verified) {
      result.operatorsExamined += 1;

      const [documents, guides] = await Promise.all([
        this.loadDocuments(operator.id),
        this.loadGuides(operator.id),
      ]);

      result.alertsRaised += await this.raiseAlerts(operator.id, documents, now);
      result.experiencesUnpublished += await this.enforcePublication(
        operator.id,
        documents,
        guides,
        now,
      );
    }

    this.logger.log(result, 'Compliance sweep complete');
    return result;
  }

  private async loadDocuments(operatorId: string): Promise<ComplianceDocument[]> {
    const rows = await this.db
      .select({
        id: operatorDocuments.id,
        docType: operatorDocuments.docType,
        status: operatorDocuments.status,
        expiresAt: operatorDocuments.expiresAt,
      })
      .from(operatorDocuments)
      .where(eq(operatorDocuments.operatorId, operatorId));

    return rows.map((row) => ({
      id: row.id,
      docType: row.docType,
      status: row.status,
      expiresAt: row.expiresAt ? new Date(row.expiresAt) : null,
    }));
  }

  private async loadGuides(operatorId: string): Promise<GuideLicence[]> {
    const rows = await this.db
      .select({
        id: guidesTable.id,
        licenseExpiresAt: guidesTable.licenseExpiresAt,
        status: guidesTable.status,
      })
      .from(guidesTable)
      .where(eq(guidesTable.operatorId, operatorId));

    return rows.map((row) => ({
      id: row.id,
      licenseExpiresAt: new Date(row.licenseExpiresAt),
      status: row.status,
    }));
  }

  /**
   * Raises D-30, D-7, D-0 and expiry alerts.
   *
   * One alert per document per level: a daily job would otherwise raise the
   * same D-30 warning every day for a month.
   */
  private async raiseAlerts(
    operatorId: string,
    documents: ComplianceDocument[],
    now: Date,
  ): Promise<number> {
    let raised = 0;

    for (const document of documents) {
      const level = alertLevelFor(document, now);
      if (!level || !document.expiresAt) continue;

      if (await this.alertExists(document.id, level)) continue;

      await this.db.insert(complianceAlerts).values({
        operatorId,
        documentId: document.id,
        docType: document.docType,
        expiresAt: document.expiresAt.toISOString().slice(0, 10),
        alertLevel: level,
      });

      raised += 1;
    }

    return raised;
  }

  private async alertExists(documentId: string, level: AlertLevel): Promise<boolean> {
    const [existing] = await this.db
      .select({ id: complianceAlerts.id })
      .from(complianceAlerts)
      .where(
        and(eq(complianceAlerts.documentId, documentId), eq(complianceAlerts.alertLevel, level)),
      )
      .limit(1);

    return Boolean(existing);
  }

  /**
   * Takes non-compliant experiences off sale.
   *
   * Uses the very same rule that governs publication. A separate, softer rule
   * for staying online would let listings persist under conditions that would
   * have blocked them — the exact failure this control exists to prevent.
   */
  private async enforcePublication(
    operatorId: string,
    documents: ComplianceDocument[],
    guides: GuideLicence[],
    now: Date,
  ): Promise<number> {
    const listed = await this.db
      .select({
        id: experiences.id,
        requiresGuideLicense: experiences.requiresGuideLicense,
      })
      .from(experiences)
      .where(
        and(
          eq(experiences.operatorId, operatorId),
          inArray(experiences.status, ['ACTIVE', 'PAUSED']),
        ),
      );

    let unpublished = 0;

    for (const experience of listed) {
      const verdict = evaluatePublication(
        { requiresGuideLicense: experience.requiresGuideLicense, documents, guides },
        now,
      );

      if (verdict.publishable) continue;

      await this.delist(experience.id, verdict.blockers);
      unpublished += 1;

      this.logger.warn(
        { experienceId: experience.id, blockers: verdict.blockers },
        'Experience unpublished for lapsed compliance',
      );
    }

    return unpublished;
  }

  /** Delisting and its audit entry share one transaction: neither exists alone. */
  private async delist(experienceId: string, blockers: string[]): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(experiences)
        .set({ status: 'DELISTED', updatedAt: new Date() })
        .where(eq(experiences.id, experienceId));

      // Append-only. Why a listing left sale must stay answerable years later,
      // including to a regulator.
      await tx.execute(sql`
        INSERT INTO audit_log (actor_type, action, entity_type, entity_id, diff)
        VALUES ('SYSTEM', 'compliance.unpublish', 'experience', ${experienceId},
                ${JSON.stringify({ blockers })}::jsonb)
      `);
    });
  }
}
