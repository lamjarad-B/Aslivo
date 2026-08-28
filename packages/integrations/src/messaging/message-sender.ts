/**
 * Outbound messaging.
 *
 * Two channels reach a traveller before a departure, and they fail in different
 * ways: email is reliable but ignored, WhatsApp is read but requires a number
 * that works abroad. Both are modelled here so the reminder job never learns
 * which one it is using.
 *
 * Delivery is reported, never assumed. A sender that returns without an error
 * has handed the message to a transport — it has not proved anyone read it, and
 * the caller must not record it as read.
 */

export type MessageChannel = 'EMAIL' | 'WHATSAPP';

export interface OutboundMessage {
  /** Email address or phone number in E.164, depending on the channel. */
  to: string;
  subject: string;
  /** Plain text. Always present: some clients render nothing else. */
  text: string;
  /** Optional richer rendering. Ignored by channels that cannot show it. */
  html?: string;
  attachments?: MessageAttachment[];
}

export interface MessageAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface SendResult {
  /** Transport-assigned identifier, for correlating with a delivery report. */
  messageId: string;
}

export interface MessageSender {
  readonly channel: MessageChannel;
  send(message: OutboundMessage): Promise<SendResult>;
}

/**
 * Raised when a transport refuses a message.
 *
 * Carries whether retrying could plausibly succeed. The distinction decides
 * whether the job retries or gives up: a mailbox that is full will accept the
 * message later, an address that does not exist never will, and retrying the
 * latter for a day wastes the window in which the reminder was useful.
 */
export class MessageDeliveryError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'MessageDeliveryError';
  }
}
