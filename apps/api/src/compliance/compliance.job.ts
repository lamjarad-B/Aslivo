import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { complianceAlerts, experiences, operators } from '@aslivo/database';
import {
  alertLevelFor,
  evaluatePublication,
  isSuperseded,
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
import { loadComplianceFile, describeBlocker, describeBlockers } from './publication-guard';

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

    const accounts = await this.db
      .select({ id: operators.id, status: operators.status, email: operators.email })
      .from(operators);

    for (const operator of accounts) {
      result.operatorsExamined += 1;

      const { documents, guides } = await loadComplianceFile(this.db, operator.id);

      // An operator who has left the platform has nothing left to renew.
      result.alertsRaised += await this.raiseAlerts(
        operator.id,
        documents,
        now,
        operator.status === 'OFFBOARDED' ? null : operator.email,
      );
      result.experiencesUnpublished += await this.enforcePublication(
        operator.id,
        documents,
        guides,
        now,
        operator.status === 'VERIFIED',
      );
    }

    this.logger.log(result, 'Compliance sweep complete');
    return result;
  }

  private async raiseAlerts(
    operatorId: string,
    documents: ComplianceDocument[],
    now: Date,
    email: string | null,
  ): Promise<number> {
    let raised = 0;

    for (const document of documents) {
      const level = alertLevelFor(document, now);
      if (!level || !document.expiresAt || isSuperseded(document, documents)) continue;

      if (!(await this.alertExists(document.id, level))) {
        await this.db.insert(complianceAlerts).values({
          operatorId,
          documentId: document.id,
          docType: document.docType,
          expiresAt: document.expiresAt.toISOString().slice(0, 10),
          alertLevel: level,
        });

        raised += 1;
      }
      if (email)
        await this.notifications.send({
          dedupeKey: `expiry:${document.id}:${level}:${document.expiresAt.toISOString()}`,
          recipientType: 'OPERATOR',
          recipientId: operatorId,
          type: 'COMPLIANCE_EXPIRY',
          channel: 'EMAIL',
          message: {
            to: email,
            subject: 'Échéance d’une pièce de conformité',
            text: `Document ${document.docType} · échéance le ${document.expiresAt.toISOString().slice(0, 10)}. Déposez la pièce renouvelée dans votre espace opérateur.`,
          },
        });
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
    verified: boolean,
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

      if (verdict.publishable && verified) continue;
      const blockers = verified ? verdict.blockers : ['OPERATOR_NOT_VERIFIED', ...verdict.blockers];

      const eventId = await this.delist(experience.id, blockers);
      if (!eventId) continue;
      unpublished += 1;

      this.logger.warn(
        { experienceId: experience.id, blockers: verdict.blockers },
        'Experience unpublished for lapsed compliance',
      );

      await this.notifyUnpublished(operatorId, experience.id, blockers, eventId);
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
    eventId: string,
  ): Promise<void> {
    const [operator] = await this.db
      .select({ email: operators.email, contactName: operators.contactName })
      .from(operators)
      .where(eq(operators.id, operatorId))
      .limit(1);

    if (!operator?.email) return;

    const reasons = blockers.map((blocker) => `  - ${describeBlocker(blocker)}`).join('\n');

    const outcome = await this.notifications.send({
      // Keyed on the experience and its reasons, so the daily sweep does not
      // re-send the same warning every morning until the document is renewed.
      // An operator who receives the same message five days running stops
      // reading the fifth, which is the one before a departure.
      dedupeKey: `compliance:${experienceId}:${eventId}`,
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
          `Après validation des pièces, choisissez « Rouvrir » puis soumettez la fiche à nouveau.\n\n` +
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
  private async delist(experienceId: string, blockers: string[]): Promise<string | null> {
    return this.db.transaction(async (tx) => {
      const [event] = await tx.execute<{ id: string }>(
        sql`UPDATE experiences SET status='DELISTED',review_note=${describeBlockers(blockers)},updated_at=now() WHERE id=${experienceId} AND status IN ('ACTIVE','PAUSED') RETURNING updated_at::text AS id`,
      );
      if (!event) return null;

      // Append-only. Why a listing left sale must stay answerable years later,
      // including to a regulator.
      await tx.execute(sql`
        INSERT INTO audit_log (actor_type, action, entity_type, entity_id, diff)
        VALUES ('SYSTEM', 'compliance.unpublish', 'experience', ${experienceId},
                ${JSON.stringify({ blockers })}::jsonb)
      `);
      return event.id;
    });
  }
}
