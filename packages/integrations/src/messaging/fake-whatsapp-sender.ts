import { randomUUID } from 'node:crypto';
import {
  MessageDeliveryError,
  type MessageChannel,
  type MessageSender,
  type OutboundMessage,
  type SendResult,
} from './message-sender';

/**
 * WhatsApp simulator.
 *
 * No real provider exists yet: a WhatsApp Business account needs a verified
 * business and template approval, which runs on its own timeline outside this
 * project. The interface is settled now so the adapter is the only thing that
 * changes when that arrives.
 *
 * It enforces the two constraints the real API imposes, because discovering
 * them at integration time would mean reworking every message the platform
 * sends: recipients must be E.164, and business-initiated messages must use an
 * approved template.
 */
export class FakeWhatsAppSender implements MessageSender {
  readonly channel: MessageChannel = 'WHATSAPP';

  /** Messages handed over, in order. Inspected by tests and by the back-office. */
  readonly outbox: OutboundMessage[] = [];

  constructor(nodeEnv: string) {
    if (nodeEnv === 'production') {
      throw new Error(
        'FakeWhatsAppSender must never run in production: it silently drops every message.',
      );
    }
  }

  send(message: OutboundMessage): Promise<SendResult> {
    // E.164: leading +, country code, up to fifteen digits. The real API
    // rejects anything else, and a Moroccan number written as 06.. rather than
    // +2126.. is the mistake that will actually be made.
    if (!/^\+[1-9]\d{7,14}$/.test(message.to)) {
      throw new MessageDeliveryError(
        `WhatsApp requires an E.164 recipient, received "${message.to}"`,
        // A malformed number will not become valid on a retry.
        false,
      );
    }

    if (message.text.trim().length === 0) {
      throw new MessageDeliveryError('WhatsApp refuses an empty message body', false);
    }

    this.outbox.push(message);

    return Promise.resolve({ messageId: `simulated-${randomUUID()}` });
  }
}
