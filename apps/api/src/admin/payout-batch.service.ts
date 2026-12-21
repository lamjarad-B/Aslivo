import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { LedgerRepository } from '@aslivo/database';
import { entriesForPayout, payoutCandidateStatus, selectPayable } from '@aslivo/domain';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Turning "what would be paid" (`GET /admin/payouts/preview`, per operator)
 * into an actual, executed batch covering every operator at once.
 *
 * `payout_batches`/`payouts` have existed since Phase 9 with nothing that ever
 * wrote to them: the preview computed a number and stopped there, so an
 * operator could see what they were owed but nobody could ever release it.
 * This is that missing release.
 *
 * Creation and execution are deliberately two steps, not one. A batch is
 * created `DRAFT` from a snapshot of eligible bookings — reviewable before a
 * single centime moves — and only `execute` writes the ledger. Money that
 * left in error is a phone call to an operator asking for it back; a draft
 * that was wrong is an edit nobody outside this service ever saw.
 */

export interface PayoutBatchSummary {
  id: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  totalCents: number;
  executedAt: string | null;
  createdAt: string;
  operatorCount: number;
}

export interface PayoutBatchLine {
  id: string;
  operatorId: string;
  operatorName: string;
  grossCents: number;
  commissionCents: number;
  cashOffsetCents: number;
  refundOffsetCents: number;
  netCents: number;
  status: string;
}

interface PayableRow extends Record<string, unknown> {
  booking_id: string;
  operator_id: string;
  gross_amount_cents: number;
  commission_cents: number;
  operator_amount_cents: number;
  cash_offset: string;
  refund_offset: string;
  executed_at: string | null;
  status: string;
  has_open_dispute: boolean;
  is_adjustment: boolean;
}

@Injectable()
export class PayoutBatchService {
  private readonly logger = new Logger(PayoutBatchService.name);
  private readonly ledger: LedgerRepository;

  constructor(@Inject(DATABASE) private readonly db: Db) {
    this.ledger = new LedgerRepository(db);
  }

  async list(): Promise<PayoutBatchSummary[]> {
    const rows = await this.db.execute<{
      id: string;
      period_start: string;
      period_end: string;
      status: string;
      total_cents: string;
      executed_at: string | null;
      created_at: string;
      operator_count: string;
    }>(sql`
      SELECT pb.id, pb.period_start::text, pb.period_end::text, pb.status::text,
             pb.total_cents::text, pb.executed_at::text, pb.created_at::text,
             count(p.id)::text AS operator_count
      FROM payout_batches pb
      LEFT JOIN payouts p ON p.batch_id = pb.id
      GROUP BY pb.id
      ORDER BY pb.period_start DESC
      LIMIT 100
    `);

    return rows.map((row) => ({
      id: row.id,
      periodStart: row.period_start,
      periodEnd: row.period_end,
      status: row.status,
      totalCents: Number(row.total_cents),
      executedAt: row.executed_at,
      createdAt: row.created_at,
      operatorCount: Number(row.operator_count),
    }));
  }

  async detail(batchId: string): Promise<{ batch: PayoutBatchSummary; lines: PayoutBatchLine[] }> {
    const batches = await this.db.execute<{
      id: string;
      period_start: string;
      period_end: string;
      status: string;
      total_cents: string;
      executed_at: string | null;
      created_at: string;
    }>(sql`
      SELECT id, period_start::text, period_end::text, status::text,
             total_cents::text, executed_at::text, created_at::text
      FROM payout_batches WHERE id = ${batchId}
    `);

    const batch = batches[0];
    if (!batch) throw ApiException.notFound('Payout batch');

    const lines = await this.db.execute<{
      id: string;
      operator_id: string;
      operator_name: string;
      gross_cents: string;
      commission_cents: string;
      cash_offset_cents: string;
      refund_offset_cents: string;
      net_cents: string;
      status: string;
    }>(sql`
      SELECT p.id, p.operator_id, o.legal_name AS operator_name,
             p.gross_cents::text, p.commission_cents::text, p.cash_offset_cents::text,p.refund_offset_cents::text,p.net_cents::text, p.status::text
      FROM payouts p
      JOIN operators o ON o.id = p.operator_id
      WHERE p.batch_id = ${batchId}
      ORDER BY o.legal_name
    `);

    return {
      batch: {
        id: batch.id,
        periodStart: batch.period_start,
        periodEnd: batch.period_end,
        status: batch.status,
        totalCents: Number(batch.total_cents),
        executedAt: batch.executed_at,
        createdAt: batch.created_at,
        operatorCount: lines.length,
      },
      lines: lines.map((line) => ({
        id: line.id,
        operatorId: line.operator_id,
        operatorName: line.operator_name,
        grossCents: Number(line.gross_cents),
        commissionCents: Number(line.commission_cents),
        cashOffsetCents: Number(line.cash_offset_cents),
        refundOffsetCents: Number(line.refund_offset_cents),
        netCents: Number(line.net_cents),
        status: line.status,
      })),
    };
  }

