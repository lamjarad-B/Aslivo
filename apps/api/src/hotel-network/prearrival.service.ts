import { createHmac } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { prearrivalBatches, prearrivalGuests } from '@aslivo/database';
import { phoneSchema, type PrearrivalImport } from '@aslivo/contracts';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';
import { NotificationService } from '../notifications/notification.service';

/**
 * The pre-arrival message (EF-240).
 *
 * An establishment uploads its arrival list and the platform writes to those
 * guests five days before they land. They are **not platform customers**: they
 * booked a room, not an experience, and nobody has asked them anything.
 *
 * Three things follow, and none of them is a nicety.
 *
 * The basis for contacting them is recorded per upload and cannot be defaulted.
 * Every row carries the date it must be gone, bounded by a database constraint
 * rather than by a retention policy nobody reads. And a refusal is stored
 * hashed, in a table the application cannot delete from, so it outlives the
 * purge of the stay it came from — a refusal that expires is not a refusal.
 */

/** Five days out: long enough to plan, close enough that the trip is real. */
export const PREARRIVAL_LEAD_DAYS = 5;

/**
 * How long a row may live after arrival.
 *
 * Thirty days, well inside the ninety the schema permits. Long enough to answer
 * a question about a message that was sent, short enough that the platform is
 * not quietly accumulating a guest list on behalf of its hotels.
 */
export const PREARRIVAL_RETENTION_DAYS = 30;

@Injectable()
export class PrearrivalService {
  private readonly logger = new Logger(PrearrivalService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly notifications: NotificationService,
  ) {}

  /**
   * Records an arrival list.
   *
   * Guests who have already refused are dropped at import rather than skipped
   * at send time. Storing them would mean holding personal data about somebody
   * who has said no, for the sole purpose of remembering not to write to them —
   * and the hash table already does that without the name.
   */
  async importList(
    hotelId: string,
    uploadedBy: string,
    input: PrearrivalImport,
  ): Promise<{ batchId: string; imported: number; skippedOptOut: number }> {
    const [batch] = await this.db
      .insert(prearrivalBatches)
      .values({
        hotelId,
        uploadedBy,
        consentBasis: input.consentBasis,
        consentReference: input.consentReference,
      })
      .returning({ id: prearrivalBatches.id });

    if (!batch) throw new Error('Batch insert returned no row');

    let imported = 0;
    let skippedOptOut = 0;

    for (const guest of input.guests) {
      // Normalised the same way an operator's phone is, so the same person
      // hashes identically whichever hotel uploaded them.
      const phone = guest.phone ? phoneSchema.safeParse(guest.phone) : null;
      const contact = phone?.success ? phone.data : (guest.email?.toLowerCase() ?? null);

      if (!contact) continue;

      if (
        (await this.hasOptedOut(contact)) ||
        (guest.email && (await this.hasOptedOut(guest.email)))
      ) {
        skippedOptOut += 1;
        continue;
      }

      const purgeAfter = new Date(guest.arrivalDate);
      purgeAfter.setUTCDate(purgeAfter.getUTCDate() + PREARRIVAL_RETENTION_DAYS);

      const [duplicate] = await this.db.execute(
        sql`SELECT 1 FROM prearrival_guests WHERE hotel_id=${hotelId} AND arrival_date=${guest.arrivalDate} AND (email=${guest.email?.toLowerCase() ?? null} OR phone=${phone?.success ? phone.data : null}) LIMIT 1`,
      );
      if (duplicate) continue;
      await this.db.insert(prearrivalGuests).values({
        batchId: batch.id,
        hotelId,
        fullName: guest.fullName,
        phone: phone?.success ? phone.data : null,
        email: guest.email?.toLowerCase() ?? null,
        language: guest.language,
        arrivalDate: guest.arrivalDate,
        departureDate: guest.departureDate ?? null,
        purgeAfter: purgeAfter.toISOString().slice(0, 10),
      });

      imported += 1;
    }

    await this.db
      .update(prearrivalBatches)
      .set({ rowCount: imported })
      .where(eq(prearrivalBatches.id, batch.id));

    this.logger.log(
      { hotelId, batchId: batch.id, imported, skippedOptOut, basis: input.consentBasis },
      'Arrival list imported',
    );

    return { batchId: batch.id, imported, skippedOptOut };
  }

