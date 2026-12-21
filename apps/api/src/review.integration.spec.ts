import { vi } from 'vitest';
import { PaymentProviderRegistry, FakePaymentProvider } from '@aslivo/integrations';
import { createOrderSchema } from '@aslivo/contracts';
import { CheckoutPricingService } from './checkout/pricing.service';
import { CheckoutService } from './checkout/checkout.service';
import { CatalogService } from './catalog/catalog.service';
import { NotificationService } from './notifications/notification.service';
import { PaymentService } from './payments/payment.service';
import { SettlementService } from './payments/settlement.service';
import { InvoicingService } from './payments/invoicing.service';
import { RefundService } from './payments/refund.service';
import { PrivacyService } from './privacy/privacy.service';
import { randomInt, randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { createDatabase, type Database } from '@aslivo/database';
import { pricingRuleSchema } from '@aslivo/contracts';
import { ExperienceService } from './operator/experience.service';
import type { JobDispatcher } from './queue/job-dispatcher.service';
import { PayoutBatchService } from './admin/payout-batch.service';
import { ResourceService } from './resources/resource.service';
import { DisputeService } from './disputes/dispute.service';
import { ComplianceJob } from './compliance/compliance.job';
import { loadComplianceFile } from './compliance/publication-guard';
import { CatalogReviewController } from './admin/catalog-review.controller';
import { partyPrice } from './catalog/party-price';

// These fixtures create append-only records. Only use the disposable Compose database.
const url = process.env.DATABASE_URL;
describe.skipIf(!url || !url.endsWith('/aslivo_test') || !process.env.DATABASE_MIGRATION_URL)(
  'catalogue and settlement',
  () => {
    let db: Database, close: () => Promise<void>, operator: string, id: string;
    const actor = randomUUID();
    beforeAll(async () => {
      const connection = createDatabase({ url: url! });
      db = connection.db;
      close = () => connection.client.end();
      const [o] = await db.execute<{ id: string }>(
        sql`INSERT INTO operators(email,legal_name,contact_name,phone,city,status) VALUES(gen_random_uuid()::text||'@test.invalid','Test','Test','+212600000000','Safi','PENDING') RETURNING id`,
      );
      operator = o!.id;
      const [e] = await db.execute<{ id: string }>(
        sql`INSERT INTO experiences(operator_id,slug,city,duration_minutes,min_pax,max_pax,requires_guide_license) VALUES(${operator},gen_random_uuid()::text,'Safi',60,1,10,true) RETURNING id`,
      );
      id = e!.id;
      await db.execute(
        sql`INSERT INTO availability_slots(experience_id,starts_at,capacity_total) VALUES(${id},'2020-03-01 10:00+00',8)`,
      );
    });
    afterAll(async () => close?.());
    it('submits pending pictures and verifies both the operator and approved pictures at publication', async () => {
      const service = new ExperienceService(db, {} as JobDispatcher);
      const review = new CatalogReviewController(db, service);
      await db.execute(
        sql`INSERT INTO operator_documents(operator_id,doc_type,status,expires_at,file_url,file_hash_sha256) SELECT ${operator},v::document_type,'VALID',current_date+365,'document',repeat('0',64) FROM unnest(ARRAY['RC','RCP_INSURANCE','GUIDE_LICENSE']) v`,
      );
      await service.update(operator, id, {
        content: {
          lang: 'fr',
          title: 'Visite de Safi',
          summary: 'Une visite guidée',
          description: 'Une longue description. '.repeat(8),
          included: ['Transport'],
        },
      } as Parameters<typeof service.update>[2]);
      const price = pricingRuleSchema.parse({ priceAdultCents: 30000 });
      const first = await service.setPricing(operator, id, price);
      await expect(service.setPricing(operator, id, price)).rejects.toMatchObject({ status: 409 });
      await service.setPricing(operator, id, { ...price, priceAdultCents: 32000 }, first.id);
      await service.generateSlots(operator, id, {
        startTime: '09:30',
        daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
        validFrom: '2034-06-01',
        validTo: '2034-06-03',
        capacity: 8,
        cutoffMinutes: 120,
      });
      const slots = await db.execute<{ local: string; cutoff_minutes: number; total: string }>(
        sql`SELECT to_char(s.starts_at AT TIME ZONE 'Africa/Casablanca','HH24:MI') AS local,s.cutoff_minutes,party.total FROM experiences e JOIN availability_slots s ON s.experience_id=e.id JOIN pricing_rules r ON r.experience_id=e.id ${partyPrice(2)} WHERE e.id=${id} AND s.starts_at>now()`,
      );
      expect(slots).toHaveLength(3);
      expect(
        slots.every(
          (s) => s.local === '09:30' && s.cutoff_minutes === 120 && Number(s.total) === 64000,
        ),
      ).toBe(true);
      const pics = await db.execute<{ id: string }>(
        sql`INSERT INTO experience_media(experience_id,url,is_portrait,position) SELECT ${id},'https://example.invalid/'||n,n=1,n FROM generate_series(1,5)n RETURNING id`,
      );
      expect((await service.list(operator))[0]?.readiness.ready).toBe(true);
      await service.submit(operator, id);
      await expect(service.update(operator, id, { city: 'Fès' })).rejects.toThrow();
      const version = (await review.submission(id)).version;
      const publish = () => service.transition(id, 'IN_REVIEW', 'ACTIVE', 'ADMIN', { version });
      await expect(publish()).rejects.toThrow(/vérifié/);
      await db.execute(sql`UPDATE operators SET status='VERIFIED' WHERE id=${operator}`);
      await expect(publish()).rejects.toThrow(/photos/);
      for (const picture of pics)
        await review.decideMedia({ sub: actor, typ: 'ADMIN', role: 'ADMIN', ver: 0 }, picture.id, {
          decision: 'APPROVE',
          version,
        });
      await expect(publish()).resolves.toEqual({ status: 'ACTIVE' });
      await expect(
        review.decideMedia({ sub: actor, typ: 'ADMIN', role: 'ADMIN', ver: 0 }, pics[0]!.id, {
          decision: 'REJECT',
          version,
          reason: 'Test obsolete',
        }),
      ).rejects.toMatchObject({ status: 409 });
    });
    it('reuses the order and payment, flags a mismatch and refunds a capture after abandonment', async () => {
      for (const key of [
        'S3_ACCESS_KEY',
        'S3_SECRET_KEY',
        'VOUCHER_SIGNING_SECRET',
        'PAYMENT_WEBHOOK_SECRET',
      ])
        vi.stubEnv(key, randomUUID());
      try {
        const [e] = await db.execute<{ id: string }>(
          sql`INSERT INTO experiences(operator_id,slug,city,duration_minutes,min_pax,max_pax,status) VALUES(${operator},gen_random_uuid()::text,'Safi',60,1,10,'ACTIVE') RETURNING id`,
        );
        const service = new ExperienceService(db, {} as JobDispatcher);
        await service.setPricing(
          operator,
          e!.id,
          pricingRuleSchema.parse({ priceAdultCents: 30000 }),
        );
        const [slot] = await db.execute<{ id: string }>(
          sql`INSERT INTO availability_slots(experience_id,starts_at,capacity_total) VALUES(${e!.id},now()+interval '60 days',10) RETURNING id`,
        );
        const provider = new FakePaymentProvider(randomUUID(), 'test');
        const registry = new PaymentProviderRegistry({ CMI: provider });
        const report = vi.fn().mockResolvedValue(undefined);
        const refunds = new RefundService(db, registry, { report });
        const settlement = new SettlementService(
          db,
          { deliverVoucher: async () => undefined } as never,
          new InvoicingService(),
          refunds,
        );
        const checkout = new CheckoutService(
          db,
          new CheckoutPricingService(db, new CatalogService(db)),
          registry,
        );
        const payments = new PaymentService(db, registry, settlement, { report });
        const input = createOrderSchema.parse({
          idempotencyKey: randomUUID(),
          lines: [{ slotId: slot!.id, adults: 2 }],
          traveller: {
            fullName: 'Test Test',
            email: 'test@example.invalid',
            phone: '+212600000000',
          },
          acceptTerms: true,
        });
        const { orderId } = await checkout.create(input);
        expect((await checkout.create(input)).orderId).toBe(orderId);
        const pay = () =>
          payments.start(orderId, { method: 'CARD_MA', returnUrl: 'http://localhost:3000/fr/' });
        const a = await pay(),
          b = await pay();
        expect(a.paymentId).toBe(b.paymentId);
        const [row] = await db.execute<{ provider_ref: string }>(
          sql`SELECT provider_ref FROM payments WHERE id=${a.paymentId}`,
        );
        const event = {
          eventId: randomUUID(),
          type: 'PAYMENT_CAPTURED' as const,
          paymentRef: row!.provider_ref,
          amountCents: a.amountCents,
          currency: 'MAD',
        };
        await payments.apply({ ...event, amountCents: 1 }, 'CMI');
        expect(report).toHaveBeenCalledOnce();
        await checkout.abandon(orderId);
        await payments.apply(event, 'CMI');
        await payments.apply(event, 'CMI');
        const returns = await db.execute(
          sql`SELECT id FROM refunds WHERE payment_id=${a.paymentId} AND executed_at IS NOT NULL`,
        );
        expect(returns).toHaveLength(1);
      } finally {
        vi.unstubAllEnvs();
      }
    });
    it('reclaims a failed voucher delivery once after an SMTP interruption', async () => {
      const send = vi
        .fn()
        .mockRejectedValueOnce(new Error('SMTP'))
        .mockResolvedValue({ messageId: randomUUID() });
      const notifications = new NotificationService(
        db,
        { send, channel: 'EMAIL' } as never,
        {} as never,
      );
      const request = {
        dedupeKey: randomUUID(),
        recipientType: 'CUSTOMER' as const,
        recipientId: null,
        type: 'VOUCHER',
        channel: 'EMAIL' as const,
        message: { to: 'test@example.invalid', subject: 'test', text: 'test' },
      };
      expect((await notifications.send(request)).status).toBe('FAILED');
      const results = await Promise.all([notifications.send(request), notifications.send(request)]);
      expect(results.map((r) => r.status).sort()).toEqual(['SENT', 'SKIPPED']);
      expect(send).toHaveBeenCalledTimes(2);
    });
    it('settles a delayed cash booking once, netting its debt and a refund debit', async () => {
      const [customer] = await db.execute<{ id: string }>(
        sql`INSERT INTO customers(full_name,phone) VALUES('Test','+212600000000') RETURNING id`,
      );
      const [order] = await db.execute<{ id: string }>(
        sql`INSERT INTO orders(reference,customer_id,source,channel,status,gross_amount_cents,payment_method) VALUES(gen_random_uuid()::text,${customer!.id},'HOTEL','CONCIERGE','CONFIRMED',100000,'CASH_ONSITE') RETURNING id`,
      );
      const [b] = await db.execute<{ id: string }>(
        sql`INSERT INTO bookings(order_id,reference,experience_id,operator_id,slot_id,customer_id,status,commission_channel,commission_rate_bps,pax_adult,gross_amount_cents,commission_cents,operator_amount_cents,executed_at) SELECT ${order!.id},gen_random_uuid()::text,${id},${operator},s.id,${customer!.id},'EXECUTED','CONCIERGE',2200,1,100000,22000,78000,'2001-01-03' FROM availability_slots s WHERE s.experience_id=${id} LIMIT 1 RETURNING id`,
      );
      await db.execute(
        sql`INSERT INTO ledger_entries(entity_type,entity_id,direction,type,amount_cents,balance_after_cents,booking_id) VALUES('OPERATOR',${operator},'DEBIT','CASH_OFFSET',100000,-22000,${b!.id}),('OPERATOR',${operator},'DEBIT','REFUND',500,-22500,${b!.id})`,
      );
      // A card booking the same month: the cash debt is netted off it, rather
      // than settled on its own at zero and forgotten.
      await db.execute(
        sql`INSERT INTO bookings(order_id,reference,experience_id,operator_id,slot_id,customer_id,status,commission_channel,commission_rate_bps,pax_adult,gross_amount_cents,commission_cents,operator_amount_cents,executed_at) SELECT ${order!.id},gen_random_uuid()::text,${id},${operator},s.id,${customer!.id},'EXECUTED','CONCIERGE',2200,1,100000,22000,78000,'2001-01-04' FROM availability_slots s WHERE s.experience_id=${id} LIMIT 1`,
      );
      const payouts = new PayoutBatchService(db);
      const draft = () => payouts.createBatch(actor, '2001-02-01', '2001-02-28');
      const a = await draft(),
        c = await draft();
      const { lines } = await payouts.detail(a.id);
      expect(lines.find((line) => line.operatorId === operator)).toMatchObject({
        cashOffsetCents: 100000,
        refundOffsetCents: 500,
        netCents: 55500,
      });
      const results = await Promise.allSettled(
        [a, c].map((batch) => payouts.executeBatch(batch.id, actor)),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    });
    it('issues two invoices once, caps manual refunds and erases both profiles after email verification', async () => {
      const email = randomUUID() + '@test.invalid',
        reference = randomUUID().toUpperCase(),
        code = randomUUID();
      const customers = await db.execute<{ id: string }>(
        sql`INSERT INTO customers(full_name,email) VALUES('One',${email}),('Two',${email.toUpperCase()}) RETURNING id`,
      );
      const customer = customers[0]!.id;
      const [order] = await db.execute<{ id: string }>(
        sql`INSERT INTO orders(reference,customer_id,source,channel,status,gross_amount_cents,payment_method) VALUES(gen_random_uuid()::text,${customer},'HOTEL','CONCIERGE','CONFIRMED',100000,'CASH_ONSITE') RETURNING id`,
      );
      const [b] = await db.execute<{ id: string }>(
        sql`INSERT INTO bookings(order_id,reference,experience_id,operator_id,slot_id,customer_id,status,commission_channel,commission_rate_bps,pax_adult,gross_amount_cents,commission_cents,operator_amount_cents) SELECT ${order!.id},${reference},${id},${operator},s.id,${customer},'CONFIRMED','CONCIERGE',2200,1,100000,22000,78000 FROM availability_slots s WHERE s.experience_id=${id} LIMIT 1 RETURNING id`,
      );
      const bookingId = b!.id;
      const invoices = new InvoicingService(),
        refunds = new RefundService(db, {} as never, {} as never);
      const issue = () =>
        db.transaction((tx) =>
          invoices.issueForBooking(tx, {
            bookingId,
            orderId: order!.id,
            grossAmountCents: 100000,
            commissionCents: 22000,
            hotelRebateCents: 0,
            discountCents: 0,
          }),
        );
      await Promise.all([issue(), issue()]);
      const refund = (amountCents: number) =>
        db.transaction((tx) =>
          refunds.manualWithin(tx, {
            bookingId,
            amountCents,
            reason: 'test',
            idempotencyKey: randomUUID(),
          }),
        );
      await refund(30000);
      await expect(refund(70001)).rejects.toMatchObject({ status: 409 });
      await refund(70000);
      const credits = await db.execute<{ due: string; total: string }>(
        sql`SELECT i.amount_cents AS due,sum(c.amount_cents) AS total FROM credit_notes c JOIN invoices i ON i.id=c.invoice_id WHERE i.booking_id=${bookingId} GROUP BY i.id`,
      );
      expect(credits).toHaveLength(2);
      expect(credits.every((r) => Number(r.due) === Number(r.total))).toBe(true);
      await db.execute(
        sql`INSERT INTO vouchers(booking_id,short_code,qr_code) VALUES(${bookingId},${code},gen_random_uuid()::text)`,
      );
      const files: string[] = [];
      const privacy = new PrivacyService(
        db,
        { verifyCode: async (_: string, value: string) => value === '123456' } as never,
        {} as never,
        { remove: async (key: string) => files.push(key) } as never,
      );
      await expect(privacy.eraseSubject(reference, code, '000000')).rejects.toMatchObject({
        status: 401,
      });
      expect((await privacy.exportSubject(reference, code, '123456')).profiles).toHaveLength(2);
      await privacy.eraseSubject(reference, code, '123456');
      expect(files).toEqual(['vouchers/' + reference + '.pdf']);
      expect(
        await db.execute(sql`SELECT id FROM customers WHERE lower(email)=${email}`),
      ).toHaveLength(0);
      expect(
        await db.execute(sql`SELECT id FROM vouchers WHERE booking_id=${bookingId}`),
      ).toHaveLength(0);
    });
  },
);

// Follow-up of the December 2026 review: what the first round of fixes left
// open. These fixtures create append-only records; only the disposable Compose
// database is used.

describe.skipIf(!url || !url.endsWith('/aslivo_test') || !process.env.DATABASE_MIGRATION_URL)(
  'review follow-up',
  () => {
    let db: Database, close: () => Promise<void>, experience: string, customer: string;
    const slots: string[] = [];
    const actor = randomUUID();
    const one = async (query: SQL) => (await db.execute<{ id: string }>(query))[0]!.id;
    const newOperator = () =>
      one(
        sql`INSERT INTO operators(email,legal_name,contact_name,phone,city,status) VALUES(gen_random_uuid()::text||'@test.invalid','Suivi','Suivi','+212600000000','Safi','VERIFIED') RETURNING id`,
      );

    beforeAll(async () => {
      const connection = createDatabase({ url: url! });
      db = connection.db;
      close = () => connection.client.end();
      const operator = await newOperator();
      experience = await one(
        sql`INSERT INTO experiences(operator_id,slug,city,duration_minutes,min_pax,max_pax,status) VALUES(${operator},gen_random_uuid()::text,'Safi',60,1,10,'ACTIVE') RETURNING id`,
      );
      await db.execute(
        sql`INSERT INTO pricing_rules(experience_id,pricing_mode,audience,priority,price_adult_cents) VALUES(${experience},'PER_PERSON','STANDARD',0,100000)`,
      );
      for (const days of [40, 50])
        slots.push(
          await one(
            sql`INSERT INTO availability_slots(experience_id,starts_at,capacity_total) VALUES(${experience},now()+make_interval(days=>${days}::int),10) RETURNING id`,
          ),
        );
      customer = await one(
        sql`INSERT INTO customers(full_name,phone) VALUES('Suivi','+212600000000') RETURNING id`,
      );
    });
    afterAll(async () => close?.());

    async function booking(input: {
      operator: string;
      status: string;
      method: string;
      discount?: number;
      executed?: string;
    }) {
      const order = await one(
        sql`INSERT INTO orders(reference,customer_id,source,channel,status,gross_amount_cents,payment_method) VALUES(gen_random_uuid()::text,${customer},'HOTEL','CONCIERGE','CONFIRMED',100000,${input.method}::payment_method) RETURNING id`,
      );
      const reference = randomUUID().toUpperCase();
      const id =
        await one(sql`INSERT INTO bookings(order_id,reference,experience_id,operator_id,slot_id,customer_id,status,commission_channel,commission_rate_bps,pax_adult,gross_amount_cents,commission_cents,operator_amount_cents,price_breakdown,executed_at,confirmed_at)
        VALUES(${order},${reference},${experience},${input.operator},${slots[0]!},${customer},${input.status}::booking_status,'CONCIERGE',2200,1,100000,22000,78000,${JSON.stringify({ discountCents: input.discount ?? 0 })}::jsonb,${input.executed ?? null}::timestamptz,now()) RETURNING id`);
      await db.execute(
        sql`UPDATE availability_slots SET capacity_booked=capacity_booked+1 WHERE id=${slots[0]!}`,
      );
      return { id, reference };
    }

    /** The operator's line in a batch covering everything executed up to `periodEnd`, executed. */
    async function settle(operator: string, periodEnd: string) {
      const payouts = new PayoutBatchService(db);
      const batch = await payouts.createBatch(actor, '2000-01-01', periodEnd).catch(() => null);
      if (!batch) return undefined;
      const line = (await payouts.detail(batch.id)).lines.find((l) => l.operatorId === operator);
      await payouts.executeBatch(batch.id, actor);
      return line;
    }

    it('carries a cash debt over to the next batch instead of writing it off', async () => {
      const operator = await newOperator();
      const cash = await booking({
        operator,
        status: 'EXECUTED',
        executed: '2002-05-03',
        method: 'CASH_ONSITE',
      });
      await db.execute(
        sql`INSERT INTO ledger_entries(entity_type,entity_id,direction,type,amount_cents,balance_after_cents,booking_id) VALUES('OPERATOR',${operator},'DEBIT','CASH_OFFSET',100000,-22000,${cash.id})`,
      );

      // Owes 220 MAD: no line, nothing paid, nothing settled.
      expect(await settle(operator, '2002-05-31')).toBeUndefined();

      await booking({ operator, status: 'EXECUTED', executed: '2002-06-03', method: 'CARD_MA' });
      expect(await settle(operator, '2002-06-30')).toMatchObject({
        cashOffsetCents: 100000,
        netCents: 56000,
      });
      expect(await settle(operator, '2002-07-31')).toBeUndefined();
    });

    it('takes back a refund at the operator’s expense decided after settlement', async () => {
      const operator = await newOperator();
      const paid = await booking({
        operator,
        status: 'EXECUTED',
        executed: '2002-08-03',
        method: 'CARD_MA',
      });
      expect((await settle(operator, '2002-08-31'))?.netCents).toBe(78000);

      const dispute = await one(
        sql`INSERT INTO disputes(booking_id,operator_id,customer_id,reason,opened_by,description,resolution_due_at,status) SELECT ${paid.id},${operator},${customer},(enum_range(NULL::dispute_reason))[1],'CUSTOMER','Le service n’a pas eu lieu.',now()+interval '5 days','IN_REVIEW' RETURNING id`,
      );
      const report = vi.fn();
      const disputes = new DisputeService(db, new RefundService(db, {} as never, { report }), {
        report,
      });
      await disputes.resolve(
        dispute,
        {
          outcome: 'REFUND_FULL',
          refundCents: 100000,
          resolutionNote: 'Remboursement à la charge de l’opérateur.',
          note: 'Remboursement à la charge de l’opérateur.',
        } as never,
        actor,
      );

      for (const executed of ['2002-09-03', '2002-09-04'])
        await booking({ operator, status: 'EXECUTED', executed, method: 'CARD_MA' });
      expect(await settle(operator, '2002-09-30')).toMatchObject({
        grossCents: 200000,
        refundOffsetCents: 78000,
        netCents: 78000,
      });
      expect(await settle(operator, '2002-10-31')).toBeUndefined();
    });

    it('lets a discounted booking move to a departure at the same price', async () => {
      const operator = (
        await db.execute<{ operator_id: string }>(
          sql`SELECT operator_id FROM experiences WHERE id=${experience}`,
        )
      )[0]!.operator_id;
      const discounted = await booking({
        operator,
        status: 'CONFIRMED',
        discount: 10000,
        method: 'CARD_MA',
      });
      const code = String(randomInt(100000, 999999));
      await db.execute(
        sql`INSERT INTO vouchers(booking_id,short_code,qr_code) VALUES(${discounted.id},${code},gen_random_uuid()::text)`,
      );
      const resources = new ResourceService(
        db,
        new CheckoutPricingService(db, new CatalogService(db)),
        {} as never,
        {} as never,
      );

      expect(await resources.reschedule(discounted.reference, code, slots[1]!)).toMatchObject({
        moved: true,
        refundCents: 0,
      });
    });

    it('stops asking for a document that was already renewed', async () => {
      const operator = await newOperator();
      for (const days of [-1, 365])
        await db.execute(
          sql`INSERT INTO operator_documents(operator_id,doc_type,status,expires_at,file_url,file_hash_sha256) VALUES(${operator},'RCP_INSURANCE','VALID',current_date+${days}::int,'document',repeat('0',64))`,
        );
      const send = vi.fn().mockResolvedValue({ status: 'SENT' });
      // This operator only: the full sweep unpublishes every non-compliant
      // listing in the shared test database.
      const { documents } = await loadComplianceFile(db, operator);
      const job = new ComplianceJob(db, { send } as never) as unknown as {
        raiseAlerts(id: string, docs: unknown, now: Date, email: string): Promise<number>;
      };
      expect(await job.raiseAlerts(operator, documents, new Date(), 'ops@test.invalid')).toBe(0);

      expect(send.mock.calls.filter(([request]) => request.recipientId === operator)).toEqual([]);
    });

    it('lets the traveller switch payment method before paying', async () => {
      for (const key of [
        'S3_ACCESS_KEY',
        'S3_SECRET_KEY',
        'VOUCHER_SIGNING_SECRET',
        'PAYMENT_WEBHOOK_SECRET',
      ])
        vi.stubEnv(key, randomUUID());
      try {
        const registry = new PaymentProviderRegistry({
          CMI: new FakePaymentProvider(randomUUID(), 'test'),
          WALLET_MA: new FakePaymentProvider(randomUUID(), 'test'),
        });
        const report = vi.fn().mockResolvedValue(undefined);
        const refunds = new RefundService(db, registry, { report });
        const settlement = new SettlementService(
          db,
          { deliverVoucher: async () => undefined } as never,
          new InvoicingService(),
          refunds,
        );
        const checkout = new CheckoutService(
          db,
          new CheckoutPricingService(db, new CatalogService(db)),
          registry,
        );
        const payments = new PaymentService(db, registry, settlement, { report });
        const { orderId } = await checkout.create(
          createOrderSchema.parse({
            idempotencyKey: randomUUID(),
            lines: [{ slotId: slots[1]!, adults: 1 }],
            traveller: {
              fullName: 'Test Test',
              email: 'test@example.invalid',
              phone: '+212600000000',
            },
            acceptTerms: true,
          }),
        );
        const returnUrl = 'http://localhost:3000/fr/';

        const card = await payments.start(orderId, { method: 'CARD_MA', returnUrl });
        const wallet = await payments.start(orderId, { method: 'WALLET_MA', returnUrl });

        expect(wallet.paymentId).not.toBe(card.paymentId);
        const rows = await db.execute<{ id: string; status: string }>(
          sql`SELECT id,status::text FROM payments WHERE order_id=${orderId}`,
        );
        expect(Object.fromEntries(rows.map((row) => [row.id, row.status]))).toEqual({
          [card.paymentId]: 'FAILED',
          [wallet.paymentId]: 'PENDING',
        });
      } finally {
        vi.unstubAllEnvs();
      }
    });
  },
);
