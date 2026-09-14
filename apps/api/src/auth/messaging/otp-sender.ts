import type { MessageSender } from '@aslivo/integrations';

/**
 * Delivers one-time codes to an operator's email address.
 *
 * Email, and not the phone the operator registered with, because email is the
 * channel this platform can actually deliver on today. The WhatsApp Business
 * account needs a verified business and approved templates, on their own
 * timeline; until then a "phone sender" could only write the code to the log,
 * which is a sign-in nobody outside the development team can complete. SMTP
 * is real everywhere — Mailpit locally, a provider in production — so a code
 * sent by email is a code an operator receives. See ADR-0007.
 */
export interface OtpSender {
  send(email: string, code: string): Promise<void>;
}

export const OTP_SENDER = Symbol('OTP_SENDER');

/** How long the code is valid, as told to the operator. Mirrors OtpService. */
const CODE_TTL_MINUTES = 5;

/**
 * The code, in a message an operator reads on a phone between two departures.
 *
 * Plain text first, and short: the six digits are the message, and the client
 * on an entry-level Android phone may render nothing else. No link — a link
 * in a sign-in email is what a phishing email looks like, and the operator
 * already has the sign-in screen open. The subject carries no code, so a
 * notification preview on a shared desk phone gives nothing away.
 */
export function otpMessage(code: string): { subject: string; text: string; html: string } {
  const subject = 'Votre code de connexion Aslivo Pro';
  const text = [
    `Votre code de connexion : ${code}`,
    '',
    `Il est valable ${CODE_TTL_MINUTES} minutes et ne sert qu'une fois.`,
    '',
    "Si vous n'avez pas demandé ce code, ignorez ce message : personne ne peut se connecter sans lui.",
    '',
    'Aslivo',
  ].join('\n');

  // The same words, with the code set large enough to read at arm's length.
  // Ink on paper, no image, no button: the charter's voucher test applies to
  // an email read in daylight as much as to a printed page.
  const html = [
    '<p style="font-family:system-ui,sans-serif;color:#1C1A17">Votre code de connexion&nbsp;:</p>',
    `<p style="font-family:ui-monospace,monospace;font-size:32px;letter-spacing:0.18em;font-weight:600;color:#1C1A17">${code}</p>`,
    `<p style="font-family:system-ui,sans-serif;color:#1C1A17">Il est valable ${CODE_TTL_MINUTES}&nbsp;minutes et ne sert qu'une fois.</p>`,
    '<p style="font-family:system-ui,sans-serif;color:#6B665E;font-size:13px">Si vous n’avez pas demandé ce code, ignorez ce message&nbsp;: personne ne peut se connecter sans lui.</p>',
  ].join('\n');

  return { subject, text, html };
}

/**
 * Sends the code over whatever email transport the application is configured
 * with. The transport is the same `SmtpEmailSender` the reminders use, so a
 * sign-in email and a departure reminder leave from the same address and
 * arrive the same way — there is no second mail path to keep working.
 */
export class EmailOtpSender implements OtpSender {
  constructor(private readonly email: MessageSender) {}

  async send(email: string, code: string): Promise<void> {
    await this.email.send({ to: email, ...otpMessage(code) });
  }
}
