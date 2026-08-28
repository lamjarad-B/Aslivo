import { Injectable, Logger } from '@nestjs/common';

/**
 * Delivers one-time codes to an operator's phone.
 *
 * No real provider exists yet: the WhatsApp Business account requires a
 * verified business and template approval, which runs on its own timeline. The
 * interface is defined now so that adapter is the only thing that changes.
 */
export interface OtpSender {
  send(phone: string, code: string): Promise<void>;
}

export const OTP_SENDER = Symbol('OTP_SENDER');

/**
 * Local simulator. Writes the code to the log so development and tests can
 * complete a sign-in without any external dependency.
 *
 * Refuses to be constructed outside development: logging a live authentication
 * code in production would put it into every log sink the platform has.
 */
@Injectable()
export class FakeOtpSender implements OtpSender {
  private readonly logger = new Logger(FakeOtpSender.name);

  constructor(nodeEnv: string) {
    if (nodeEnv === 'production') {
      throw new Error(
        'FakeOtpSender must never run in production: it writes authentication codes to the logs.',
      );
    }
  }

  send(phone: string, code: string): Promise<void> {
    // Deliberately unredacted — this simulator exists so a developer can read
    // the code. It cannot be constructed in production, as checked above.
    this.logger.warn(`[SIMULATED OTP] ${phone} -> ${code}`);
    return Promise.resolve();
  }
}