  /**
   * Snapshots every operator's eligible bookings for the period into a new
   * `DRAFT` batch. Nothing is paid yet.
   */
  async createBatch(
    actorId: string,
    periodStart: string,
    periodEnd: string,
  ): Promise<PayoutBatchSummary> {
    const rows = await this.db.execute<PayableRow>(sql`
      SELECT * FROM payout_candidates WHERE (executed_at AT TIME ZONE 'Africa/Casablanca')::date <= ${periodEnd}::date ORDER BY operator_id, booking_id
    `);

    const byOperator = new Map<string, PayableRow[]>();
    for (const row of rows) {
      const bucket = byOperator.get(row.operator_id) ?? [];
      bucket.push(row);
      byOperator.set(row.operator_id, bucket);
    }

    const now = new Date();
    const lines: {
      bookings: PayableRow[];
      cash: number;
      refund: number;
      operatorId: string;
      grossCents: number;
      commissionCents: number;
      netCents: number;
    }[] = [];

    for (const [operatorId, candidateRows] of byOperator) {
      const decision = selectPayable(
        candidateRows.map((row) => ({
          bookingId: row.booking_id,
          operatorAmountCents: Number(row.operator_amount_cents),
          executedAt: row.executed_at ? new Date(row.executed_at) : null,
          status: payoutCandidateStatus(row.status),
          hasOpenDispute: row.has_open_dispute,
          isAdjustment: row.is_adjustment,
        })),
        now,
      );

      // An operator who owes more than they are owed (cash collected on site,
      // a refund at their expense) gets no line: their bookings stay unsettled
      // and the debt is netted off the next batch that has something to pay.
      // Settling them here at zero would write the debt off.
      if (decision.eligible.length === 0 || decision.totalCents <= 0) continue;

      const eligibleIds = new Set(decision.eligible.map((entry) => entry.bookingId));
      const eligibleRows = candidateRows.filter((row) => eligibleIds.has(row.booking_id));

      lines.push({
        bookings: eligibleRows,
        cash: eligibleRows.reduce((n, r) => n + Number(r.cash_offset), 0),
        refund: eligibleRows.reduce((n, r) => n + Number(r.refund_offset), 0),
        operatorId,
        grossCents: eligibleRows.reduce((sum, row) => sum + Number(row.gross_amount_cents), 0),
        commissionCents: eligibleRows.reduce((sum, row) => sum + Number(row.commission_cents), 0),
        netCents: decision.totalCents,
      });
    }

    if (lines.length === 0) {
      throw ApiException.conflict('Rien à régler pour cette période.');
    }

    const totalCents = lines.reduce((sum, line) => sum + line.netCents, 0);

    return this.db.transaction(async (tx) => {
      const [batch] = await tx.execute<{
        id: string;
        period_start: string;
        period_end: string;
        status: string;
        total_cents: string;
        executed_at: string | null;
        created_at: string;
      }>(sql`
        INSERT INTO payout_batches (period_start, period_end, status, total_cents)
        VALUES (${periodStart}::date, ${periodEnd}::date, 'DRAFT', ${totalCents})
        RETURNING id, period_start::text, period_end::text, status::text,
                  total_cents::text, executed_at::text, created_at::text
      `);

      if (!batch) throw new Error('Payout batch insert returned no row');

      for (const line of lines) {
        const [payout] = await tx.execute<{ id: string }>(sql`
          INSERT INTO payouts (batch_id, operator_id, gross_cents, commission_cents,
                                cash_offset_cents, refund_offset_cents, net_cents, status)
          VALUES (${batch.id}, ${line.operatorId}, ${line.grossCents}, ${line.commissionCents},
                  ${line.cash}, ${line.refund}, ${line.netCents}, 'PENDING') RETURNING id
        `);
        await tx.execute(sql`INSERT INTO payout_bookings(payout_id,booking_id,net_cents,cash_offset_cents,refund_offset_cents)
         SELECT ${payout!.id},booking_id,net,cash,refund FROM unnest(${sql.param(line.bookings.map((b) => b.booking_id))}::uuid[],${sql.param(line.bookings.map((b) => Number(b.operator_amount_cents)))}::bigint[],${sql.param(line.bookings.map((b) => Number(b.cash_offset)))}::bigint[],${sql.param(line.bookings.map((b) => Number(b.refund_offset)))}::bigint[]) AS v(booking_id,net,cash,refund)`);
      }

      await tx.execute(sql`
        INSERT INTO audit_log (actor_id, actor_type, action, entity_type, entity_id, diff)
        VALUES (${actorId}, 'ADMIN', 'PAYOUT_BATCH_CREATED', 'payout_batch', ${batch.id},
                ${JSON.stringify({ periodStart, periodEnd, operatorCount: lines.length, totalCents })}::jsonb)
      `);

      this.logger.log(
        { batchId: batch.id, operatorCount: lines.length, totalCents },
        'Payout batch created',
      );

      return {
        id: batch.id,
        periodStart: batch.period_start,
        periodEnd: batch.period_end,
        status: batch.status,
        totalCents: Number(batch.total_cents),
        executedAt: batch.executed_at,
        createdAt: batch.created_at,
        operatorCount: lines.length,
      };
    });
  }