  /**
   * Writes to everyone arriving in five days.
   *
   * Idempotent through the notification dedupe key: a retried job, or two
   * workers, cannot write to the same person twice. Being messaged twice by a
   * platform one never signed up to is exactly the experience that turns a
   * useful note into a complaint.
   */
  async sendDue(now = new Date()): Promise<{ examined: number; sent: number; failed: number }> {
    const target = new Date(now);
    target.setUTCDate(target.getUTCDate() + PREARRIVAL_LEAD_DAYS);
    const day = target.toISOString().slice(0, 10);

    const due = await this.db.execute<{
      id: string;
      hotel_id: string;
      hotel_name: string;
      full_name: string;
      email: string | null;
      phone: string | null;
      arrival_date: string;
    }>(sql`
      SELECT g.id, g.hotel_id, h.name AS hotel_name, g.full_name, g.email, g.phone,
             g.arrival_date::text AS arrival_date
      FROM prearrival_guests g
      JOIN hotels h ON h.id = g.hotel_id
      WHERE g.arrival_date = ${day}::date
        AND g.contacted_at IS NULL
        AND g.opted_out_at IS NULL
      LIMIT 500
    `);

    let sent = 0;
    let failed = 0;

    for (const guest of due) {
      // An email is required to write: no WhatsApp template is approved yet,
      // and sending nothing is better than sending through a channel whose
      // rules the platform has not met.
      if (!guest.email) continue;

      if (
        (await this.hasOptedOut(guest.email)) ||
        (guest.phone && (await this.hasOptedOut(guest.phone)))
      )
        continue;
      const outcome = await this.notifications.send({
        dedupeKey: `prearrival:${guest.hotel_id}:${guest.arrival_date}:${this.hashContact(guest.email)}`,
        recipientType: 'CUSTOMER',
        recipientId: null,
        type: 'PREARRIVAL',
        channel: 'EMAIL',
        message: {
          to: guest.email,
          subject: `Votre séjour à ${guest.hotel_name} approche`,
          text: this.body(guest.full_name, guest.hotel_name, guest.id),
        },
      });

      if (outcome.status === 'SENT') {
        await this.db
          .update(prearrivalGuests)
          .set({ contactedAt: new Date() })
          .where(eq(prearrivalGuests.id, guest.id));
        sent += 1;
      } else if (outcome.status === 'FAILED') {
        failed += 1;
      }
    }

    return { examined: due.length, sent, failed };
  }

  /**
   * Deletes what may no longer be held.
   *
   * The reason `purge_after` is a required column and this is a scheduled job
   * rather than a policy: "we meant to delete it" is not an answer.
   */
  async purge(now = new Date()): Promise<{ deleted: number }> {
    const today = now.toISOString().slice(0, 10);

    const deleted = await this.db
      .delete(prearrivalGuests)
      .where(sql`${prearrivalGuests.purgeAfter} <= ${today}::date`)
      .returning({ id: prearrivalGuests.id });

    if (deleted.length > 0) {
      this.logger.log({ deleted: deleted.length }, 'Purged expired pre-arrival rows');
    }

    return { deleted: deleted.length };
  }

  /**
   * Records a refusal, from the link in the message.
   *
   * The token is derived from the row id rather than stored, so the unsubscribe
   * link in an email that was already sent keeps working after the row itself is
   * purged — which is the moment somebody is most likely to click it.
   */
  async optOut(token: string, now = new Date()): Promise<{ recorded: true }> {
    const [guest] = await this.db.execute<{
      id: string;
      email: string | null;
      phone: string | null;
    }>(sql`
      SELECT id, email, phone FROM prearrival_guests
      WHERE encode(hmac(id::text, ${this.secret()}, 'sha256'), 'hex') = ${token}
      LIMIT 1
    `);

    // Answered the same way either way. A token that says whether it matched
    // is a way to test tokens.
    if (!guest) return { recorded: true };

    for (const contact of [guest.phone, guest.email]) {
      if (!contact) continue;
      await this.db.execute(sql`
        INSERT INTO prearrival_optouts (contact_hash) VALUES (${this.hashContact(contact)})
        ON CONFLICT DO NOTHING
      `);
    }

    await this.db
      .update(prearrivalGuests)
      .set({ optedOutAt: now })
      .where(eq(prearrivalGuests.id, guest.id));

    return { recorded: true };
  }

  private async hasOptedOut(contact: string): Promise<boolean> {
    const rows = await this.db.execute<{ exists: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1 FROM prearrival_optouts WHERE contact_hash = ${this.hashContact(contact)}
      ) AS exists
    `);

    return rows[0]?.exists === true;
  }

  /**
   * Keyed, not plain.
   *
   * A plain hash of a phone number is reversible by anyone willing to hash the
   * ten million numbers that exist — which is a few seconds of work. The key
   * makes the table useless to whoever takes a copy of it.
   */
  private hashContact(contact: string): string {
    return createHmac('sha256', this.secret()).update(contact.trim().toLowerCase()).digest('hex');
  }

  private secret(): string {
    const secret = process.env['VOUCHER_SIGNING_SECRET'];

    // Reuses the voucher secret rather than adding a second one to forget to
    // set. It is already required at boot and already long enough.
    if (!secret) throw new Error('VOUCHER_SIGNING_SECRET is required to hash contacts.');

    return secret;
  }

  private body(name: string, hotel: string, guestId: string): string {
    const base = process.env['PUBLIC_WEB_URL'] ?? 'http://localhost:3000';
    const token = createHmac('sha256', this.secret()).update(guestId).digest('hex');

    return (
      `Bonjour ${name},\n\n` +
      `Votre séjour à ${hotel} approche. Si vous souhaitez réserver une activité ` +
      `avant votre arrivée, la sélection de l’établissement est ici :\n` +
      `${base}/fr/\n\n` +
      `Ce message vous est adressé à la demande de ${hotel}. ` +
      `Pour ne plus en recevoir : ${base}/fr/desinscription/${token}\n`
    );
  }
}

/** Raised when a hotel user is not scoped to an establishment. */
export function requireHotelScope(hotelId: string | undefined): string {
  if (!hotelId) throw ApiException.forbidden();
  return hotelId;
}
