import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  documentRegistrationSchema,
  documentUploadUrlSchema,
  operatorRegistrationSchema,
  type AccessTokenClaims,
  type DocumentRegistration,
  type DocumentUploadUrl,
  type OperatorRegistration,
} from '@aslivo/contracts';
import { operatorDocuments, operators } from '@aslivo/database';
import { ApiException, ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AllowPrincipals } from '../auth/decorators/roles.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { DATABASE, type Db } from '../database/database.module';
import { DocumentStorageService } from './document-storage.service';

/**
 * Operator onboarding and profile.
 *
 * Registration is open: an operator signs up, then uploads documents, then a
 * human verifies them. Gating signup behind verification would mean the first
 * thing a prospective operator meets is a wait, and the acquisition cost of
 * getting them there is already spent.
 */
@ApiTags('operator')
@Controller('operator')
export class OperatorController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly rateLimit: RateLimitService,
    private readonly documents: DocumentStorageService,
  ) {}

  @Public()
  @Post('registration')
  @HttpCode(201)
  @ApiOperation({ summary: 'Registers an operator, pending document verification' })
  async register(
    @Body(new ZodValidationPipe(operatorRegistrationSchema)) body: OperatorRegistration,
    @ClientIp() clientIp: string,
  ): Promise<{ operatorId: string; status: string }> {
    // Open registration, writing a row, telling the caller whether an address
    // is already known. Each of those is right on its own; together and
    // unbudgeted they are a way to fill the operators table and to test a list
    // of addresses against it. Five a day from one IP is far above what a
    // person registering their own business needs.
    await this.rateLimit.consume(
      'operator-registration',
      clientIp,
      RATE_LIMITS.operatorRegistration,
    );

    // On lower(email), matching the unique index, so this check and the
    // constraint behind it agree on what "the same address" means.
    const existing = await this.db
      .select({ id: operators.id })
      .from(operators)
      .where(eq(sql`lower(${operators.email})`, body.email))
      .limit(1);

    // The email is the sign-in identity, so it has to be unique. Saying so
    // plainly is right here: the person is registering their own business and
    // needs to know the address is already taken, not be left guessing.
    if (existing[0]) {
      throw ApiException.conflict('Ce courriel est déjà associé à un compte opérateur.');
    }

    const [created] = await this.db
      .insert(operators)
      .values({
        legalName: body.legalName,
        legalForm: body.legalForm,
        contactName: body.contactName,
        phone: body.phone,
        email: body.email,
        city: body.city,
        // Captured now or never: once an operator is selling through the
        // platform there is no way to recover what their occupancy was before,
        // and the "+25% fill rate" indicator has nothing to measure against.
        baselineFillRatePct:
          body.baselineFillRatePct === undefined ? null : body.baselineFillRatePct.toFixed(2),
        status: 'PENDING',
      })
      .returning({ id: operators.id, status: operators.status });

    if (!created) throw new Error('Operator insert returned no row');

    return { operatorId: created.id, status: created.status };
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Get('me')
  @ApiOperation({ summary: 'Returns the signed-in operator and their onboarding state' })
  async profile(@Principal() principal: AccessTokenClaims) {
    const [operator] = await this.db
      .select({
        id: operators.id,
        legalName: operators.legalName,
        contactName: operators.contactName,
        phone: operators.phone,
        email: operators.email,
        city: operators.city,
        status: operators.status,
        baselineFillRatePct: operators.baselineFillRatePct,
        shareToken: operators.shareToken,
      })
      .from(operators)
      .where(eq(operators.id, principal.sub))
      .limit(1);

    if (!operator) throw ApiException.notFound('Operator');

    const documents = await this.db
      .select({
        id: operatorDocuments.id,
        docType: operatorDocuments.docType,
        status: operatorDocuments.status,
        rejectionReason: operatorDocuments.rejectionReason,
        expiresAt: operatorDocuments.expiresAt,
      })
      .from(operatorDocuments)
      .where(eq(operatorDocuments.operatorId, principal.sub))
      .orderBy(desc(operatorDocuments.createdAt));

    return {
      ...operator,
      documents,
      // Tells the client exactly what is still missing, so the interface can
      // name the next step instead of showing a generic "pending" badge that
      // gives an operator nothing to act on.
      missingDocuments: missingFor(
        documents
          .filter((d) => d.status === 'PENDING' || d.status === 'VALID')
          .map((d) => d.docType),
      ),
    };
  }

  /**
   * Replaces the operator's share link (EF-206).
   *
   * The old token stops working the moment this returns, which is the point: a
   * link that reached a coupon aggregator or a competitor's page is withdrawn
   * by rotating it, not by asking anybody to take it down. Bookings already
   * made under the old one keep the zero rate they were priced at — the rate is
   * frozen on the booking at confirmation, so nothing retroactively changes.
   */
  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Post('share-link/rotate')
  @HttpCode(200)
  @ApiOperation({ summary: 'Issues a new share link, retiring the old one (EF-206)' })
  async rotateShareLink(@Principal() principal: AccessTokenClaims) {
    // Generated by the database, from the same source the migration used, so
    // there is one definition of what one of these looks like.
    const [row] = await this.db.execute<{ share_token: string }>(sql`
      UPDATE operators
      SET share_token = translate(encode(gen_random_bytes(24), 'base64'), '+/=', '-_')
      WHERE id = ${principal.sub}
      RETURNING share_token
    `);

    if (!row) throw ApiException.notFound('Operator');

    return { shareToken: row.share_token };
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Get('dashboard')
  @ApiOperation({ summary: 'Bookings, revenue, fill rate and rating for a month (EF-203)' })
  async dashboard(@Principal() principal: AccessTokenClaims, @Query('month') month?: string) {
    const period = /^\d{4}-\d{2}$/.test(month ?? '')
      ? month!
      : new Date().toISOString().slice(0, 7);

    // `operator_amount_cents`, not gross. An operator's dashboard should show
    // what reaches them, and a headline built on gross reads as a larger number
    // than any payout will ever be.
    const [totals] = await this.db.execute<{
      bookings: string;
      cancelled: string;
      revenue_cents: string;
      travellers: string;
    }>(sql`
      SELECT
        count(*) FILTER (WHERE b.status::text NOT LIKE 'CANCELLED%')::text        AS bookings,
        count(*) FILTER (WHERE b.status::text LIKE 'CANCELLED%')::text            AS cancelled,
        coalesce(sum(b.operator_amount_cents)
                 FILTER (WHERE b.status::text NOT LIKE 'CANCELLED%'), 0)::text    AS revenue_cents,
        coalesce(sum(b.pax_adult + b.pax_child)
                 FILTER (WHERE b.status::text NOT LIKE 'CANCELLED%'), 0)::text    AS travellers
      FROM bookings b
      WHERE b.operator_id = ${principal.sub}
        AND to_char(b.confirmed_at AT TIME ZONE 'Africa/Casablanca', 'YYYY-MM') = ${period}
    `);

    // Seats sold against seats offered, over departures in the month that have
    // already left. Counting future departures would drag the rate towards zero
    // as the month opens and tell an operator nothing they can act on.
    const [fill] = await this.db.execute<{ offered: string; taken: string }>(sql`
      SELECT coalesce(sum(s.capacity_total), 0)::text                        AS offered,
             coalesce(sum(s.capacity_booked + s.capacity_external), 0)::text AS taken
      FROM availability_slots s
      JOIN experiences e ON e.id = s.experience_id
      WHERE e.operator_id = ${principal.sub}
        AND s.starts_at < now()
        AND to_char(s.starts_at AT TIME ZONE 'Africa/Casablanca', 'YYYY-MM') = ${period}
    `);

    const [operator] = await this.db
      .select({ ratingAvg: operators.ratingAvg, baseline: operators.baselineFillRatePct })
      .from(operators)
      .where(eq(operators.id, principal.sub))
      .limit(1);

    const offered = Number(fill?.offered ?? 0);
    const taken = Number(fill?.taken ?? 0);

    return {
      month: period,
      bookings: Number(totals?.bookings ?? 0),
      cancelled: Number(totals?.cancelled ?? 0),
      revenueCents: Number(totals?.revenue_cents ?? 0),
      travellers: Number(totals?.travellers ?? 0),
      // Null rather than zero when nothing has departed: "0 %" and "no
      // departures yet" are different facts, and only one of them is bad news.
      fillRatePct: offered === 0 ? null : Math.round((taken / offered) * 1000) / 10,
      /** What they declared at signup — the "+25 %" indicator's own baseline. */
      baselineFillRatePct: operator?.baseline === null ? null : Number(operator?.baseline),
      ratingAverage: operator?.ratingAvg === null ? null : Number(operator?.ratingAvg),
    };
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Get('payouts')
  @ApiOperation({ summary: 'The operator’s own settlement history (EF-207)' })
  async payouts(@Principal() principal: AccessTokenClaims) {
    const rows = await this.db.execute<{
      id: string;
      period_start: string;
      period_end: string;
      gross_cents: string;
      commission_cents: string;
      net_cents: string;
      status: string;
      executed_at: string | null;
    }>(sql`
      SELECT p.id, pb.period_start::text, pb.period_end::text,
             p.gross_cents::text, p.commission_cents::text, p.net_cents::text,
             p.status::text, p.executed_at::text
      FROM payouts p
      JOIN payout_batches pb ON pb.id = p.batch_id
      WHERE p.operator_id = ${principal.sub}
      ORDER BY pb.period_start DESC
      LIMIT 60
    `);

    return rows.map((row) => ({
      id: row.id,
      periodStart: row.period_start,
      periodEnd: row.period_end,
      grossCents: Number(row.gross_cents),
      commissionCents: Number(row.commission_cents),
      netCents: Number(row.net_cents),
      status: row.status,
      executedAt: row.executed_at,
    }));
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Get('invoices')
  @ApiOperation({ summary: 'Invoices issued to or by the operator (EF-208)' })
  async invoices(@Principal() principal: AccessTokenClaims) {
    // Reached through the bookings, because an invoice belongs to a booking
    // rather than to an operator directly — and scoping by the booking is what
    // keeps another operator's numbering out of this list.
    const rows = await this.db.execute<{
      id: string;
      number: string;
      issuer_type: string;
      amount_cents: string;
      vat_cents: string | null;
      issued_at: string;
      booking_reference: string;
    }>(sql`
      SELECT i.id, i.number, i.issuer_type::text, i.amount_cents::text,
             i.vat_cents::text, i.issued_at::text, b.reference AS booking_reference
      FROM invoices i
      JOIN bookings b ON b.id = i.booking_id
      WHERE b.operator_id = ${principal.sub}
      ORDER BY i.issued_at DESC
      LIMIT 200
    `);

    return rows.map((row) => ({
      id: row.id,
      number: row.number,
      issuerType: row.issuer_type,
      amountCents: Number(row.amount_cents),
      vatCents: row.vat_cents === null ? null : Number(row.vat_cents),
      issuedAt: row.issued_at,
      bookingReference: row.booking_reference,
    }));
  }

  // ---------------------------------------------------------------------------
  // Compliance documents (EF-201)
  // ---------------------------------------------------------------------------

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Post('documents/upload-url')
  @HttpCode(200)
  @ApiOperation({ summary: 'A one-time target to upload a compliance document to' })
  async documentUploadUrl(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(documentUploadUrlSchema)) body: DocumentUploadUrl,
  ) {
    // The file never passes through the API: it goes straight from the
    // operator's browser to storage, and only the key comes back here.
    return this.documents.presign(principal.sub, body.contentType);
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Post('documents')
  @HttpCode(201)
  @ApiOperation({ summary: 'Registers an uploaded document against the operator’s file' })
  async registerDocument(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(documentRegistrationSchema)) body: DocumentRegistration,
  ) {
    const inspected = await this.documents.inspect(body.storageKey, principal.sub);

    // PENDING, always. Nothing an operator uploads becomes VALID by uploading
    // it — a document that verified itself would make the whole compliance
    // check decorative, which is the one thing this platform sells that the
    // international catalogues do not.
    const [created] = await this.db
      .insert(operatorDocuments)
      .values({
        operatorId: principal.sub,
        docType: body.docType,
        fileUrl: body.storageKey,
        fileHashSha256: inspected.sha256,
        issuedAt: body.issuedAt ?? null,
        expiresAt: body.expiresAt ?? null,
        status: 'PENDING',
      })
      .returning({ id: operatorDocuments.id, status: operatorDocuments.status });

    if (!created) throw new Error('Document insert returned no row');

    return { id: created.id, status: created.status, fileSize: inspected.fileSize };
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Get('documents/:id/link')
  @ApiOperation({ summary: 'A short-lived link to re-read one’s own document' })
  async documentLink(@Principal() principal: AccessTokenClaims, @Param('id') id: string) {
    // Scoped to the signed-in operator in the WHERE clause, not after the read:
    // these are private objects, and a link to one is a link anybody holding it
    // can open for as long as it lives.
    const [document] = await this.db
      .select({ fileUrl: operatorDocuments.fileUrl })
      .from(operatorDocuments)
      .where(and(eq(operatorDocuments.id, id), eq(operatorDocuments.operatorId, principal.sub)))
      .limit(1);

    if (!document) throw ApiException.notFound('Document');

    return { url: await this.documents.readUrl(document.fileUrl) };
  }
}

/**
 * Documents every operator must hold before publishing.
 *
 * `GUIDE_LICENSE` is deliberately absent: it is required per experience, not
 * per operator, and only when the experience is guided (RG-101). Demanding it
 * of an operator who runs unguided rentals would block them for no reason.
 */
const ALWAYS_REQUIRED = ['RC', 'RCP_INSURANCE', 'RIB'] as const;

function missingFor(held: string[]): string[] {
  const seen = new Set(held);
  return ALWAYS_REQUIRED.filter((docType) => !seen.has(docType));
}