  /**
   * Releases a `DRAFT` batch: one `PAYOUT` ledger entry per operator line,
   * inside the same transaction as the status change, for the same reason a
   * sale's entries are — a batch that reads as executed while the ledger
   * disagrees is not a state this append-only table can ever correct.
   */
  async executeBatch(batchId: string, actorId: string): Promise<PayoutBatchSummary> {
    return this.db.transaction(async (tx) => {
      const batches = await tx.execute<{ id: string; status: string }>(sql`
        SELECT id, status::text AS status FROM payout_batches WHERE id = ${batchId} FOR UPDATE
      `);

      const batch = batches[0];
      if (!batch) throw ApiException.notFound('Payout batch');
      if (batch.status !== 'DRAFT') {
        throw ApiException.conflict('Ce lot a déjà été exécuté ou n’est plus modifiable.');
      }

      // Recheck membership after acquiring booking locks in a stable order.
      await tx.execute(
        sql`SELECT b.id FROM bookings b JOIN payout_bookings m ON m.booking_id=b.id JOIN payouts p ON p.id=m.payout_id WHERE p.batch_id=${batchId} ORDER BY b.id FOR UPDATE OF b`,
      );
      const invalid = await tx.execute(sql`SELECT p.id FROM payouts p
        LEFT JOIN payout_bookings m ON p.id=m.payout_id
        LEFT JOIN payout_candidates c ON c.booking_id=m.booking_id
        WHERE p.batch_id=${batchId} AND (c.booking_id IS NULL OR (NOT c.is_adjustment AND c.status<>'EXECUTED')
          OR c.has_open_dispute OR c.operator_amount_cents<>m.net_cents) LIMIT 1`);
      if (invalid.length)
        throw ApiException.conflict('Lot obsolète ou déjà réglé. Recréez le lot.');
      await tx.execute(
        sql`UPDATE payout_bookings m SET settled=true FROM payouts p WHERE p.id=m.payout_id AND p.batch_id=${batchId}`,
      );
      const lines = await tx.execute<{ id: string; operator_id: string; net_cents: string }>(sql`
        SELECT id, operator_id, net_cents::text FROM payouts
        WHERE batch_id = ${batchId} AND status = 'PENDING'
      `);

      for (const line of lines) {
        const entries = entriesForPayout({
          operatorId: line.operator_id,
          netCents: Number(line.net_cents),
        });

        await this.ledger.appendWithin(tx, entries, { payoutId: line.id });

        await tx.execute(sql`
          UPDATE payouts SET status = 'EXECUTED', executed_at = now(), updated_at = now()
          WHERE id = ${line.id}
        `);
      }

      const [updated] = await tx.execute<{
        id: string;
        period_start: string;
        period_end: string;
        status: string;
        total_cents: string;
        executed_at: string | null;
        created_at: string;
      }>(sql`
        UPDATE payout_batches
        SET status = 'EXECUTED', executed_at = now(), updated_at = now()
        WHERE id = ${batchId}
        RETURNING id, period_start::text, period_end::text, status::text,
                  total_cents::text, executed_at::text, created_at::text
      `);

      if (!updated) throw new Error('Payout batch update returned no row');

      await tx.execute(sql`
        INSERT INTO audit_log (actor_id, actor_type, action, entity_type, entity_id, diff)
        VALUES (${actorId}, 'ADMIN', 'PAYOUT_BATCH_EXECUTED', 'payout_batch', ${batchId},
                ${JSON.stringify({ payoutCount: lines.length, totalCents: Number(updated.total_cents) })}::jsonb)
      `);

      this.logger.log({ batchId, payoutCount: lines.length }, 'Payout batch executed');

      return {
        id: updated.id,
        periodStart: updated.period_start,
        periodEnd: updated.period_end,
        status: updated.status,
        totalCents: Number(updated.total_cents),
        executedAt: updated.executed_at,
        createdAt: updated.created_at,
        operatorCount: lines.length,
      };
    });
  }
}
