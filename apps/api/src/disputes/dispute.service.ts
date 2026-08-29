import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import {
  LedgerRepository,
  bookings,
  disputeEvidence,
  disputeMessages,
  disputes,
  incidents,
} from '@aslivo/database';
import {
  PLATFORM_ENTITY_ID,
  assertWellFormed,
  canTransitionDispute,
  entriesForRefund,
  escalatesImmediately,
  isOverdue,
  refundBorneBy,
  resolutionDueAt,
  summariseDisputes,
  validateResolution,
  type DisputeReason,
  type DisputeStatus,
  type IncidentSeverity,
  type LedgerEntryDraft,
} from '@aslivo/domain';
import type {
  DisputeEvidenceInput,
  DisputeOpen,
  DisputeResolution,
  IncidentReport,
} from '@aslivo/contracts';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Disputes and incidents.
 *
 * The rules live in `@aslivo/domain`; this is the part that touches rows. Two
 * things happen here that nothing else does: an open dispute freezes an
 * operator's payout, and resolving one moves money.
 */

const REFUSALS: Record<string, string> = {
  ALREADY_SETTLED: 'Ce litige est déjà clos.',
  REFUND_REQUIRED: 'Le montant remboursé ne correspond pas à la décision.',
  REFUND_NOT_ALLOWED: 'Cette décision ne peut pas s’accompagner d’un remboursement.',
  REFUND_EXCEEDS_BOOKING: 'Le remboursement dépasse le montant de la réservation.',
  PARTIAL_MUST_BE_PARTIAL:
    'Un remboursement partiel doit être strictement inférieur au montant total ' +
    'et strictement supérieur à zéro.',
};

@Injectable()
export class DisputeService {
  private readonly logger = new Logger(DisputeService.name);
  private readonly ledger: LedgerRepository;

  constructor(@Inject(DATABASE) private readonly db: Db) {
    this.ledger = new LedgerRepository(db);
  }

  /**
   * Opens a dispute against a booking.
   *
   * The voucher reference is the capability, as it is for reviews. The unique
   * partial index refuses a second open claim on the same booking, which is
   * what stops two resolutions each refunding it — a check in code here would
   * lose the race between two submissions.
   */
  async open(
    input: DisputeOpen,
    openedBy: 'CUSTOMER' | 'OPERATOR' | 'ADMIN' | 'HOTEL',
    now = new Date(),
  ): Promise<{ id: string; resolutionDueAt: Date }> {
    const booking = await this.bookingByReference(input.bookingReference);

    const due = resolutionDueAt(now, input.reason as DisputeReason);

    try {
      const [created] = await this.db
        .insert(disputes)
        .values({
          bookingId: booking.id,
          operatorId: booking.operatorId,
          customerId: booking.customerId,
          reason: input.reason,
          openedBy: openedBy === 'HOTEL' ? 'ADMIN' : openedBy,
          openedAt: now,
          // Frozen now. Deriving it on read would let a change to the target
          // silently move the deadline of every dispute already in flight.
          resolutionDueAt: due,
          description: input.description,
        })
        .returning({ id: disputes.id });

      if (!created) throw new Error('Dispute insert returned no row');

      this.logger.warn(
        { disputeId: created.id, bookingId: booking.id, reason: input.reason },
        'Dispute opened — payout frozen for this booking',
      );

      return { id: created.id, resolutionDueAt: due };
    } catch (error) {
      const message = (error as { cause?: { message?: string } }).cause?.message ?? '';

      if (message.includes('disputes_one_open_per_booking')) {
        throw new ApiException(
          'DISPUTE_NOT_ALLOWED',
          'Un litige est déjà ouvert pour cette réservation.',
        );
      }

      throw error;
    }
  }

  async addMessage(
    disputeId: string,
    body: string,
    authorType: 'CUSTOMER' | 'OPERATOR' | 'ADMIN',
    authorId: string | null,
    internal: boolean,
  ): Promise<{ id: string }> {
    await this.requireDispute(disputeId);

    const [created] = await this.db
      .insert(disputeMessages)
      .values({ disputeId, authorType, authorId, body, internal })
      .returning({ id: disputeMessages.id });

    return { id: created!.id };
  }

  async addEvidence(
    disputeId: string,
    input: DisputeEvidenceInput,
    uploadedBy: 'CUSTOMER' | 'OPERATOR' | 'ADMIN',
  ): Promise<{ id: string }> {
    await this.requireDispute(disputeId);

    const [created] = await this.db
      .insert(disputeEvidence)
      .values({
        disputeId,
        uploadedBy,
        fileUrl: input.fileUrl,
        fileHashSha256: input.fileHashSha256.toLowerCase(),
        caption: input.caption ?? null,
      })
      .returning({ id: disputeEvidence.id });

    return { id: created!.id };
  }

