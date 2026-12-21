import { OtpService } from '../auth/otp.service';
import { NotificationService } from '../notifications/notification.service';
import { OBJECT_STORAGE, type ObjectStorage } from '@aslivo/integrations';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Access and erasure for a data subject (ENF-09).
 *
 * Loi 09-08, the CNDP and the GDPR all give the same two rights: a copy of
 * everything held about you, and its erasure. Neither existed here, and both
 * are answerable within a month by law — which in practice means they have to
 * be a request somebody can serve in an afternoon, not a project.
 *
 * The design is dominated by one fact: **erasure and accounting law disagree,
 * and accounting law wins on the rows it covers.** An invoice, a ledger entry
 * and a payment must be kept for ten years; a right to erasure does not delete
 * a company's books. So this does not delete a customer's rows. It empties the
 * identifying fields and keeps the financial record, which is exactly what
 * "erasure" means once the retention obligation is honoured — the entry still
 * says a sale of 620 MAD happened on this date, and no longer says who bought.
 *
 * Anonymised rather than detached, deliberately. Setting `customer_id` to null
 * would break every foreign key the ledger reconciles through and orphan the
 * booking from its order; the row stays, joined to a customer record with
 * nothing in it.
 */

/**
 * What replaces a name once erased.
 *
 * A constant, not a random string: two erased customers must be
 * indistinguishable, and a per-row token would let anybody counting distinct
 * values work out how many people asked.
 */
const ERASED = 'Donnée effacée';

export interface SubjectExport {
  exportedAt: string;
  customer: Record<string, unknown> | null;
  profiles: Record<string, unknown>[];
  orders: Record<string, unknown>[];
  bookings: Record<string, unknown>[];
  reviews: Record<string, unknown>[];
  disputes: Record<string, unknown>[];
  notifications: Record<string, unknown>[];
}

