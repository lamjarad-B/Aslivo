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
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { createDatabase, type Database } from '@aslivo/database';
import { pricingRuleSchema } from '@aslivo/contracts';
import { ExperienceService } from './operator/experience.service';
import type { JobDispatcher } from './queue/job-dispatcher.service';
import { PayoutBatchService } from './admin/payout-batch.service';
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
    it('settles a delayed cash booking once, including a refund debit', async () => {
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
      const payouts = new PayoutBatchService(db);
      const draft = () => payouts.createBatch(actor, '2001-02-01', '2001-02-28');
      const a = await draft(),
        c = await draft();
      const { lines } = await payouts.detail(a.id);
      expect(lines.find((line) => line.operatorId === operator)).toMatchObject({
        cashOffsetCents: 100000,
        refundOffsetCents: 500,
        netCents: -22500,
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
