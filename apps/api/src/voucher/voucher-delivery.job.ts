import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { loadApiEnv } from '@aslivo/config';
import { bookings, customers, vouchers } from '@aslivo/database';
import { OBJECT_STORAGE, type ObjectStorage } from '@aslivo/integrations';
import { DATABASE, type Db } from '../database/database.module';
import { NotificationService, type NotificationOutcome } from '../notifications/notification.service';
import { VoucherPdfService } from './voucher-pdf.service';
import { VoucherService } from './voucher.service';

/**
 * Delivers the voucher after a booking is confirmed.
 *
 * Asynchronous by design. Confirmation happens on the payment path, which must
 * answer inside ENF-04's budget, and PDF rendering takes hundreds of
 * milliseconds. More importantly: if the mail server is down, the booking is
 * still confirmed and the seat still held. Coupling the two would mean a mail
 * outage silently losing paid bookings.
 *
 * Every step is idempotent, because this job will be retried — a webhook
 * redelivery, a worker restart, a transient SMTP failure.
 */

const DEPARTURE_TIMEZONE = 'Africa/Casablanca';

@Injectable()
export class VoucherDeliveryJob {
  private readonly logger = new Logger(VoucherDeliveryJob.name);
  private readonly webUrl: string;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly vouchers: VoucherService,
    private readonly pdf: VoucherPdfService,
    private readonly notifications: NotificationService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {
    this.webUrl = loadApiEnv().PUBLIC_WEB_URL;
  }

  async run(bookingId: string): Promise<{ delivered: boolean }> {
    const [recipient] = await this.db
      .select({ email: customers.email, language: customers.language })
      .from(bookings)
      .innerJoin(customers, eq(customers.id, bookings.customerId))
      .where(eq(bookings.id, bookingId))
      .limit(1);

    if (!recipient?.email) {
      // A booking taken at a hotel desk may carry no email. The voucher still
      // exists and the concierge prints it, or sends it over WhatsApp instead
      // (`sendTo`) — there is simply nothing for the automatic path to send.
      await this.vouchers.issue(bookingId);
      this.logger.log({ bookingId }, 'Voucher issued but no email on file');
      return { delivered: false };
    }

    const outcome = await this.sendTo(bookingId, 'EMAIL', recipient.email, recipient.language);

    // A retryable failure must reach BullMQ as a throw, or the job is marked
    // complete and the customer never receives their voucher.
    if (outcome.status === 'FAILED' && outcome.retryable) {
      throw new Error(`Voucher delivery failed for ${bookingId}: ${outcome.error}`);
    }

    return { delivered: outcome.status === 'SENT' };
  }

  /**
   * Sends (or resends) the voucher to a specific address, on a channel the
   * caller chose (EF-236) — the concierge desk, whose guest usually has a
   * phone and no email at all, the automatic path above never reaches.
   */
  async sendTo(
    bookingId: string,
    channel: 'EMAIL' | 'WHATSAPP',
    to: string,
    preferredLanguage: string,
  ): Promise<NotificationOutcome> {
    // Idempotent: a booking has exactly one voucher. A retry, or a second
    // channel, must not mint a new short code and invalidate the one already
    // sent.
    const voucher = await this.vouchers.issue(bookingId);

    const locale = preferredLanguage === 'en' ? 'en' : 'fr';
    const data = await this.vouchers.documentData(bookingId, locale);

    if (!data) throw new Error(`Voucher data missing for booking ${bookingId}`);

    const departureLabel = new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: DEPARTURE_TIMEZONE,
    }).format(data.startsAt);

    const pdf = await this.pdf.render(
      {
        bookingReference: data.reference,
        shortCode: data.shortCode,
        experienceTitle: data.title ?? (locale === 'en' ? 'Your experience' : 'Votre expérience'),
        operatorName: data.operatorName,
        departureLabel,
        meetingPoint: data.meetingInstructions ?? '',
        pax: data.paxAdult + data.paxChild,
        customerName: data.customerName,
        emergencyPhone: data.operatorPhone,
        locale,
      },
      voucher.qrPayload,
    );

    // Archived before it is sent, and the row updated with where it went.
    //
    // `vouchers.pdf_url` existed from Phase 2 and nothing ever populated it, so
    // the only copy of a voucher was the attachment in one inbox — and a
    // traveller who deleted that email had no way back to it. Stored under a
    // key derived from the booking, so a redelivery overwrites rather than
    // accumulating a second copy of the same document.
    const stored = await this.storage
      .put({
        key: `vouchers/${data.reference}.pdf`,
        body: pdf,
        contentType: 'application/pdf',
      })
      .catch((error: unknown) => {
        // Never fatal. The booking is confirmed and paid; the attachment below
        // is what the traveller actually receives, and an unreachable bucket
        // must not stop it leaving.
        this.logger.error(
          { bookingId, err: error instanceof Error ? error.message : error },
          'Could not archive the voucher; sending the attachment anyway',
        );
        return null;
      });

    if (stored) {
      await this.db
        .update(vouchers)
        .set({ pdfUrl: stored.key })
        .where(eq(vouchers.bookingId, bookingId));
    }

    // The code travels in the link, because the reference alone is guessable:
    // it comes from a sequence so support can take it over the phone. The pair
    // is what makes the URL a credential, and Referrer-Policy: no-referrer on
    // the page is what stops it leaking to every third party it touches.
    const link = `${this.webUrl}/${locale}/bon/${data.reference}/?c=${data.shortCode}`;
    const body = renderBody(locale, {
      customerName: data.customerName,
      reference: data.reference,
      shortCode: data.shortCode,
      departureLabel,
      link,
    });

    // A dedupe key per channel: WhatsApp and email are two different promises
    // to the guest ("it's on your phone" vs "it's in your inbox"), and sending
    // one must not silently skip the other because the automatic path already
    // claimed the bare `VOUCHER` key.
    return this.notifications.send({
      dedupeKey: `booking:${bookingId}:VOUCHER:${channel}`,
      recipientType: 'CUSTOMER',
      recipientId: null,
      bookingId,
      type: 'VOUCHER',
      channel,
      message: {
        to,
        subject: body.subject,
        text: body.text,
        attachments: [
          {
            filename: `${data.reference}.pdf`,
            content: pdf,
            contentType: 'application/pdf',
          },
        ],
      },
    });
  }
}

function renderBody(
  locale: 'fr' | 'en',
  data: {
    customerName: string;
    reference: string;
    shortCode: string;
    departureLabel: string;
    link: string;
  },
): { subject: string; text: string } {
  if (locale === 'en') {
    return {
      subject: `Your voucher ${data.reference}`,
      text: [
        `Hello ${data.customerName},`,
        ``,
        `Your booking is confirmed for ${data.departureLabel}.`,
        `Code to present: ${data.shortCode}`,
        ``,
        `Your voucher is attached, and also available here:`,
        data.link,
        ``,
        // The point of the PWA: it works where the departure actually is.
        `Open it once and it stays readable with no connection.`,
      ].join('\n'),
    };
  }

  return {
    subject: `Votre bon d'échange ${data.reference}`,
    text: [
      `Bonjour ${data.customerName},`,
      ``,
      `Votre réservation est confirmée pour ${data.departureLabel}.`,
      `Code à présenter : ${data.shortCode}`,
      ``,
      `Votre bon est en pièce jointe, et également consultable ici :`,
      data.link,
      ``,
      `Ouvrez-le une fois et il reste lisible sans connexion.`,
    ].join('\n'),
  };
}
