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
import { NotificationService } from '../notifications/notification.service';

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
  MISSING_GUIDE_LICENCE: 'aucun guide agréé rattaché à cette expérience',
  EXPIRED_GUIDE_LICENCE: 'agrément de guide expiré',
};

export interface ComplianceSweepResult {
  operatorsExamined: number;
  alertsRaised: number;
  experiencesUnpublished: number;
}

@Injectable()
export class ComplianceJob {
  private readonly logger = new Logger(ComplianceJob.name);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly notifications: NotificationService,
  ) {}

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

      await this.notifyUnpublished(operatorId, experience.id, verdict.blockers);
    }

    return unpublished;
  }

  /**
   * Tells the operator their listing has left sale, and why.
   *
   * Acceptance criterion 7 says "automatically unpublished, **with
   * notification**", and the second half is the half that matters to the
   * operator: a listing that disappears silently is discovered through bookings
   * that stop arriving, days later, with no idea what happened. The blockers
   * are named because the message has to be actionable — "renew your insurance"
   * is a task, "your listing was removed" is a support ticket.
   *
   * Sent after the delisting commits, never inside its transaction. The
   * regulatory control must not be held up by a mail server, and it must not be
   * rolled back because one was unreachable — the listing leaving sale is the
   * obligation; the message is the courtesy.
   */
  private async notifyUnpublished(
    operatorId: string,
    experienceId: string,
    blockers: string[],
  ): Promise<void> {
    const [operator] = await this.db
      .select({ email: operators.email, contactName: operators.contactName })
      .from(operators)
      .where(eq(operators.id, operatorId))
      .limit(1);

    if (!operator?.email) return;

    const reasons = blockers
      .map((blocker) => `  - ${BLOCKER_LABELS[blocker] ?? blocker}`)
      .join('\n');

    const outcome = await this.notifications.send({
      // Keyed on the experience and its reasons, so the daily sweep does not
      // re-send the same warning every morning until the document is renewed.
      // An operator who receives the same message five days running stops
      // reading the fifth, which is the one before a departure.
      dedupeKey: `compliance:${experienceId}:${blockers.slice().sort().join('+')}`,
      recipientType: 'OPERATOR',
      recipientId: operatorId,
      type: 'COMPLIANCE_UNPUBLISHED',
      channel: 'EMAIL',
      message: {
        to: operator.email,
        subject: 'Votre expérience a été retirée de la vente',
        text:
          `Bonjour ${operator.contactName},\n\n` +
          `Une de vos expériences a été retirée de la vente automatiquement, ` +
          `pour la raison suivante :\n\n${reasons}\n\n` +
          `Elle sera remise en ligne dès que le document à jour aura été ` +
          `transmis et validé depuis votre espace Aslivo.\n\n` +
          `Les réservations déjà confirmées ne sont pas annulées.\n`,
      },
    });

    if (outcome.status === 'FAILED') {
      // Logged, not thrown. The listing is already out of sale, which is the
      // regulatory obligation; failing the sweep here would leave the remaining
      // operators unexamined for a mail server's sake.
      this.logger.error(
        { experienceId, error: outcome.error },
        'Could not notify the operator of an unpublished experience',
      );
    }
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
