import { DocumentStorageService } from '../operator/document-storage.service';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import {
  LedgerRepository,
  bookings,
  disputeEvidence,
  disputeMessages,
  disputes,
  availabilitySlots,
  experiences,
  incidents,
  operators,
  vouchers,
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
import { RefundService } from '../payments/refund.service';
import { ALERT_SINK } from '../alerts/alerts.module';
import type { AlertSink } from '@aslivo/integrations';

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

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    // Optional so the service can be exercised on its own against a database;
    // in the application it is always present.
    @Optional() private readonly refunds?: RefundService,
    @Optional() @Inject(ALERT_SINK) private readonly alerts?: AlertSink,
    @Optional() private readonly storage?: DocumentStorageService,
  ) {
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
    const booking = await this.bookingByReference(input.bookingReference, input.shortCode);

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
    const dispute = await this.requireDispute(disputeId);
    this.assertParty(dispute, authorType, authorId);

    const [created] = await this.db
      .insert(disputeMessages)
      .values({ disputeId, authorType, authorId, body, internal })
      .returning({ id: disputeMessages.id });

    return { id: created!.id };
  }

  async evidenceUpload(id: string, type: 'ADMIN' | 'OPERATOR', userId: string, mime: string) {
    this.assertParty(await this.requireDispute(id), type, userId);
    if (!this.storage) throw ApiException.forbidden();
    return this.storage.presign(userId, mime);
  }
  async addEvidence(
    disputeId: string,
    input: DisputeEvidenceInput,
    uploadedBy: 'CUSTOMER' | 'OPERATOR' | 'ADMIN',
    uploaderId: string | null = null,
  ): Promise<{ id: string }> {
    const dispute = await this.requireDispute(disputeId);
    this.assertParty(dispute, uploadedBy, uploaderId);

    if (!this.storage || !uploaderId) throw ApiException.forbidden();
    const inspected = await this.storage.inspect(input.storageKey, uploaderId);
    const [created] = await this.db
      .insert(disputeEvidence)
      .values({
        disputeId,
        uploadedBy,
        fileUrl: input.storageKey,
        fileHashSha256: inspected.sha256,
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

    let refundId: string | null = null;
    const resolved = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM bookings WHERE id=${dispute.bookingId} FOR UPDATE`);
      const [booking] = await tx
        .select({
          remaining:
            sql<number>`(SELECT remaining FROM booking_payments WHERE booking_id=${bookings.id})`.mapWith(
              Number,
            ),
          discount: sql<number>`coalesce((price_breakdown->>'discountCents')::int,0)`,
          funded: sql<number>`coalesce((price_breakdown->>'operatorDiscountCents')::int,0)`,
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
        bookingGrossCents: booking.remaining,
      });

      if (!verdict.valid) {
        throw new ApiException(
          'DISPUTE_NOT_ALLOWED',
          REFUSALS[verdict.reason] ?? 'Cette résolution est incohérente.',
        );
      }

      const borneBy = refundBorneBy(input.outcome);

      // Guarded on the status in the same statement. Two moderators resolving
      // at once both passed the check above and both wrote refund entries into
      // an append-only ledger; now the second one finds nothing to update.
      const updated = await tx
        .update(disputes)
        .set({
          status: 'RESOLVED',
          outcome: input.outcome,
          refundCents: input.refundCents,
          resolutionNote: input.note,
          resolvedBy,
          resolvedAt: now,
        })
        .where(
          and(eq(disputes.id, disputeId), sql`${disputes.status} NOT IN ('RESOLVED', 'CLOSED')`),
        )
        .returning({ id: disputes.id });

      if (updated.length === 0) {
        throw new ApiException('DISPUTE_NOT_ALLOWED', REFUSALS['ALREADY_SETTLED']!);
      }

      // The money itself. The ledger entries below record the decision; until
      // this existed nothing ever returned the amount to the traveller's card.
      // A booking paid in cash or on a room folio has no payment to refund
      // through, and is settled by hand.
      if (input.refundCents > 0 && this.refunds) {
        const paid = await tx.execute<{ payment_id: string | null }>(sql`
          SELECT coalesce(o.settled_by_payment_id,
                          (SELECT p.id FROM payments p
                           WHERE p.order_id = o.id
                             AND p.status IN ('CAPTURED', 'PARTIALLY_REFUNDED')
                           ORDER BY p.captured_at DESC NULLS LAST LIMIT 1)) AS payment_id
          FROM bookings b JOIN orders o ON o.id = b.order_id
          WHERE b.id = ${dispute.bookingId}
        `);

        if (paid[0]?.payment_id) {
          refundId = await this.refunds.scheduleWithin(tx, {
            paymentId: paid[0].payment_id,
            bookingId: dispute.bookingId,
            amountCents: input.refundCents,
            reason: `dispute ${input.outcome}`,
            idempotencyKey: `dispute:${disputeId}`,
          });
        } else
          await this.refunds.manualWithin(tx, {
            bookingId: dispute.bookingId,
            amountCents: input.refundCents,
            reason: `dispute ${input.outcome}`,
            idempotencyKey: `dispute:${disputeId}`,
          });
      }

      if (input.refundCents > 0) {
        const entries =
          borneBy === 'PLATFORM'
            ? goodwillEntries(input.refundCents)
            : entriesForRefund({
                operatorId: booking.operatorId,
                platformId: PLATFORM_ENTITY_ID,
                grossAmountCents: booking.grossAmountCents,
                commissionCents: booking.commissionCents,
                discountCents: booking.discount,
                operatorDiscountCents: booking.funded,
                previousRefundCents:
                  booking.grossAmountCents - booking.discount - booking.remaining,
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

    if (refundId && this.refunds) await this.refunds.executeNow([refundId]);

    return resolved;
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

  /**
   * One dispute, with everything needed to decide it (EF-272).
   *
   * The overdue list surfaces and routes; this is what the decision is taken
   * against. Settling moves money and `RESOLVED` is terminal — the ledger is
   * append-only, so a refund already paid cannot be un-sent — which is why the
   * evidence and the timeline have to be on the same screen as the button, not
   * a click away from it.
   *
   * Internal notes come back too, marked. A moderator needs what was said to
   * the parties and what was noted about them, in order; the marking is what
   * keeps the second out of anything shown to either.
   */
  async detail(disputeId: string) {
    const [dispute] = await this.db.execute<{
      id: string;
      booking_reference: string;
      operator_id: string;
      operator_name: string;
      customer_name: string;
      reason: string;
      status: string;
      description: string;
      opened_at: string;
      outcome: string | null;
      refund_cents: number;
      resolution_note: string | null;
      resolved_at: string | null;
      amount_cents: string;
    }>(sql`
      SELECT d.id, b.reference AS booking_reference, d.operator_id,
             o.legal_name AS operator_name, c.full_name AS customer_name,
             d.reason::text AS reason, d.status::text AS status, d.description,
             d.opened_at, d.outcome::text AS outcome, d.refund_cents,
             d.resolution_note, d.resolved_at,
             (SELECT remaining FROM booking_payments WHERE booking_id=b.id)::text AS amount_cents
      FROM disputes d
      JOIN bookings b ON b.id = d.booking_id
      JOIN operators o ON o.id = d.operator_id
      JOIN customers c ON c.id = b.customer_id
      WHERE d.id = ${disputeId}
    `);

    if (!dispute) throw ApiException.notFound('Dispute');

    const messages = await this.db
      .select({
        id: disputeMessages.id,
        authorType: disputeMessages.authorType,
        body: disputeMessages.body,
        internal: disputeMessages.internal,
        createdAt: disputeMessages.createdAt,
      })
      .from(disputeMessages)
      .where(eq(disputeMessages.disputeId, disputeId))
      .orderBy(disputeMessages.createdAt);

    const evidence = await this.db
      .select({
        id: disputeEvidence.id,
        uploadedBy: disputeEvidence.uploadedBy,
        fileUrl: disputeEvidence.fileUrl,
        // Shown so a moderator can confirm the file they are looking at is the
        // file that was submitted. Evidence that can be swapped after the fact
        // is not evidence.
        fileHashSha256: disputeEvidence.fileHashSha256,
        caption: disputeEvidence.caption,
        createdAt: disputeEvidence.createdAt,
      })
      .from(disputeEvidence)
      .where(eq(disputeEvidence.disputeId, disputeId))
      .orderBy(disputeEvidence.createdAt);

    return {
      id: dispute.id,
      bookingReference: dispute.booking_reference,
      operatorId: dispute.operator_id,
      operatorName: dispute.operator_name,
      customerName: dispute.customer_name,
      reason: dispute.reason,
      status: dispute.status,
      description: dispute.description,
      openedAt: dispute.opened_at,
      outcome: dispute.outcome,
      refundCents: dispute.refund_cents,
      resolutionNote: dispute.resolution_note,
      resolvedAt: dispute.resolved_at,
      // The ceiling on any refund: a dispute cannot return more than the
      // booking took.
      amountAtStakeCents: Number(dispute.amount_cents),
      messages,
      evidence: await Promise.all(
        evidence.map(async (piece) => ({
          ...piece,
          fileUrl:
            this.storage && piece.fileUrl.startsWith('documents/')
              ? await this.storage.readUrl(piece.fileUrl)
              : '',
        })),
      ),
    };
  }

  /** Open disputes past their deadline, worst first. */
  async overdue(now = new Date()) {
    const rows = await this.db
      .select({
        id: disputes.id,
        // What the queue shows: which booking, whose, and how much is frozen.
        bookingReference: bookings.reference,
        operatorName: operators.legalName,
        amountAtStakeCents:
          sql<number>`(SELECT remaining FROM booking_payments WHERE booking_id=${bookings.id})`.mapWith(
            Number,
          ),
        reason: disputes.reason,
        status: disputes.status,
        openedAt: disputes.openedAt,
        dueAt: disputes.resolutionDueAt,
      })
      .from(disputes)
      .innerJoin(bookings, eq(bookings.id, disputes.bookingId))
      .innerJoin(operators, eq(operators.id, disputes.operatorId))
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
      .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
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
    input: IncidentReport & { shortCode?: string },
    reportedBy: 'OPERATOR' | 'CUSTOMER' | 'HOTEL' | 'ADMIN',
    reporterId: string | null,
    operatorIdHint?: string,
    now = new Date(),
  ): Promise<{ id: string; escalated: boolean }> {
    // A traveller proves the booking with the pair on their voucher; anyone
    // else reaching this without an account would be walking the sequence.
    if (reportedBy === 'CUSTOMER' && (!input.bookingReference || !input.shortCode)) {
      throw ApiException.notFound('Booking');
    }

    const booking = input.bookingReference
      ? await this.bookingByReference(input.bookingReference, input.shortCode)
      : null;

    // An operator reports on their own departures. Accepted against any
    // reference, it let one operator file incidents — and, at CRITICAL, wake
    // somebody up — against a competitor's bookings.
    if (reportedBy === 'OPERATOR') {
      if (booking && booking.operatorId !== operatorIdHint) {
        throw ApiException.notFound('Booking');
      }

      if (!booking && input.slotId) {
        const [owned] = await this.db
          .select({ id: availabilitySlots.id })
          .from(availabilitySlots)
          .innerJoin(experiences, eq(experiences.id, availabilitySlots.experienceId))
          .where(
            and(
              eq(availabilitySlots.id, input.slotId),
              eq(experiences.operatorId, operatorIdHint ?? ''),
            ),
          )
          .limit(1);

        if (!owned) throw ApiException.notFound('Departure');
      }
    }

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

      // A log line is read the next morning, if at all. An escalated incident
      // is somebody's safety at a meeting point now, so it goes where a person
      // is woken up (the protocol for serious incidents, EF-275).
      void this.alerts?.report({
        severity: input.severity === 'CRITICAL' ? 'FATAL' : 'ERROR',
        title: `Incident ${input.severity} signalé`,
        detail: input.description.slice(0, 500),
        context: {
          incidentId: created!.id,
          operatorId,
          bookingId: booking?.id ?? null,
          reportedBy,
        },
      });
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

  /**
   * A booking by its voucher reference.
   *
   * With `shortCode`, only the pair printed on the voucher matches — the form a
   * traveller must use, since a reference alone comes from a countable
   * sequence. Without it, for an authenticated operator whose ownership is
   * checked by the caller.
   */
  private async bookingByReference(reference: string, shortCode?: string) {
    const [booking] = await this.db
      .select({
        id: bookings.id,
        operatorId: bookings.operatorId,
        customerId: bookings.customerId,
      })
      .from(bookings)
      .leftJoin(vouchers, eq(vouchers.bookingId, bookings.id))
      .where(
        and(
          eq(bookings.reference, reference.toUpperCase()),
          shortCode === undefined ? undefined : eq(vouchers.shortCode, shortCode),
        ),
      )
      .limit(1);

    if (!booking) throw ApiException.notFound('Booking');

    return booking;
  }

  /**
   * An operator may write only on disputes about their own bookings.
   *
   * Without this any operator could post messages and evidence into a
   * competitor's dispute. Answered as "not found" rather than "forbidden", so
   * the ids of other operators' disputes cannot be confirmed either.
   */
  private assertParty(
    dispute: { operatorId: string },
    actorType: 'CUSTOMER' | 'OPERATOR' | 'ADMIN',
    actorId: string | null,
  ): void {
    if (actorType === 'OPERATOR' && dispute.operatorId !== actorId) {
      throw ApiException.notFound('Dispute');
    }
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
