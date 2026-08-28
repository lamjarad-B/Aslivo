import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';

/**
 * Password hashing for internal accounts.
 *
 * Argon2id, not bcrypt: it resists GPU and ASIC attacks through memory cost,
 * which bcrypt cannot. Parameters follow the OWASP baseline — 19 MiB of memory,
 * two iterations, one degree of parallelism — which is the setting recommended
 * for interactive logins where a per-attempt cost of tens of milliseconds is
 * acceptable.
 */
@Injectable()
export class PasswordService {
  private readonly options: argon2.Options = {
    type: argon2.argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  };

  async hash(plaintext: string): Promise<string> {
    return argon2.hash(plaintext, this.options);
  }

  /**
   * Verification never throws on a malformed hash: a corrupted stored value
   * must read as "wrong password", not crash the login endpoint.
   */
  async verify(hash: string, plaintext: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, plaintext);
    } catch {
      return false;
    }
  }

  /**
   * Burns roughly the same time as a real verification.
   *
   * Without this, a failed lookup returns measurably faster than a wrong
   * password, and the difference tells an attacker which accounts exist.
   */
  async verifyDummy(): Promise<false> {
    await argon2.hash('timing-equalisation', this.options);
    return false;
  }

  /** True when the stored hash predates the current parameters. */
  needsRehash(hash: string): boolean {
    try {
      return argon2.needsRehash(hash, this.options);
    } catch {
      return true;
    }
  }
}