  /** Moves a dispute between working states. Never to a terminal one. */
  async changeStatus(disputeId: string, next: DisputeStatus): Promise<{ status: DisputeStatus }> {
    const dispute = await this.requireDispute(disputeId);

    if (!canTransitionDispute(dispute.status, next)) {
      throw new ApiException(
        'DISPUTE_NOT_ALLOWED',
        `Un litige ${dispute.status} ne peut pas passer à ${next}.`,
      );
    }

    await this.db.update(disputes).set({ status: next }).where(eq(disputes.id, disputeId));

    return { status: next };
  }

  /**
   * Settles a dispute, and moves the money it decided.
   *
   * The refund entries are written in the **same transaction** as the status
   * change. Two transactions would leave a window in which the dispute reads as
   * settled — unfreezing the payout — while nothing has been debited; the
   * ledger is append-only, so an entry missed there could never be placed
   * where it belongs.
   */
  async resolve(
    disputeId: string,
    input: DisputeResolution,
    resolvedBy: string,
    now = new Date(),
  ): Promise<{ status: DisputeStatus; refundCents: number; borneBy: string }> {
    const dispute = await this.requireDispute(disputeId);

    const [booking] = await this.db
      .select({
        grossAmountCents: bookings.grossAmountCents,
        commissionCents: bookings.commissionCents,
        operatorId: bookings.operatorId,
      })
      .from(bookings)
      .where(eq(bookings.id, dispute.bookingId))
      .limit(1);

    if (!booking) throw ApiException.notFound('Booking');

    const verdict = validateResolution({
      status: dispute.status,
      outcome: input.outcome,
      refundCents: input.refundCents,
      bookingGrossCents: booking.grossAmountCents,
    });

    if (!verdict.valid) {
      throw new ApiException(
        'DISPUTE_NOT_ALLOWED',
        REFUSALS[verdict.reason] ?? 'Cette résolution est incohérente.',
      );
    }

    const borneBy = refundBorneBy(input.outcome);

    return this.db.transaction(async (tx) => {
      await tx
        .update(disputes)
        .set({
          status: 'RESOLVED',
          outcome: input.outcome,
          refundCents: input.refundCents,
          resolutionNote: input.note,
          resolvedBy,
          resolvedAt: now,
        })
        .where(eq(disputes.id, disputeId));

      if (input.refundCents > 0) {
        const entries =
          borneBy === 'PLATFORM'
            ? goodwillEntries(input.refundCents)
            : entriesForRefund({
                operatorId: booking.operatorId,
                platformId: PLATFORM_ENTITY_ID,
                grossAmountCents: booking.grossAmountCents,
                commissionCents: booking.commissionCents,
                refundCents: input.refundCents,
              });

        assertWellFormed(entries);

        await this.ledger.appendWithin(tx, entries, {
          bookingId: dispute.bookingId,
        });
      }

      // Recorded before the caller sees a response. A decision that moved money
      // and left no trace of who took it is not auditable afterwards.
      await tx.execute(sql`
        INSERT INTO audit_log (actor_id, actor_type, action, entity_type, entity_id, diff)
        VALUES (${resolvedBy}, 'ADMIN', 'DISPUTE_RESOLVED', 'dispute', ${disputeId},
                ${JSON.stringify({
                  outcome: input.outcome,
                  refundCents: input.refundCents,
                  borneBy,
                })}::jsonb)
      `);

      return { status: 'RESOLVED' as DisputeStatus, refundCents: input.refundCents, borneBy };
    });
  }

  /** An operator's consolidated record. */
  async operatorRecord(operatorId: string, now = new Date()) {
    const rows = await this.db
      .select({
        status: disputes.status,
        openedAt: disputes.openedAt,
        reason: disputes.reason,
        refundCents: disputes.refundCents,
      })
      .from(disputes)
      .where(eq(disputes.operatorId, operatorId));

    const [counted] = await this.db.execute<{ bookings: string }>(sql`
      SELECT count(*)::text AS bookings FROM bookings WHERE operator_id = ${operatorId}
    `);

    return summariseDisputes(
      rows.map((row) => ({
        status: row.status as DisputeStatus,
        openedAt: row.openedAt,
        reason: row.reason as DisputeReason,
        refundCents: row.refundCents,
      })),
      Number(counted?.bookings ?? 0),
      now,
    );
  }

