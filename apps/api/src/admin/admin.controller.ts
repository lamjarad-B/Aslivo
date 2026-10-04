import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  disputeResolutionSchema,
  disputeStatusChangeSchema,
  promotionCreateSchema,
  reviewModerationSchema,
  type AccessTokenClaims,
  type DisputeResolution,
  type DisputeStatusChange,
  type PromotionCreate,
  type ReviewModeration,
} from '@aslivo/contracts';
import { auditLog, fxRates, hotels, marketingSpend, operators } from '@aslivo/database';
import {
  channelExceedsCeiling,
  costPerBookingCents,
  payoutCandidateStatus,
  selectPayable,
} from '@aslivo/domain';
import { ApiException } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AllowPrincipals, RequireRoles } from '../auth/decorators/roles.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { DATABASE, type Db } from '../database/database.module';
import { DisputeService } from '../disputes/dispute.service';
import { ReviewService } from '../reviews/review.service';
import { ReconciliationService } from './reconciliation.service';
import { PayoutBatchService } from './payout-batch.service';
import { ResourceService } from '../resources/resource.service';
import { SessionRevocationService } from '../auth/session-revocation.service';
import { NotificationService } from '../notifications/notification.service';

/**
 * The back-office.
 *
 * Every route here changes something a person outside the company depends on —
 * whether an operator may sell, whether they get paid, what a channel costs.
 * So two things hold throughout: the action is recorded in the append-only
 * audit log before the caller sees a response, and the roles are narrow.
 *
 * `RequireRoles` is applied per route rather than to the controller. Reading
 * the reconciliation and releasing a payout are different powers, and a support
 * agent needs the first without ever having the second.
 */

const daySchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Une date AAAA-MM-JJ est attendue'),
});

const validationSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  /**
   * Required on a rejection, and free text.
   *
   * An operator told only "rejected" cannot fix anything, will contact support,
   * and the cost lands on the company that wrote the one-word reason.
   */
  reason: z.string().trim().max(1000).optional(),
});

const payoutBatchPeriodSchema = z.object({
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Une date AAAA-MM-JJ est attendue'),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Une date AAAA-MM-JJ est attendue'),
});

const hotelStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']),
});

const hotelBillingSchema = z.object({
  billingModel: z.enum(['COMMISSION_REBATE', 'SUBSCRIPTION']),
  rebateRateBps: z.number().int().min(0).max(10_000).optional(),
});

/**
 * A displayed-currency rate (EF-165, RG-164).
 *
 * The margin is required rather than defaulted. A rate saved with no explicit
 * margin is a rate whose margin somebody has to go and look up, and RG-164 says
 * it is shown to the customer — so it is a number an operator of this form has
 * to have decided, every time.
 */
const fxRateSchema = z.object({
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, 'Code ISO 4217 à trois lettres attendu')
    .refine((value) => value !== 'MAD', 'Le dirham est la devise de règlement'),
  // Units of the target currency for one dirham. Sent as a string so the
  // decimal that reaches the numeric column is the one that was typed.
  referenceRate: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,6})?$/, 'Taux décimal attendu, six décimales au plus')
    .refine((value) => Number(value) > 0, 'Le taux doit être positif'),
  marginBps: z.number().int().min(0).max(1000),
  enabled: z.boolean().default(true),
});

const marketingSpendSchema = z.object({
  channel: z.enum(['SEO', 'DIRECT', 'HOTEL', 'OPERATOR_LINK', 'PAID_ADS', 'SOCIAL']),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amountCents: z.number().int().min(0),
  note: z.string().trim().max(500).optional(),
});

