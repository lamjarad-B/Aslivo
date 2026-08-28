import { createTransport, type Transporter } from 'nodemailer';
import {
  MessageDeliveryError,
  type MessageChannel,
  type MessageSender,
  type OutboundMessage,
  type SendResult,
} from './message-sender';

/**
 * Email over SMTP.
 *
 * Locally this points at Mailpit, which speaks real SMTP and holds what it
 * receives — so development exercises the same code path as production rather
 * than a log line that proves nothing. A voucher attachment that is malformed,
 * an address that is rejected, a body that renders badly: all of it shows up
 * here, before a customer sees it.
 */
export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  from: string;
  auth?: { user: string; pass: string };
}

/**
 * SMTP reply codes beginning with 4 are transient by definition (RFC 5321):
 * the server is asking for the message later. A 5xx is a refusal that repeating
 * will not change.
 */
function isRetryable(error: unknown): boolean {
  const code = (error as { responseCode?: number } | null)?.responseCode;
  if (typeof code === 'number') return code >= 400 && code < 500;

  // No SMTP reply at all means the connection itself failed — DNS, a refused
  // socket, a timeout. All of those are worth another attempt.
  return true;
}

export class SmtpEmailSender implements MessageSender {
  readonly channel: MessageChannel = 'EMAIL';

  private readonly transporter: Transporter;

  constructor(private readonly config: SmtpConfig) {
    this.transporter = createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.auth,
      // A reminder that has not been handed over within ten seconds is better
      // retried by the queue than left holding a worker slot.
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send(message: OutboundMessage): Promise<SendResult> {
    try {
      const info = await this.transporter.sendMail({
        from: this.config.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        attachments: message.attachments?.map((attachment) => ({
          filename: attachment.filename,
          content: attachment.content,
          contentType: attachment.contentType,
        })),
      });

      return { messageId: info.messageId };
    } catch (error) {
      throw new MessageDeliveryError(
        error instanceof Error ? error.message : 'SMTP delivery failed',
        isRetryable(error),
      );
    }
  }

  /** Closes the connection pool. Called on worker shutdown. */
  close(): void {
    this.transporter.close();
  }
}
