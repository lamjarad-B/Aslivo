import { Module, forwardRef } from '@nestjs/common';
import { loadApiEnv } from '@aslivo/config';
import { FakeWhatsAppSender, SmtpEmailSender, MessageDeliveryError } from '@aslivo/integrations';
import { VoucherModule } from '../voucher/voucher.module';
import { EMAIL_SENDER, NotificationService, WHATSAPP_SENDER } from './notification.service';
import { ReminderJob } from './reminder.job';

/**
 * Outbound messaging.
 *
 * Email goes over real SMTP even locally, where it points at Mailpit. That is
 * deliberate: a simulator that only logs proves nothing about an attachment
 * that is malformed or a body that renders badly, and those are found by
 * looking at the message, not at a log line.
 *
 * WhatsApp is simulated because no real provider exists yet — the Business
 * account needs a verified business and template approval, on its own timeline.
 * The simulator still enforces what the real API enforces, so the constraints
 * are discovered now rather than at integration.
 */
@Module({
  imports: [forwardRef(() => VoucherModule)],
  providers: [
    NotificationService,
    ReminderJob,
    {
      provide: EMAIL_SENDER,
      useFactory: () => {
        const env = loadApiEnv();

        return new SmtpEmailSender({
          host: env.SMTP_HOST,
          port: env.SMTP_PORT,
          secure: env.SMTP_SECURE,
          from: env.SMTP_FROM,
          ...(env.SMTP_USER
            ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? '' } }
            : {}),
        });
      },
    },
    {
      provide: WHATSAPP_SENDER,
      useFactory: () =>
        loadApiEnv().NODE_ENV === 'production'
          ? {
              channel: 'WHATSAPP',
              send: () =>
                Promise.reject(
                  new MessageDeliveryError(
                    'Envoi WhatsApp indisponible. Utilisez le courriel.',
                    false,
                  ),
                ),
            }
          : new FakeWhatsAppSender(loadApiEnv().NODE_ENV),
    },
  ],
  exports: [NotificationService, ReminderJob],
})
export class NotificationsModule {}