@Injectable()
export class PrivacyService {
  private readonly logger = new Logger(PrivacyService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly otp: OtpService,
    private readonly notifications: NotificationService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async challenge(reference: string, code: string, action: 'erase' | 'export') {
    const { email, id } = await this.resolveSubject(reference, code);
    const otp = await this.otp.issueCode(`privacy:${action}:${id}:${email}`);
    const result = await this.notifications.send({
      recipientId: id,
      recipientType: 'CUSTOMER',
      type: 'PRIVACY_CONFIRMATION',
      channel: 'EMAIL',
      message: {
        to: email,
        subject: 'Confirmez votre demande concernant vos données',
        text: `Code pour ${action === 'erase' ? 'effacer' : 'exporter'} les données associées à cette adresse : ${otp.code}. Valable cinq minutes. Ne transmettez ce code à personne.`,
      },
    });
    if (result.status !== 'SENT') throw ApiException.conflict('Envoi du code impossible.');
    return { sent: true };
  }
  private async verified(reference: string, code: string, action: string, emailCode: string) {
    const { id, email } = await this.resolveSubject(reference, code);
    if (!(await this.otp.verifyCode(`privacy:${action}:${id}:${email}`, emailCode)))
      throw ApiException.unauthorized();
    return { id, email };
  }

  /**
   * Everything held about one person, by the pair they actually hold.
   *
   * Identified by a booking reference and its short code, not by an email
   * address. An export keyed on an email would be an endpoint that hands
   * somebody's travel history to anyone who knows their address — the request
   * that most obviously must be authenticated is the one that returns
   * everything.
   */
  async exportSubject(
    bookingReference: string,
    shortCode: string,
    emailCode: string,
  ): Promise<SubjectExport> {
    const { id: customerId, email } = await this.verified(
      bookingReference,
      shortCode,
      'export',
      emailCode,
    );
    const ids = sql`(SELECT id FROM customers WHERE lower(trim(email))=${email})`;

    const customer = await this.db.execute<Record<string, unknown>>(sql`
      SELECT id, full_name, email, phone, nationality, language, is_resident, created_at
      FROM customers WHERE id IN ${ids} ORDER BY (id=${customerId}) DESC,created_at
    `);

    const orders = await this.db.execute<Record<string, unknown>>(sql`
      SELECT reference, status::text AS status, source::text AS source,
             channel::text AS channel, currency_displayed, payment_method::text AS payment_method,
             gross_amount_cents::text AS gross_amount_cents,
             discount_amount_cents::text AS discount_amount_cents,
             created_at, confirmed_at
      FROM orders WHERE customer_id IN ${ids}
      ORDER BY created_at
    `);

    const bookings = await this.db.execute<Record<string, unknown>>(sql`
      SELECT b.reference, b.status::text AS status,
             b.pax_adult, b.pax_child, b.pax_infant,
             b.gross_amount_cents, b.customer_note,
             s.starts_at, e.slug AS experience, e.city, o.legal_name AS operator
      FROM bookings b
      JOIN availability_slots s ON s.id = b.slot_id
      JOIN experiences e ON e.id = b.experience_id
      JOIN operators o ON o.id = b.operator_id
      WHERE b.customer_id IN ${ids}
      ORDER BY s.starts_at
    `);

    const reviews = await this.db.execute<Record<string, unknown>>(sql`
      SELECT r.rating, r.title, r.body, r.status::text AS status, r.created_at,
             e.slug AS experience
      FROM reviews r
      JOIN experiences e ON e.id = r.experience_id
      WHERE r.customer_id IN ${ids}
      ORDER BY r.created_at
    `);

    const disputes = await this.db.execute<Record<string, unknown>>(sql`
      SELECT reason::text AS reason, status::text AS status, description,
             outcome::text AS outcome, refund_cents, opened_at, resolved_at
      FROM disputes WHERE customer_id IN ${ids}
      ORDER BY opened_at
    `);

    // What was sent, never how. The message body may carry a voucher link,
    // which is a live credential — an export must not become a second copy of
    // one, sitting in whatever inbox the file is mailed to.
    const notifications = await this.db.execute<Record<string, unknown>>(sql`
      SELECT n.type, n.channel::text AS channel, n.sent_at, n.created_at
      FROM notifications n
      JOIN bookings b ON b.id = n.booking_id
      WHERE b.customer_id IN ${ids}
      ORDER BY n.created_at
    `);

    this.logger.log({ customerId }, 'Subject access request served');

    return {
      exportedAt: new Date().toISOString(),
      customer: customer[0] ?? null,
      profiles: [...customer],
      orders,
      bookings,
      reviews,
      disputes,
      notifications,
    };
  }

  /**
   * Erases the identifying data, and keeps the accounting.
   *
   * Every write is in one transaction. A half-erased subject — name gone from
   * `customers`, still present on a booking note — is worse than either
   * outcome, because it looks erased and is not.
   */
  async eraseSubject(
    bookingReference: string,
    shortCode: string,
    emailCode: string,
  ): Promise<{ erased: true; retained: string }> {
    const { id: customerId, email } = await this.verified(
      bookingReference,
      shortCode,
      'erase',
      emailCode,
    );

    await this.db.transaction(async (tx) => {
      const customers = await tx.execute<{ id: string }>(
        sql`SELECT id FROM customers WHERE lower(trim(email))=${email} ORDER BY id FOR UPDATE`,
      );
      const ids = sql`(SELECT unnest(${sql.param(customers.map((c) => c.id))}::uuid[]))`;
      const files = await tx.execute<{ reference: string }>(
        sql`SELECT reference FROM bookings WHERE customer_id IN ${ids}`,
      );
      for (const row of files) await this.storage.remove(`vouchers/${row.reference}.pdf`);
      await tx.execute(
        sql`DELETE FROM vouchers WHERE booking_id IN(SELECT id FROM bookings WHERE customer_id IN ${ids})`,
      );
      await tx.execute(sql`DELETE FROM prearrival_guests WHERE lower(trim(email))=${email}`);
      await tx.execute(
        sql`UPDATE dispute_messages SET body=${ERASED} WHERE author_type='CUSTOMER' AND dispute_id IN (SELECT id FROM disputes WHERE customer_id IN ${ids} AND status IN ('RESOLVED','CLOSED'))`,
      );
      await tx.execute(sql`
        UPDATE customers
        SET full_name = ${ERASED}, email = NULL, phone = NULL, nationality = NULL,
            deleted_at = now(),is_resident=false
        WHERE id IN ${ids}
      `);

      // A free-text note is where a traveller wrote about an allergy, a
      // wheelchair, a child who gets travel sick. It is personal data of the
      // most sensitive kind on this platform, and it is not accounting.
      await tx.execute(sql`
        UPDATE bookings SET customer_note = NULL WHERE customer_id IN ${ids}
      `);

      // The **rating survives, the words do not.** A published review is
      // somebody else's decision aid and an operator's standing; deleting the
      // score would rewrite that standing for a reason unrelated to the
      // operator, which is a harm to third parties the right to erasure does
      // not extend to. The free text is the data subject's own words about
      // their own trip, and routinely says where they went and with whom.
      //
      // No author name is touched because there is none: reviews are published
      // anonymously and take their author only through this customer row, which
      // has just been emptied.
      await tx.execute(sql`
        UPDATE reviews SET title = NULL, body = NULL WHERE customer_id IN ${ids}
      `);

      // The description of a dispute is written by the person disputing, and
      // routinely names them and what happened to them.
      await tx.execute(sql`
        UPDATE disputes
        SET description = ${ERASED}
        WHERE customer_id IN ${ids} AND status IN ('RESOLVED', 'CLOSED')
      `);

      // Recorded in the append-only audit log, because an erasure has to be
      // demonstrable afterwards — and because the record of *having* erased
      // cannot itself contain what was erased. The id is all it carries.
      await tx.execute(sql`
        INSERT INTO audit_log (actor_type, action, entity_type, entity_id, diff)
        VALUES ('SYSTEM', 'PRIVACY_ERASURE', 'customer', ${customerId},
                '{"reason":"data subject request (ENF-09)"}'::jsonb)
      `);
    });

    this.logger.log({ customerId }, 'Subject erasure completed');

    return {
      erased: true,
      retained:
        'Les factures, écritures comptables et paiements sont conservés dix ans ' +
        'au titre des obligations comptables. Ils ne portent plus votre identité.',
    };
  }

  /**
   * The pair, checked exactly as the voucher endpoint checks it.
   *
   * A reference comes from a sequence — support has to be able to take one over
   * the phone — so on its own it authorises nothing. An unknown pair is a 404,
   * never "no such customer": telling the two apart would make this an oracle
   * for which references exist.
   */
  private async resolveSubject(bookingReference: string, shortCode: string) {
    const rows = await this.db.execute<{ customer_id: string; email: string | null }>(sql`
      SELECT b.customer_id,lower(trim(c.email)) email
      FROM bookings b JOIN customers c ON c.id=b.customer_id
      JOIN vouchers v ON v.booking_id = b.id
      WHERE b.reference = ${bookingReference.toUpperCase()} AND v.short_code = ${shortCode}
      LIMIT 1
    `);

    if (!rows[0]) throw ApiException.notFound('Booking');

    if (!rows[0].email)
      throw ApiException.conflict('Contactez le support pour vérifier votre identité.');
    return { id: rows[0].customer_id, email: rows[0].email };
  }
}
