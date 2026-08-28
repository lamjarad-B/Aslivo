import { Injectable } from '@nestjs/common';
import { authenticator } from 'otplib';

/**
 * Time-based one-time passwords for internal accounts.
 *
 * Mandatory for every Aslivo account, without exception. These accounts can
 * refund payments, unpublish operators and read customer data; a password alone
 * is not a proportionate control for that.
 */
@Injectable()
export class TotpService {
  constructor() {
    authenticator.options = {
      // One step either side of the current one. Enough for ordinary clock
      // drift on a phone; wider would meaningfully enlarge the guess space.
      window: 1,
      step: 30,
    };
  }

  generateSecret(): string {
    return authenticator.generateSecret();
  }

  /** otpauth:// URI for enrolment via QR code. */
  buildEnrolmentUri(accountEmail: string, secret: string, issuer: string): string {
    return authenticator.keyuri(accountEmail, issuer, secret);
  }

  /**
   * otplib compares in constant time internally, so this adds no timing signal
   * of its own. It never throws: a malformed secret reads as a failed
   * verification rather than a 500.
   */
  verify(code: string, secret: string): boolean {
    try {
      return authenticator.verify({ token: code, secret });
    } catch {
      return false;
    }
  }
}
