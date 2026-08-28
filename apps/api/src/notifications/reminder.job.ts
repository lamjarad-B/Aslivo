import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gte, lte, sql } from 'drizzle-orm';
import {
  availabilitySlots,
  bookings,
  customers,
  experienceI18n,
  experiences,
  operators,
} from '@aslivo/database';
import { reminderSchedule, type ReminderKind } from '@aslivo/domain';
import { DATABASE, type Db } from '../database/database.module';
import { NotificationService } from './notification.service';

/**
 * Departure reminders.
 *
 * Two messages, each earning its place. J-2 carries the weather and what to
 * bring, while there is still time to act on it. J-0 carries the meeting point
 * and an emergency number three hours ahead — late enough to be current, early
 * enough to travel there.
 *
 * The sweep is deliberately dumb: it asks which bookings are due a reminder
 * now, and hands each to a service that guarantees at-most-once. It holds no
 * memory of its own, so a worker restart loses nothing and changes nothing.
 */

export interface ReminderSweepResult {
  examined: number;
  sent: number;
  skipped: number;
  failed: number;
}

/**
 * How far past a reminder's moment it is still worth sending.
 *
 * A J-2 reminder delivered six hours late is still useful. One delivered after
 * the departure is noise, and worse, it looks like the platform lost track.
 */
const LATE_TOLERANCE_MS = 12 * 3_600_000;

@Injectable()
export class ReminderJob {
  private readonly logger = new Logger(ReminderJob.name);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly notifications: NotificationService,
  ) {}

  async run(now: Date = new Date()): Promise<ReminderSweepResult> {
    const due = await this.findDue(now);

    const result: ReminderSweepResult = {
      examined: due.length,
      sent: 0,
      skipped: 0,
      failed: 0,
    };

    for (const booking of due) {
      for (const reminder of reminderSchedule(booking.startsAt)) {
        const moment = reminder.sendAt.getTime();
        const isDue = moment <= now.getTime() && now.getTime() - moment <= LATE_TOLERANCE_MS;

        if (!isDue) continue;

        const outcome = await this.deliver(booking, reminder.kind);

        if (outcome === 'SENT') result.sent += 1;
        else if (outcome === 'FAILED') result.failed += 1;
        else result.skipped += 1;
      }
    }

    if (result.sent > 0 || result.failed > 0) {
      this.logger.log(result, 'Departure reminders swept');
    }

    return result;
  }

  private async deliver(
    booking: DueBooking,
    kind: ReminderKind,
  ): Promise<'SENT' | 'SKIPPED' | 'FAILED'> {
    const locale = booking.language === 'en' ? 'en' : 'fr';
    const body = renderReminder(kind, booking, locale);

    // Email is the channel of record: it reaches a traveller whose phone has no
    // local SIM, which is most of them.
    const outcome = await this.notifications.send({
      dedupeKey: `booking:${booking.bookingId}:${kind}`,
      recipientType: 'CUSTOMER',
      recipientId: booking.customerId,
      bookingId: booking.bookingId,
      type: `REMINDER_${kind}`,
      channel: 'EMAIL',
      message: {
        to: booking.email ?? '',
        subject: body.subject,
        text: body.text,
      },
    });

    return outcome.status === 'SENT' ? 'SENT' : outcome.status === 'FAILED' ? 'FAILED' : 'SKIPPED';
  }

  /**
   * Bookings whose departure falls in the window either reminder could target.
   *
   * Bounded on both sides so the query stays an index scan as the booking table
   * grows: everything older than the J-0 tolerance is already handled, and
   * everything past J-2 is not yet due.
   */
  private async findDue(now: Date): Promise<DueBooking[]> {
    const earliest = new Date(now.getTime() - LATE_TOLERANCE_MS);
    const latest = new Date(now.getTime() + 2 * 86_400_000);

    return this.db
      .select({
        bookingId: bookings.id,
        reference: bookings.reference,
        customerId: bookings.customerId,
        email: customers.email,
        fullName: customers.fullName,
        language: customers.language,
        startsAt: availabilitySlots.startsAt,
        title: experienceI18n.title,
        meetingInstructions: experienceI18n.meetingInstructions,
        operatorPhone: operators.phone,
      })
      .from(bookings)
      .innerJoin(availabilitySlots, eq(availabilitySlots.id, bookings.slotId))
      .innerJoin(customers, eq(customers.id, bookings.customerId))
      .innerJoin(experiences, eq(experiences.id, bookings.experienceId))
      .innerJoin(operators, eq(operators.id, bookings.operatorId))
      .leftJoin(
        experienceI18n,
        and(
          eq(experienceI18n.experienceId, bookings.experienceId),
          eq(experienceI18n.lang, customers.language),
        ),
      )
      .where(
        and(
          // Only confirmed bookings: reminding someone about a departure they
          // abandoned at checkout, or cancelled, is worse than silence.
          eq(bookings.status, 'CONFIRMED'),
          gte(availabilitySlots.startsAt, earliest),
          lte(availabilitySlots.startsAt, latest),
          sql`${customers.email} IS NOT NULL`,
        ),
      )
      .limit(500);
  }
}

