import { Body, Controller, HttpCode, Inject, Logger, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { loadApiEnv } from '@aslivo/config';
import { ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { DATABASE, type Db } from '../database/database.module';
import { NotificationService } from '../notifications/notification.service';

/**
 * "I lost my booking."
 *
 * Travellers have no account, so the confirmation email is the only place
 * their voucher link and order link live. Somebody who deleted it, or booked
 * from a phone they no longer have, had no way back to cancel or move their
 * booking short of calling support.
 *
 * They type the address they booked with, and the links are sent **to that
 * address** — never shown on the page. The answer is the same whether the
 * address has bookings or not, so the route reveals nothing about who has
 * booked; what it hands out goes only to the inbox that already received it.
 */

const resendSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  language: z.enum(['fr', 'en', 'es']).default('fr'),
});

type ResendInput = z.infer<typeof resendSchema>;

interface UpcomingBooking extends Record<string, unknown> {
  reference: string;
  short_code: string;
  order_id: string;
  title: string;
  starts_at: string;
  full_name: string;
  customer_id: string;
}

const COPY = {
  fr: {
    subject: 'Vos réservations Aslivo',
    greeting: (name: string) => `Bonjour ${name},`,
    intro: 'Voici vos réservations à venir. Chaque bon s’ouvre aussi sans connexion.',
    voucher: 'Bon',
    order: 'Gérer la commande (annuler, changer de date)',
    none: 'Vous avez demandé vos réservations, mais aucune réservation à venir n’est liée à cette adresse.',
  },
  en: {
    subject: 'Your Aslivo bookings',
    greeting: (name: string) => `Hello ${name},`,
    intro: 'Here are your upcoming bookings. Each voucher also opens offline.',
    voucher: 'Voucher',
    order: 'Manage the order (cancel, change date)',
    none: 'You asked for your bookings, but no upcoming booking is linked to this address.',
  },
  es: {
    subject: 'Sus reservas Aslivo',
    greeting: (name: string) => `Hola ${name}:`,
    intro: 'Estas son sus próximas reservas. Cada bono se abre también sin conexión.',
    voucher: 'Bono',
    order: 'Gestionar el pedido (cancelar, cambiar fecha)',
    none: 'Ha pedido sus reservas, pero ninguna reserva próxima está vinculada a esta dirección.',
  },
} as const;

@ApiTags('bookings')
@Controller('bookings')
export class VoucherResendController {
  private readonly logger = new Logger(VoucherResendController.name);
  private readonly webUrl = loadApiEnv().PUBLIC_WEB_URL;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly rateLimit: RateLimitService,
    private readonly notifications: NotificationService,
  ) {}

  @Public()
  @Post('resend')
  @HttpCode(202)
  @ApiOperation({ summary: 'Emails a traveller the links to their upcoming bookings' })
  async resend(
    @Body(new ZodValidationPipe(resendSchema)) body: ResendInput,
    @ClientIp() clientIp: string,
  ): Promise<{ accepted: true }> {
    // Twice: per address, so nobody can fill someone's inbox, and per caller,
    // so nobody can walk a list of addresses through it.
    await this.rateLimit.consume('voucher-resend', clientIp, RATE_LIMITS.voucherResendPerIp);
    await this.rateLimit.consume(
      'voucher-resend-email',
      body.email,
      RATE_LIMITS.voucherResendPerEmail,
    );

    const upcoming = await this.db.execute<UpcomingBooking>(sql`
      SELECT b.reference, v.short_code, b.order_id, c.full_name, c.id AS customer_id,
             coalesce(i.title, e.slug) AS title, s.starts_at
      FROM bookings b
      JOIN customers c ON c.id = b.customer_id
      JOIN vouchers v ON v.booking_id = b.id
      JOIN availability_slots s ON s.id = b.slot_id
      JOIN experiences e ON e.id = b.experience_id
      LEFT JOIN experience_i18n i ON i.experience_id = e.id AND i.lang = ${body.language}::language
      WHERE lower(c.email) = ${body.email}
        AND b.status = 'CONFIRMED'
        AND s.starts_at > now() - interval '1 day'
      ORDER BY s.starts_at
      LIMIT 20
    `);

    // Nothing to send to an address with no booking — and the caller is told
    // the same thing either way.
    if (upcoming.length === 0) return { accepted: true };

    const copy = COPY[body.language];
    const locale = body.language;
    const name = upcoming[0]!.full_name;

    const lines = upcoming.map((row) => {
      const when = new Date(row.starts_at).toLocaleString(locale, {
        timeZone: 'Africa/Casablanca',
        dateStyle: 'full',
        timeStyle: 'short',
      });

      return [
        `• ${row.title} — ${when}`,
        `  ${copy.voucher} ${row.reference} : ${this.webUrl}/${locale}/bon/${row.reference}/?c=${row.short_code}`,
        `  ${copy.order} : ${this.webUrl}/${locale}/commande/${row.order_id}/`,
      ].join('\n');
    });

    const outcome = await this.notifications.send({
      // One-off by nature: each request is a fresh ask, and the budgets above
      // are what keep it from becoming a flood.
      recipientType: 'CUSTOMER',
      recipientId: upcoming[0]!.customer_id,
      type: 'BOOKINGS_RESENT',
      channel: 'EMAIL',
      message: {
        to: body.email,
        subject: copy.subject,
        text: `${copy.greeting(name)}\n\n${copy.intro}\n\n${lines.join('\n\n')}\n`,
      },
    });

    if (outcome.status === 'FAILED') {
      this.logger.error({ error: outcome.error }, 'Could not resend a traveller their bookings');
    }

    return { accepted: true };
  }
}