  /** Open disputes past their deadline, worst first. */
  async overdue(now = new Date()) {
    const rows = await this.db
      .select({
        id: disputes.id,
        operatorId: disputes.operatorId,
        reason: disputes.reason,
        status: disputes.status,
        openedAt: disputes.openedAt,
        resolutionDueAt: disputes.resolutionDueAt,
      })
      .from(disputes)
      .where(sql`${disputes.status} NOT IN ('RESOLVED', 'CLOSED')`);

    return rows
      .filter((row) =>
        isOverdue(
          {
            status: row.status as DisputeStatus,
            openedAt: row.openedAt,
            reason: row.reason as DisputeReason,
          },
          now,
        ),
      )
      .sort((a, b) => a.resolutionDueAt.getTime() - b.resolutionDueAt.getTime());
  }

  // ---------------------------------------------------------------------------
  // Incidents (EF-187)
  // ---------------------------------------------------------------------------

  /**
   * Records an incident, escalating it when it cannot wait.
   *
   * Deliberately light. The value of an incident report is entirely in arriving
   * quickly; one that has to pass a workflow first arrives after the day is
   * lost.
   */
  async reportIncident(
    input: IncidentReport,
    reportedBy: 'OPERATOR' | 'CUSTOMER' | 'HOTEL' | 'ADMIN',
    reporterId: string | null,
    operatorIdHint?: string,
    now = new Date(),
  ): Promise<{ id: string; escalated: boolean }> {
    const booking = input.bookingReference
      ? await this.bookingByReference(input.bookingReference)
      : null;

    const operatorId = booking?.operatorId ?? operatorIdHint;

    if (!operatorId || (!booking && !input.slotId)) {
      throw ApiException.validation([
        {
          path: 'bookingReference',
          message: 'Un incident doit être rattaché à une réservation ou à un départ.',
        },
      ]);
    }

    const escalated = escalatesImmediately(input.severity as IncidentSeverity, reportedBy);

    const [created] = await this.db
      .insert(incidents)
      .values({
        bookingId: booking?.id ?? null,
        slotId: input.slotId ?? null,
        operatorId,
        severity: input.severity,
        reportedBy: reportedBy === 'HOTEL' ? 'ADMIN' : reportedBy,
        reporterId,
        description: input.description,
        escalatedAt: escalated ? now : null,
      })
      .returning({ id: incidents.id });

    if (escalated) {
      // Logged at warn so it surfaces without waiting for anyone to open a
      // screen. A critical incident is somebody's safety.
      this.logger.warn(
        { incidentId: created!.id, severity: input.severity, reportedBy },
        'Incident escalated',
      );
    }

    return { id: created!.id, escalated };
  }

  async acknowledgeIncident(incidentId: string, adminId: string, now = new Date()) {
    const updated = await this.db
      .update(incidents)
      .set({ acknowledgedAt: now, acknowledgedBy: adminId })
      .where(and(eq(incidents.id, incidentId), sql`${incidents.acknowledgedAt} IS NULL`))
      .returning({ id: incidents.id });

    if (updated.length === 0) throw ApiException.notFound('Incident');

    return { acknowledged: true as const };
  }

  // ---------------------------------------------------------------------------

  private async bookingByReference(reference: string) {
    const [booking] = await this.db
      .select({
        id: bookings.id,
        operatorId: bookings.operatorId,
        customerId: bookings.customerId,
      })
      .from(bookings)
      .where(eq(bookings.reference, reference.toUpperCase()))
      .limit(1);

    if (!booking) throw ApiException.notFound('Booking');

    return booking;
  }

  private async requireDispute(disputeId: string) {
    const [dispute] = await this.db
      .select({
        id: disputes.id,
        bookingId: disputes.bookingId,
        operatorId: disputes.operatorId,
        status: disputes.status,
      })
      .from(disputes)
      .where(eq(disputes.id, disputeId))
      .limit(1);

    if (!dispute) throw ApiException.notFound('Dispute');

    return { ...dispute, status: dispute.status as DisputeStatus };
  }
}

/**
 * A goodwill gesture, borne by the platform.
 *
 * The operator is untouched — no debit, no commission clawback. Charging a
 * commercial decision to someone who did nothing wrong is how operators stop
 * trusting the platform, and operator trust is the asset the whole model rests
 * on.
 */
function goodwillEntries(refundCents: number): LedgerEntryDraft[] {
  return [
    {
      entityType: 'PLATFORM',
      entityId: PLATFORM_ENTITY_ID,
      direction: 'DEBIT',
      type: 'ADJUSTMENT',
      amountCents: refundCents,
      description: 'Goodwill gesture funded by the platform',
    },
  ];
}