interface DueBooking {
  bookingId: string;
  reference: string;
  customerId: string;
  email: string | null;
  fullName: string;
  language: string;
  startsAt: Date;
  title: string | null;
  meetingInstructions: string | null;
  operatorPhone: string;
}

/**
 * Every experience in the catalogue departs from Morocco, so the traveller
 * needs the time in Moroccan local time — not in their own timezone, and
 * certainly not in UTC. Someone reading "07:00Z" at a hotel desk in Marrakech
 * will arrive an hour late.
 */
const DEPARTURE_TIMEZONE = 'Africa/Casablanca';

function formatDeparture(at: Date, locale: 'fr' | 'en'): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: DEPARTURE_TIMEZONE,
  }).format(at);
}

function formatTime(at: Date, locale: 'fr' | 'en'): string {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: DEPARTURE_TIMEZONE,
  }).format(at);
}

/**
 * The message itself.
 *
 * Kept beside the job rather than in a template engine: two messages do not
 * justify one, and having the text in the same file as the rule that sends it
 * means neither drifts from the other unnoticed.
 */
function renderReminder(
  kind: ReminderKind,
  booking: DueBooking,
  locale: 'fr' | 'en',
): { subject: string; text: string } {
  const title = booking.title ?? (locale === 'en' ? 'your experience' : 'votre expérience');
  const when = formatDeparture(booking.startsAt, locale);
  const at = formatTime(booking.startsAt, locale);
  const meeting = booking.meetingInstructions ?? '';

  if (locale === 'en') {
    return kind === 'J_MINUS_2'
      ? {
          subject: `In two days: ${title}`,
          text: [
            `Hello ${booking.fullName},`,
            ``,
            `Your booking ${booking.reference} for ${title} departs on ${when}.`,
            `Check the forecast and bring layers, water and closed shoes.`,
            meeting && `Meeting point: ${meeting}`,
            ``,
            `Your voucher stays available offline once opened.`,
          ]
            .filter(Boolean)
            .join('\n'),
        }
      : {
          subject: `Today: ${title}`,
          text: [
            `Hello ${booking.fullName},`,
            ``,
            `${title} departs today at ${at}.`,
            meeting && `Meeting point: ${meeting}`,
            `Show your voucher ${booking.reference} to the guide.`,
            ``,
            `Any problem today: ${booking.operatorPhone}`,
          ]
            .filter(Boolean)
            .join('\n'),
        };
  }

  return kind === 'J_MINUS_2'
    ? {
        subject: `Dans deux jours : ${title}`,
        text: [
          `Bonjour ${booking.fullName},`,
          ``,
          `Votre réservation ${booking.reference} pour ${title} part le ${when}.`,
          `Consultez la météo et prévoyez de quoi vous couvrir, de l'eau et des chaussures fermées.`,
          meeting && `Point de rendez-vous : ${meeting}`,
          ``,
          `Votre bon d'échange reste consultable hors connexion une fois ouvert.`,
        ]
          .filter(Boolean)
          .join('\n'),
      }
    : {
        subject: `Aujourd'hui : ${title}`,
        text: [
          `Bonjour ${booking.fullName},`,
          ``,
          `${title} part aujourd'hui à ${at}.`,
          meeting && `Point de rendez-vous : ${meeting}`,
          `Présentez votre bon ${booking.reference} au guide.`,
          ``,
          `En cas de problème aujourd'hui : ${booking.operatorPhone}`,
        ]
          .filter(Boolean)
          .join('\n'),
      };
}