@ApiTags('admin')
@ApiBearerAuth()
@AllowPrincipals('ADMIN')
@Controller('admin')
export class AdminController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly reconciliation: ReconciliationService,
    private readonly reviews: ReviewService,
    private readonly disputes: DisputeService,
    private readonly payoutBatches: PayoutBatchService,
    private readonly resources: ResourceService,
    private readonly sessions: SessionRevocationService,
    private readonly notifications: NotificationService,
  ) {}

  // ---------------------------------------------------------------------------
  // Finance
  // ---------------------------------------------------------------------------

  @Get('reconciliation')
  @RequireRoles('ADMIN', 'OPS')
  @ApiOperation({ summary: 'Reconciles one day three ways (acceptance criterion 9)' })
  async reconcile(@Query(new ZodValidationPipe(daySchema)) query: { day: string }) {
    return this.reconciliation.reconcile(query.day);
  }

  @Get('payouts/preview')
  @RequireRoles('ADMIN', 'OPS')
  @ApiOperation({ summary: 'What would be paid to an operator, and what is withheld' })
  async payoutPreview(@Query('operatorId') operatorId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(operatorId ?? '')) {
      throw ApiException.validation([{ path: 'operatorId', message: 'UUID attendu' }]);
    }

    const rows = await this.db.execute<{
      booking_id: string;
      operator_amount_cents: string;
      executed_at: Date | null;
      status: string;
      has_open_dispute: boolean;
    }>(sql`
      SELECT
        b.id                    AS booking_id,
        b.operator_amount_cents AS operator_amount_cents,
        b.executed_at           AS executed_at,
        b.status::text          AS status,
        -- An open dispute freezes the amount. The payout rule has read this
        -- column since Phase 13, against a hardcoded false, so wiring the real
        -- table in changes what is withheld without touching the decision.
        EXISTS (
          SELECT 1 FROM disputes d
          WHERE d.booking_id = b.id AND d.status NOT IN ('RESOLVED', 'CLOSED')
        )                       AS has_open_dispute
      FROM bookings b
      WHERE b.operator_id = ${operatorId}
        -- Not already settled. A payout aggregates a period rather than listing
        -- bookings, so "settled" means the execution date falls inside a batch
        -- already released to this operator. Without this, every preview would
        -- re-offer bookings that have been paid.
        AND NOT EXISTS (
          SELECT 1
          FROM payouts p
          JOIN payout_batches pb ON pb.id = p.batch_id
          WHERE p.operator_id = b.operator_id
            -- 'EXECUTED', not 'PAID': the payout_status enum has never had a
            -- 'PAID' value, so this exclusion matched nothing until now — every
            -- preview re-offered bookings a batch had already released. Latent
            -- until batch execution existed at all to compare against.
            AND p.status = 'EXECUTED'
            AND b.executed_at IS NOT NULL
            AND (b.executed_at AT TIME ZONE 'Africa/Casablanca')::date
                  BETWEEN pb.period_start AND pb.period_end
        )
      ORDER BY b.executed_at NULLS LAST
      LIMIT 500
    `);

    const decision = selectPayable(
      rows.map((row) => ({
        bookingId: row.booking_id,
        operatorAmountCents: Number(row.operator_amount_cents),
        executedAt: row.executed_at,
        status: payoutCandidateStatus(row.status),
        hasOpenDispute: row.has_open_dispute,
      })),
      new Date(),
    );

    return {
      operatorId,
      totalCents: decision.totalCents,
      eligibleCount: decision.eligible.length,
      // Returned in full: an operator asking why they were paid less than they
      // expected deserves a per-booking answer, not a total.
      excluded: decision.excluded,
    };
  }

  @Get('payouts/batches')
  @RequireRoles('ADMIN', 'OPS')
  @ApiOperation({ summary: 'Payout batches, most recent period first' })
  async listPayoutBatches() {
    return this.payoutBatches.list();
  }

  @Get('payouts/batches/:id')
  @RequireRoles('ADMIN', 'OPS')
  @ApiOperation({ summary: 'A payout batch and the operator lines it covers' })
  async payoutBatchDetail(@Param('id') id: string) {
    return this.payoutBatches.detail(id);
  }

  @Post('payouts/batches')
  @RequireRoles('ADMIN', 'OPS')
  @HttpCode(201)
  @ApiOperation({ summary: 'Snapshots every operator’s eligible bookings into a DRAFT batch' })
  async createPayoutBatch(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(payoutBatchPeriodSchema))
    body: z.infer<typeof payoutBatchPeriodSchema>,
  ) {
    return this.payoutBatches.createBatch(principal.sub, body.periodStart, body.periodEnd);
  }

  @Post('payouts/batches/:id/execute')
  // Narrower than reading a batch: releasing one moves real money, the same
  // separation `disputes/:id/resolution` draws below.
  @RequireRoles('ADMIN')
  @HttpCode(200)
  @ApiOperation({ summary: 'Releases a DRAFT batch: one ledger entry per operator line' })
  async executePayoutBatch(@Principal() principal: AccessTokenClaims, @Param('id') id: string) {
    return this.payoutBatches.executeBatch(id, principal.sub);
  }

  // ---------------------------------------------------------------------------
  // Establishments (EF-297)
  // ---------------------------------------------------------------------------

  @Get('hotels')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @ApiOperation({ summary: 'Every establishment, newest signup first' })
  async listHotels() {
    const rows = await this.db.execute<{
      id: string;
      name: string;
      city: string;
      type: string;
      status: string;
      billing_model: string;
      rebate_rate_bps: number;
      access_slug: string;
      created_at: string;
    }>(sql`
      SELECT id, name, city, type::text, status::text, billing_model::text,
             rebate_rate_bps, access_slug, created_at::text
      FROM hotels
      ORDER BY created_at DESC
      LIMIT 300
    `);

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      city: row.city,
      type: row.type,
      status: row.status,
      billingModel: row.billing_model,
      rebateRateBps: row.rebate_rate_bps,
      accessSlug: row.access_slug,
      createdAt: row.created_at,
    }));
  }

  @Post('hotels/:id/status')
  @RequireRoles('ADMIN', 'OPS')
  @HttpCode(200)
  @ApiOperation({ summary: 'Activates or suspends an establishment' })
  async setHotelStatus(
    @Principal() principal: AccessTokenClaims,
    @Param('id') hotelId: string,
    @Body(new ZodValidationPipe(hotelStatusSchema)) body: { status: 'ACTIVE' | 'SUSPENDED' },
  ) {
    const [before] = await this.db
      .select({ status: hotels.status })
      .from(hotels)
      .where(eq(hotels.id, hotelId))
      .limit(1);

    if (!before) throw ApiException.notFound('Hotel');

    const result = await this.db.transaction(async (tx) => {
      await tx.update(hotels).set({ status: body.status }).where(eq(hotels.id, hotelId));

      await tx.insert(auditLog).values({
        actorId: principal.sub,
        actorType: 'ADMIN',
        action: body.status === 'ACTIVE' ? 'HOTEL_ACTIVATED' : 'HOTEL_SUSPENDED',
        entityType: 'hotel',
        entityId: hotelId,
        diff: { status: { from: before.status, to: body.status } },
      });

      return { hotelId, status: body.status };
    });

    // A suspended desk stops now, not when its staff next sign in. Every
    // receptionist's session is ended; a reinstated one lifts the denylist so
    // the desk is not locked out for the remaining minutes of it.
    const staff = await this.db.execute<{ id: string }>(sql`
      SELECT id FROM hotel_users WHERE hotel_id = ${hotelId}
    `);

    for (const member of staff) {
      if (body.status === 'SUSPENDED') await this.sessions.endAllSessions(member.id);
      else await this.sessions.clear(member.id);
    }

    return result;
  }

  @Post('hotels/:id/billing')
  @RequireRoles('ADMIN')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sets an establishment’s billing model (RG-231)' })
  async setHotelBilling(
    @Principal() principal: AccessTokenClaims,
    @Param('id') hotelId: string,
    @Body(new ZodValidationPipe(hotelBillingSchema))
    body: z.infer<typeof hotelBillingSchema>,
  ) {
    const [before] = await this.db
      .select({ billingModel: hotels.billingModel, rebateRateBps: hotels.rebateRateBps })
      .from(hotels)
      .where(eq(hotels.id, hotelId))
      .limit(1);

    if (!before) throw ApiException.notFound('Hotel');

    return this.db.transaction(async (tx) => {
      await tx
        .update(hotels)
        .set({
          billingModel: body.billingModel,
          ...(body.rebateRateBps === undefined ? {} : { rebateRateBps: body.rebateRateBps }),
        })
        .where(eq(hotels.id, hotelId));

      await tx.insert(auditLog).values({
        actorId: principal.sub,
        actorType: 'ADMIN',
        action: 'HOTEL_BILLING_CHANGED',
        entityType: 'hotel',
        entityId: hotelId,
        diff: { from: before, to: body },
      });

      return { hotelId, billingModel: body.billingModel, rebateRateBps: body.rebateRateBps };
    });
  }

  // ---------------------------------------------------------------------------
  // Operator and experience validation
  // ---------------------------------------------------------------------------

  @Post('operators/:id/validation')
  @RequireRoles('ADMIN', 'OPS')
  @HttpCode(200)
  @ApiOperation({ summary: 'Verifies or rejects an operator after document review' })
  async validateOperator(
    @Principal() principal: AccessTokenClaims,
    @Param('id') operatorId: string,
    @Body(new ZodValidationPipe(validationSchema))
    body: { decision: 'APPROVE' | 'REJECT'; reason?: string },
  ) {
    if (body.decision === 'REJECT' && !body.reason?.trim()) {
      throw ApiException.validation([
        { path: 'reason', message: 'Un motif est obligatoire pour un refus.' },
      ]);
    }

    const status = body.decision === 'APPROVE' ? 'VERIFIED' : 'SUSPENDED';

    const [before] = await this.db
      .select({
        status: operators.status,
        email: operators.email,
        contactName: operators.contactName,
      })
      .from(operators)
      .where(eq(operators.id, operatorId))
      .limit(1);

    if (!before) throw ApiException.notFound('Operator');

    const result = await this.db.transaction(async (tx) => {
      await tx.update(operators).set({ status }).where(eq(operators.id, operatorId));

      // A suspended operator stops selling. The catalogue trusts the
      // experience's own status, so suspending the account alone left every
      // ACTIVE listing on sale — bookable by anyone — while its operator could
      // no longer even sign in to run the departures. Paused rather than
      // delisted: once reinstated, the operator resumes them from their space
      // without going back through review.
      const paused =
        status === 'SUSPENDED'
          ? await tx.execute<{ id: string }>(sql`
              UPDATE experiences SET status = 'PAUSED', updated_at = now()
              WHERE operator_id = ${operatorId} AND status = 'ACTIVE' AND deleted_at IS NULL
              RETURNING id
            `)
          : [];

      // Written inside the same transaction as the change. An audit entry that
      // can be committed separately is one that can go missing exactly when it
      // matters — and the log is append-only, so it cannot be back-filled.
      await tx.insert(auditLog).values({
        actorId: principal.sub,
        actorType: 'ADMIN',
        action: body.decision === 'APPROVE' ? 'OPERATOR_VERIFIED' : 'OPERATOR_REJECTED',
        entityType: 'operator',
        entityId: operatorId,
        diff: {
          status: { from: before.status, to: status },
          reason: body.reason ?? null,
          pausedExperiences: paused.map((row) => row.id),
        },
      });

      return { operatorId, status, pausedExperiences: paused.length };
    });

    // A refusal suspends the account, and a suspended account must stop
    // working now — not keep renewing its session for as long as it likes.
    if (status === 'SUSPENDED') await this.sessions.endAllSessions(operatorId);
    else await this.sessions.clear(operatorId);

    // Told why, in writing. Someone locked out of their account with no
    // explanation calls support, and support then has to find the reason.
    // Only for an operator who had been selling: a first refusal at
    // onboarding is a different message, already given in the document review.
    if (status === 'SUSPENDED' && before.status === 'VERIFIED') {
      await this.notifications
        .send({
          dedupeKey: `operator-suspended:${operatorId}:${Date.now()}`,
          recipientType: 'OPERATOR',
          recipientId: operatorId,
          type: 'OPERATOR_SUSPENDED',
          channel: 'EMAIL',
          message: {
            to: before.email,
            subject: 'Votre compte Aslivo est suspendu',
            text:
              `Bonjour ${before.contactName},\n\n` +
              `Votre compte opérateur a été suspendu pour la raison suivante :\n\n` +
              `${body.reason}\n\n` +
              `Vos expériences sont retirées de la vente le temps de la suspension. ` +
              `Les réservations déjà confirmées ne sont pas annulées : contactez-nous ` +
              `pour convenir de leur exécution.\n`,
          },
        })
        .catch(() => undefined);
    }

    return result;
  }

  @Get('compliance/alerts')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @ApiOperation({ summary: 'Operators and experiences at risk of falling out of compliance' })
  async complianceAlerts(): Promise<
    {
      operatorId: string;
      operatorName: string;
      docType: string | null;
      level: string;
      expiresAt: string | null;
      daysRemaining: number | null;
      experiencesAtRisk: number;
    }[]
  > {
    // The column is `alert_level`, not `level`.
    //
    // Written the other way, this route threw on every call — PostgreSQL
    // rejects the whole statement for an unknown column, so it never returned
    // anything at all. It went unnoticed because nothing could reach it: there
    // was no admin sign-in route until the back office was built, so no caller
    // ever exercised it. The same shape of defect as the reconciliation query
    // that named `entry_type` instead of `type`.
    const rows = await this.db.execute<{
      operator_id: string;
      legal_name: string;
      doc_type: string | null;
      level: string;
      expires_at: string | null;
      days_remaining: string | null;
      at_risk: string;
    }>(sql`
      SELECT
        a.operator_id, o.legal_name, a.doc_type::text AS doc_type,
        a.alert_level::text AS level, a.expires_at::text AS expires_at,
        (a.expires_at - current_date)::text AS days_remaining,
        -- The consequence, not just the date. "Expires in six days" is a diary
        -- entry; "three experiences will be withdrawn from sale" is a reason to
        -- pick up the phone.
        (SELECT count(*) FROM experiences e
         WHERE e.operator_id = a.operator_id AND e.status = 'ACTIVE'
           AND e.deleted_at IS NULL)::text AS at_risk
      FROM compliance_alerts a
      JOIN operators o ON o.id = a.operator_id
      WHERE a.resolved_at IS NULL
      -- Most urgent first: an expiry today needs acting on before one in a
      -- month, and a list sorted by insertion buries it.
      ORDER BY a.expires_at
      LIMIT 200
    `);

    return rows.map((row) => ({
      operatorId: row.operator_id,
      operatorName: row.legal_name,
      docType: row.doc_type,
      level: row.level,
      expiresAt: row.expires_at,
      daysRemaining: row.days_remaining === null ? null : Number(row.days_remaining),
      experiencesAtRisk: Number(row.at_risk),
    }));
  }

  // ---------------------------------------------------------------------------
  // Displayed currencies
  // ---------------------------------------------------------------------------

  @Get('fx-rates')
  @RequireRoles('ADMIN', 'OPS')
  @ApiOperation({ summary: 'Displayed-currency rates and their margins (EF-165)' })
  async listFxRates() {
    const rows = await this.db.select().from(fxRates).orderBy(fxRates.currency);

    return rows.map((row) => ({
      currency: row.currency,
      referenceRate: row.referenceRate,
      marginBps: row.marginBps,
      enabled: row.enabled,
      updatedAt: row.updatedAt,
    }));
  }

  /**
   * Sets the rate for one currency (EF-165, RG-164).
   *
   * A PUT, and an upsert, because there is exactly one live rate per currency:
   * the history of what was displayed is not the record that matters
   * afterwards — what a customer was charged is in dirhams on their booking.
   *
   * Audited like every other back-office change. A rate is a commercial
   * commitment that moves the price shown to every visitor, so who set it and
   * when is not a detail.
   */
  @Put('fx-rates/:currency')
  @RequireRoles('ADMIN')
  @ApiOperation({ summary: 'Sets a displayed-currency rate and its margin (RG-164)' })
  async setFxRate(
    @Principal() principal: AccessTokenClaims,
    @Param('currency') currency: string,
    @Body(new ZodValidationPipe(fxRateSchema)) body: z.infer<typeof fxRateSchema>,
  ) {
    // The path names the resource; the body must agree with it. Accepting a
    // body that disagreed would let one call edit a currency the URL — and so
    // the audit entry — says it did not.
    if (currency.toUpperCase() !== body.currency) {
      throw ApiException.validation([
        { path: 'currency', message: 'Le code dans l’adresse et dans le corps doivent coïncider' },
      ]);
    }

    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select({ referenceRate: fxRates.referenceRate, marginBps: fxRates.marginBps })
        .from(fxRates)
        .where(eq(fxRates.currency, body.currency))
        .limit(1);

      await tx
        .insert(fxRates)
        .values({
          currency: body.currency,
          referenceRate: body.referenceRate,
          marginBps: body.marginBps,
          enabled: body.enabled,
          updatedBy: principal.sub,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: fxRates.currency,
          set: {
            referenceRate: body.referenceRate,
            marginBps: body.marginBps,
            enabled: body.enabled,
            updatedBy: principal.sub,
            // Refreshed on every save, including one that changes nothing:
            // confirming a rate is still right is exactly what keeps it out of
            // the staleness window, and it is a real act.
            updatedAt: new Date(),
          },
        });

      await tx.insert(auditLog).values({
        actorId: principal.sub,
        actorType: 'ADMIN',
        action: 'FX_RATE_SET',
        entityType: 'fx_rate',
        entityId: null,
        diff: {
          currency: body.currency,
          rate: { from: before?.referenceRate ?? null, to: body.referenceRate },
          marginBps: { from: before?.marginBps ?? null, to: body.marginBps },
          enabled: body.enabled,
        },
      });

      return { currency: body.currency, updated: true };
    });
  }

  // ---------------------------------------------------------------------------
  // Marketing budget discipline
  // ---------------------------------------------------------------------------

  @Post('marketing/spend')
  @RequireRoles('ADMIN', 'OPS')
  @HttpCode(201)
  @ApiOperation({ summary: 'Records advertising spend for a channel and period' })
  async recordSpend(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(marketingSpendSchema))
    body: z.infer<typeof marketingSpendSchema>,
  ) {
    try {
      const [row] = await this.db
        .insert(marketingSpend)
        .values({
          channel: body.channel,
          periodStart: body.periodStart,
          periodEnd: body.periodEnd,
          amountCents: BigInt(body.amountCents),
          recordedBy: principal.sub,
          note: body.note ?? null,
        })
        .returning({ id: marketingSpend.id });

      return { id: row?.id };
    } catch (error) {
      // The exclusion constraint refused an overlapping period. Two overlapping
      // rows would be summed, doubling the spend and inverting the very
      // decision this table exists to inform.
      if (String(error).includes('marketing_spend_no_overlap')) {
        throw ApiException.conflict(
          'Une dépense existe déjà pour ce canal sur une période qui chevauche celle-ci. Corrigez la ligne existante plutôt que d’en ajouter une seconde.',
        );
      }
      throw error;
    }
  }

  @Get('marketing/cost-per-booking')
  @RequireRoles('ADMIN', 'OPS')
  @ApiOperation({ summary: 'Cost per booking per channel, against the 34 MAD ceiling' })
  async costPerBooking(@Query('from') from: string, @Query('to') to: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? '')) {
      throw ApiException.validation([{ path: 'from', message: 'Deux dates AAAA-MM-JJ attendues' }]);
    }

    const rows = await this.db.execute<{
      channel: string;
      spend_cents: string;
      bookings: string;
    }>(sql`
      -- Spend and bookings are counted against the same channel vocabulary
      -- (booking_source), which is why the ratio means anything at all.
      WITH spend AS (
        SELECT channel::text AS channel, coalesce(sum(amount_cents), 0) AS spend_cents
        FROM marketing_spend
        WHERE period_start >= ${from}::date AND period_end <= ${to}::date
        GROUP BY channel
      ),
      sold AS (
        SELECT o.source::text AS channel, count(*) AS bookings
        FROM orders o
        WHERE o.confirmed_at >= ${from}::date
          AND o.confirmed_at < (${to}::date + 1)
          AND o.status <> 'CANCELLED'
        GROUP BY o.source
      )
      SELECT
        coalesce(spend.channel, sold.channel)   AS channel,
        coalesce(spend.spend_cents, 0)::text    AS spend_cents,
        coalesce(sold.bookings, 0)::text        AS bookings
      FROM spend
      -- FULL JOIN: a channel with spend and no bookings is the one the rule
      -- exists to catch, and an inner join would hide exactly that row.
      FULL OUTER JOIN sold ON sold.channel = spend.channel
    `);

    return rows.map((row) => {
      const spendCents = Number(row.spend_cents);
      const bookings = Number(row.bookings);

      return {
        channel: row.channel,
        spendCents,
        bookings,
        costPerBookingCents: costPerBookingCents(spendCents, bookings),
        exceedsCeiling: channelExceedsCeiling(spendCents, bookings),
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Pilot dashboard (EF-296)
  // ---------------------------------------------------------------------------

  @Get('insights')
  @RequireRoles('ADMIN', 'OPS')
  @ApiOperation({ summary: 'Volume and revenue by city, category and channel (EF-296)' })
  async insights(@Query('from') from: string, @Query('to') to: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? '')) {
      throw ApiException.validation([{ path: 'from', message: 'Deux dates AAAA-MM-JJ attendues' }]);
    }

    // One scan of the period, grouped three ways in the application rather
    // than three round trips. The three breakdowns must cover exactly the same
    // bookings, or a reader comparing "Marrakech" against "CONCIERGE" is
    // comparing two different populations and will not be told.
    const rows = await this.db.execute<{
      city: string;
      category: string;
      channel: string;
      bookings: string;
      gross_cents: string;
      commission_cents: string;
      travellers: string;
    }>(sql`
      SELECT e.city,
             coalesce(ci.name, c.slug, 'non classé')       AS category,
             b.commission_channel::text                    AS channel,
             count(*)::text                                AS bookings,
             sum(b.gross_amount_cents)::text               AS gross_cents,
             sum(b.commission_cents)::text                 AS commission_cents,
             sum(b.pax_adult + b.pax_child)::text          AS travellers
      FROM bookings b
      JOIN experiences e ON e.id = b.experience_id
      LEFT JOIN categories c ON c.id = e.category_id
      LEFT JOIN category_i18n ci ON ci.category_id = c.id AND ci.lang = 'fr'
      WHERE b.confirmed_at >= ${from}::date
        AND b.confirmed_at < (${to}::date + 1)
        AND b.status::text NOT LIKE 'CANCELLED%'
      GROUP BY e.city, coalesce(ci.name, c.slug, 'non classé'), b.commission_channel
    `);

    const parsed = rows.map((row) => ({
      city: row.city,
      category: row.category,
      channel: row.channel,
      bookings: Number(row.bookings),
      grossCents: Number(row.gross_cents),
      commissionCents: Number(row.commission_cents),
      travellers: Number(row.travellers),
    }));

    const rollUp = (key: 'city' | 'category' | 'channel') => {
      const totals = new Map<
        string,
        { bookings: number; grossCents: number; commissionCents: number }
      >();

      for (const row of parsed) {
        const current = totals.get(row[key]) ?? { bookings: 0, grossCents: 0, commissionCents: 0 };
        current.bookings += row.bookings;
        current.grossCents += row.grossCents;
        current.commissionCents += row.commissionCents;
        totals.set(row[key], current);
      }

      return (
        [...totals.entries()]
          .map(([label, value]) => ({ label, ...value }))
          // Largest first: a pilot dashboard is read to find where the volume is,
          // and alphabetical order buries that under whichever city starts with A.
          .sort((a, b) => b.grossCents - a.grossCents)
      );
    };

    return {
      from,
      to,
      totals: {
        bookings: parsed.reduce((sum, row) => sum + row.bookings, 0),
        grossCents: parsed.reduce((sum, row) => sum + row.grossCents, 0),
        commissionCents: parsed.reduce((sum, row) => sum + row.commissionCents, 0),
        travellers: parsed.reduce((sum, row) => sum + row.travellers, 0),
      },
      byCity: rollUp('city'),
      byCategory: rollUp('category'),
      byChannel: rollUp('channel'),
    };
  }

  // ---------------------------------------------------------------------------
  // Promotions (EF-303)
  // ---------------------------------------------------------------------------

  @Get('promotions')
  @RequireRoles('ADMIN', 'OPS')
  @ApiOperation({ summary: 'Campaigns, with what each has actually cost' })
  async listPromotions() {
    const rows = await this.db.execute<{
      id: string;
      code: string;
      label: string;
      rate_bps: number | null;
      amount_cents: number | null;
      valid_from: string | null;
      valid_to: string | null;
      max_redemptions: number | null;
      redemptions: number;
      funding: string;
      operator_funded_bps: number;
      active: boolean;
      spent_cents: string;
    }>(sql`
      SELECT p.id, p.code, p.label, p.rate_bps, p.amount_cents,
             p.valid_from::text, p.valid_to::text, p.max_redemptions, p.redemptions,
             p.funding::text, p.operator_funded_bps, p.active,
             -- What the platform actually bore, not the headline discount: the
             -- operator's co-funded share is somebody else's cost and adding
             -- the two would overstate every campaign.
             coalesce((SELECT sum(r.platform_cents) FROM promotion_redemptions r
                       WHERE r.promotion_id = p.id), 0)::text AS spent_cents
      FROM promotions p
      ORDER BY p.active DESC, p.created_at DESC
      LIMIT 200
    `);

    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      label: row.label,
      rateBps: row.rate_bps,
      amountCents: row.amount_cents,
      validFrom: row.valid_from,
      validTo: row.valid_to,
      maxRedemptions: row.max_redemptions,
      redemptions: row.redemptions,
      funding: row.funding,
      operatorFundedBps: row.operator_funded_bps,
      active: row.active,
      platformSpentCents: Number(row.spent_cents),
    }));
  }

  @Post('promotions')
  @RequireRoles('ADMIN', 'OPS')
  @HttpCode(201)
  @ApiOperation({ summary: 'Creates a promotional code (EF-303)' })
  async createPromotion(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(promotionCreateSchema)) body: PromotionCreate,
  ) {
    // Through the resource service, which already holds the funding rules the
    // database constraints mirror. A second insert path here would be the one
    // that eventually writes an operator share on a platform-funded campaign.
    const created = await this.resources.createPromotion(body, principal.sub);

    await this.db.insert(auditLog).values({
      actorId: principal.sub,
      actorType: 'ADMIN',
      action: 'PROMOTION_CREATED',
      entityType: 'promotion',
      entityId: created.id,
      diff: { code: created.code, funding: body.funding },
    });

    return created;
  }

  @Post('promotions/:id/active')
  @RequireRoles('ADMIN', 'OPS')
  @HttpCode(200)
  @ApiOperation({ summary: 'Switches a campaign on or off' })
  async setPromotionActive(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(z.object({ active: z.boolean() }))) body: { active: boolean },
  ) {
    // Switched off, never deleted. `promotion_redemptions` references it, and
    // an order priced under a campaign has to stay explicable after the
    // campaign ends.
    const updated = await this.db.execute<{ id: string; code: string }>(sql`
      UPDATE promotions SET active = ${body.active}, updated_at = now()
      WHERE id = ${id} RETURNING id, code
    `);

    if (updated.length === 0) throw ApiException.notFound('Promotion');

    await this.db.insert(auditLog).values({
      actorId: principal.sub,
      actorType: 'ADMIN',
      action: body.active ? 'PROMOTION_ACTIVATED' : 'PROMOTION_DEACTIVATED',
      entityType: 'promotion',
      entityId: id,
      diff: { active: body.active },
    });

    return { id, active: body.active };
  }

  // ---------------------------------------------------------------------------
  // Reference data (EF-300)
  // ---------------------------------------------------------------------------

  @Get('reference')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT', 'CONTENT')
  @ApiOperation({ summary: 'The categories, languages and currencies the platform knows' })
  async reference() {
    const categories = await this.db.execute<{
      id: string;
      slug: string;
      level: number;
      parent_id: string | null;
      name: string | null;
      experiences: string;
    }>(sql`
      SELECT c.id, c.slug, c.level, c.parent_id, i.name,
             (SELECT count(*) FROM experiences e
              WHERE e.category_id = c.id AND e.deleted_at IS NULL)::text AS experiences
      FROM categories c
      LEFT JOIN category_i18n i ON i.category_id = c.id AND i.lang = 'fr'
      ORDER BY c.level, i.name NULLS LAST, c.slug
    `);

    return {
      categories: categories.map((row) => ({
        id: row.id,
        slug: row.slug,
        level: row.level,
        parentId: row.parent_id,
        name: row.name,
        experiences: Number(row.experiences),
      })),
      // Read from the enums rather than a table, because that is where they
      // actually live: adding one is a migration, and a screen that let
      // somebody type a fourth currency would be offering something the
      // database would refuse.
      languages: ['fr', 'en', 'ar', 'es'],
      currencies: ['MAD', 'EUR', 'USD', 'GBP'],
      cancellationPolicyHours: [24, 48, 72],
    };
  }

  // ---------------------------------------------------------------------------
  // Review moderation (EF-301)
  // ---------------------------------------------------------------------------

  @Get('reviews/pending')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @ApiOperation({ summary: 'Reviews awaiting a moderation decision' })
  async pendingReviews(): Promise<
    {
      id: string;
      rating: number;
      title: string | null;
      body: string | null;
      operator_id: string;
      operator_name: string;
      submitted_at: Date;
    }[]
  > {
    const rows = await this.db.execute<{
      id: string;
      rating: number;
      title: string | null;
      body: string | null;
      operator_id: string;
      operator_name: string;
      submitted_at: Date;
    }>(sql`
      SELECT r.id, r.rating, r.title, r.body,
             r.operator_id, o.legal_name AS operator_name, r.submitted_at
      FROM reviews r
      JOIN operators o ON o.id = r.operator_id
      WHERE r.status = 'PENDING'
      ORDER BY r.created_at
      LIMIT 200
    `);

    return rows;
  }

  @Post('reviews/:id/moderation')
  @RequireRoles('ADMIN', 'OPS')
  @HttpCode(200)
  @ApiOperation({ summary: 'Upholds or refuses a reported review' })
  async moderateReview(
    @Principal() principal: AccessTokenClaims,
    @Param('id') reviewId: string,
    @Body(new ZodValidationPipe(reviewModerationSchema)) body: ReviewModeration,
  ) {
    // Through the review service, not with an UPDATE here: moderation has to
    // recompute the operator's standing in the same breath, or a refused review
    // stops being visible while still counting towards a sanction.
    const outcome = await this.reviews.moderateReview(
      reviewId,
      body.action,
      body.reason ?? null,
      principal.sub,
    );

    // Refusing someone's account of their own day out is an act that has to
    // stay answerable — to a colleague, to the traveller, to a regulator.
    await this.db.insert(auditLog).values({
      actorId: principal.sub,
      actorType: 'ADMIN',
      action: body.action === 'REJECT' ? 'REVIEW_REJECTED' : 'REVIEW_UPHELD',
      entityType: 'review',
      entityId: reviewId,
      diff: { status: outcome.status, reason: body.reason ?? null },
    });

    return outcome;
  }

  // ---------------------------------------------------------------------------
  // Disputes (EF-272)
  // ---------------------------------------------------------------------------

  @Get('disputes/overdue')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @ApiOperation({ summary: 'Open disputes past their resolution deadline' })
  async overdueDisputes() {
    return this.disputes.overdue();
  }

  @Get('disputes/:id')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @ApiOperation({ summary: 'One dispute, with its evidence and timeline (EF-272)' })
  async dispute(@Param('id') disputeId: string) {
    return this.disputes.detail(disputeId);
  }

  @Post('disputes/:id/status')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @HttpCode(200)
  @ApiOperation({ summary: 'Moves a dispute between working states' })
  async changeDisputeStatus(
    @Principal() principal: AccessTokenClaims,
    @Param('id') disputeId: string,
    @Body(new ZodValidationPipe(disputeStatusChangeSchema)) body: DisputeStatusChange,
  ) {
    const outcome = await this.disputes.changeStatus(disputeId, body.status);

    // Every other back-office action on a dispute was audited; this one moved
    // its deadline-relevant state without leaving a trace of who did it.
    await this.db.insert(auditLog).values({
      actorId: principal.sub,
      actorType: 'ADMIN',
      action: 'DISPUTE_STATUS_CHANGED',
      entityType: 'dispute',
      entityId: disputeId,
      diff: { status: body.status },
    });

    return outcome;
  }

  @Post('disputes/:id/resolution')
  // Deliberately narrower than the routes above. Reading a dispute and
  // deciding one are different powers: this is the call that moves money, and
  // support must be able to do the first without ever doing the second.
  @RequireRoles('ADMIN', 'OPS')
  @HttpCode(200)
  @ApiOperation({ summary: 'Settles a dispute and moves the money it decided' })
  async resolveDispute(
    @Principal() principal: AccessTokenClaims,
    @Param('id') disputeId: string,
    @Body(new ZodValidationPipe(disputeResolutionSchema)) body: DisputeResolution,
  ) {
    // Through the service: the refund entries have to be written in the same
    // transaction as the status change, or the dispute reads as settled — and
    // the payout unfreezes — while nothing has been debited.
    return this.disputes.resolve(disputeId, body, principal.sub);
  }

  // ---------------------------------------------------------------------------
  // Incidents (EF-187, EF-275)
  // ---------------------------------------------------------------------------

  /**
   * Incidents, the ones nobody has acknowledged first.
   *
   * They were stored and escalated into a log line, and no screen listed them:
   * `acknowledgeIncident` existed with no route in front of it, so an incident
   * could never be marked as handled.
   */
  @Get('incidents')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @ApiOperation({ summary: 'Incidents, unacknowledged and most severe first' })
  async incidents() {
    const rows = await this.db.execute<{
      id: string;
      severity: string;
      reported_by: string;
      description: string;
      created_at: string;
      escalated_at: string | null;
      acknowledged_at: string | null;
      operator_name: string;
      operator_phone: string | null;
      booking_reference: string | null;
    }>(sql`
      SELECT i.id, i.severity::text, i.reported_by::text, i.description,
             i.created_at::text, i.escalated_at::text, i.acknowledged_at::text,
             o.legal_name AS operator_name, o.phone AS operator_phone,
             b.reference AS booking_reference
      FROM incidents i
      JOIN operators o ON o.id = i.operator_id
      LEFT JOIN bookings b ON b.id = i.booking_id
      ORDER BY (i.acknowledged_at IS NULL) DESC,
               CASE i.severity WHEN 'CRITICAL' THEN 0 WHEN 'MAJOR' THEN 1 ELSE 2 END,
               i.created_at DESC
      LIMIT 200
    `);

    return rows.map((row) => ({
      id: row.id,
      severity: row.severity,
      reportedBy: row.reported_by,
      description: row.description,
      createdAt: row.created_at,
      escalatedAt: row.escalated_at,
      acknowledgedAt: row.acknowledged_at,
      operatorName: row.operator_name,
      operatorPhone: row.operator_phone,
      bookingReference: row.booking_reference,
    }));
  }

  @Post('incidents/:id/acknowledge')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @HttpCode(200)
  @ApiOperation({ summary: 'Records that a person has taken an incident in hand' })
  async acknowledgeIncident(@Principal() principal: AccessTokenClaims, @Param('id') id: string) {
    const outcome = await this.disputes.acknowledgeIncident(id, principal.sub);

    await this.db.insert(auditLog).values({
      actorId: principal.sub,
      actorType: 'ADMIN',
      action: 'INCIDENT_ACKNOWLEDGED',
      entityType: 'incident',
      entityId: id,
      diff: {},
    });

    return outcome;
  }

  @Get('operators/:id/disputes')
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @ApiOperation({ summary: 'An operator’s consolidated dispute record' })
  async operatorDisputes(@Param('id') operatorId: string) {
    return this.disputes.operatorRecord(operatorId);
  }

  // ---------------------------------------------------------------------------
  // Audit
  // ---------------------------------------------------------------------------

  @Get('audit')
  @RequireRoles('ADMIN')
  @ApiOperation({ summary: 'The append-only record of administrative action' })
  async audit(@Query('entityId') entityId?: string) {
    const base = this.db
      .select({
        id: auditLog.id,
        actorId: auditLog.actorId,
        action: auditLog.action,
        entityType: auditLog.entityType,
        entityId: auditLog.entityId,
        diff: auditLog.diff,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog);

    const rows = entityId
      ? await base
          .where(eq(auditLog.entityId, entityId))
          .orderBy(desc(auditLog.createdAt))
          .limit(200)
      : await base.orderBy(desc(auditLog.createdAt)).limit(200);

    return rows;
  }
}
