import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';
import { ApiException } from '../common/api-exception';

/**
 * Rate limiting for authentication endpoints.
 *
 * Kept in Redis rather than in process memory: the API runs several replicas in
 * production, and a per-process counter would multiply every budget by the
 * replica count — which is the same as having no limit.
 */

export interface RateLimitRule {
  /** Requests allowed within the window. */
  limit: number;
  windowSeconds: number;
}

/**
 * Every budget the API enforces, in one place.
 *
 * Single source of truth on purpose. These were previously declared here and
 * then written again as literals at each call site, and the two had already
 * drifted apart — the constant said one window, the controller enforced
 * another. A budget that is tested in one file and applied from a different
 * number in another is not a control, it is a comment.
 *
 * Public endpoints are keyed twice: once on the identifier the request claims
 * (an email, a user), and once on the caller's address. The first alone is
 * useless against anything the caller chooses freely — an attacker sending one
 * code to each of ten thousand different addresses never reaches a per-address
 * limit, and every one of those messages is a message we pay for, sent to
 * someone who did not ask for it.
 */
export const RATE_LIMITS = {
  /** Codes to one email address: protects the person being targeted. */
  otpPerEmail: { limit: 5, windowSeconds: 900 },
  /**
   * Codes from one IP address: protects the outbound mail budget and reputation.
   *
   * This is the limit that stops message pumping, where the addresses are
   * rotated precisely because the per-address budget is the obvious one.
   */
  otpPerIp: { limit: 20, windowSeconds: 3600 },

  otpVerifyPerEmail: { limit: 10, windowSeconds: 900 },
  otpVerifyPerIp: { limit: 50, windowSeconds: 3600 },

  adminLogin: { limit: 10, windowSeconds: 900 },

  /** Per receptionist, so one mistyped PIN does not lock the whole desk out. */
  conciergePin: { limit: 10, windowSeconds: 900 },
  conciergePinPerIp: { limit: 40, windowSeconds: 900 },

  /**
   * The public desk lookup returns staff names. Unbudgeted it is a way to walk
   * the slug space and collect the roster of every establishment.
   */
  conciergeDesk: { limit: 60, windowSeconds: 900 },

  /**
   * Registration is open by design, and answers plainly when a number is
   * already taken — the person signing up needs to know. That honesty is also
   * an oracle, so the address it comes from gets a budget.
   */
  operatorRegistration: { limit: 5, windowSeconds: 3600 },

  /**
   * Renewal is unauthenticated by necessity and touches Redis on every call —
   * the same Redis that holds the seat locks.
   *
   * Counts the renewals that **fail**: one that succeeds is given back. Every
   * page load renews, and a riad's desk, back office and phones all leave by
   * one address — counting those together signed a whole establishment out for
   * having reloaded sixty times between them. What the budget is there to stop
   * is somebody presenting tokens that open nothing.
   */
  refreshPerIp: { limit: 60, windowSeconds: 900 },

  /**
   * Submitting a review is public — travellers have no account, and the voucher
   * reference is what authorises it. Budgeted against a caller walking the
   * reference space; one legitimate traveller submits once.
   */
  reviewSubmit: { limit: 10, windowSeconds: 3600 },

  /**
   * Reporting hides a review until a moderator sees it. Unbudgeted, it is a way
   * to empty a competitor's page one review at a time.
   */
  reviewReport: { limit: 10, windowSeconds: 3600 },

  /**
   * Opening a dispute freezes an operator's payout for that booking. Left
   * unbudgeted it is a way to withhold a competitor's money one booking at a
   * time — and each one has to be read by a person before it can be released.
   */
  disputeOpen: { limit: 5, windowSeconds: 3600 },

  /** Incidents go straight to a human when they are serious. */
  incidentReport: { limit: 10, windowSeconds: 3600 },

  /**
   * Quoting a code reserves nothing, so this budgets against someone working
   * through the code space rather than against consuming a campaign.
   */
  promotionQuote: { limit: 30, windowSeconds: 3600 },

  /**
   * A date change takes a seat on one departure and returns one on another.
   * Unbudgeted, it is a way to churn an operator's week.
   */
  reschedule: { limit: 10, windowSeconds: 3600 },

  /**
   * The widget is public and embedded on somebody else's page, so its traffic
   * is whatever their visitors generate.
   *
   * Budgeted per visitor address, not per establishment, so a busy hotel is
   * never the constraint. One visitor loads the config once and re-queries the
   * offer as they change dates — a few dozen calls at the very most. Sixty an
   * hour leaves that room and still catches a script in a loop.
   */
  widgetPublic: { limit: 60, windowSeconds: 3600 },

  /**
   * Unsubscribing is public and takes a token. Unlimited attempts would be a
   * way to work through the token space — though the answer is identical
   * either way, so a refused attempt reveals nothing on its own.
   */
  prearrivalOptOut: { limit: 20, windowSeconds: 3600 },

  /**
   * The catalogue is the widest anonymous surface in the product.
   *
   * A short window rather than a large budget: a reader browsing hard makes
   * perhaps forty calls in five minutes, and anything walking the catalogue
   * systematically exceeds that immediately. Search and detail carry public
   * cache headers, so a CDN absorbs most repeat traffic and only misses reach
   * this counter at all.
   */
  catalogPublic: { limit: 100, windowSeconds: 300 },

  /**
   * Address lookups, which cost an upstream call rather than a query.
   *
   * Two orders of magnitude below the rest of the catalogue, and deliberately:
   * this is the one public route that spends someone else's quota, and
   * OpenStreetMap blocks by address. A traveller locating their hotel tries
   * three or four spellings; thirty in a quarter of an hour is already somebody
   * doing something else.
   */
  catalogGeocode: { limit: 30, windowSeconds: 900 },

  /**
   * Pricing a basket reserves nothing, so this budgets against someone using
   * the quote route to enumerate promotional codes — the one thing it will
   * answer about for free.
   */
  checkoutQuote: { limit: 60, windowSeconds: 900 },

  /**
   * Creating an order **takes seats**, and that is what makes this the
   * tightest public budget in the API. Ten orders an hour from one address is
   * already an unusual traveller; a hundred is a way to empty every departure
   * in a city without paying for any of them.
   */
  checkoutOrder: { limit: 10, windowSeconds: 3600 },

  /**
   * Looking an order up by reference. Budgeted against walking the reference
   * space, which is sequential by design — the customer-facing code has to be
   * quotable over the phone, so it cannot also be unguessable.
   */
  orderLookup: { limit: 40, windowSeconds: 900 },

  /**
   * Provider callbacks.
   *
   * Unauthenticated, publicly reachable, and it **writes a row per call** —
   * deliberately, because an invalid signature is evidence of an attempt and
   * discarding it would leave the one thing worth investigating unrecorded.
   * Unbudgeted, that same property is a way to fill an append-only evidence
   * table indefinitely with junk.
   *
   * Generous, because a provider legitimately bursts: a backlog redelivery
   * after an outage arrives as a wave. A real provider signs correctly; only
   * something else produces a sustained stream of invalid ones.
   */
  paymentWebhook: { limit: 100, windowSeconds: 60 },

  /**
   * The public rating summary. Reads and aggregates every published review for
   * one experience, and the ids it takes are visible in the catalogue — so it
   * is trivially iterable over the whole catalogue without one.
   */
  reviewSummary: { limit: 100, windowSeconds: 300 },

  /**
   * Signing out is public by necessity — the caller's token may already be
   * expired — and it touches Redis, the same Redis that holds the seat locks.
   */
  logoutPerIp: { limit: 60, windowSeconds: 900 },

  /**
   * Reading a voucher, by reference and six-digit code.
   *
   * The reference is guessable — it comes from a sequence so support can take
   * it over the phone — so the code is what makes the pair a credential. This
   * budget is what keeps a million guesses against one reference out of reach.
   * A traveller opens their own voucher a handful of times, including at a
   * meeting point with poor signal, so the allowance is comfortable.
   */
  voucherRead: { limit: 30, windowSeconds: 900 },

  /**
   * "Send me my bookings again". Per address, so nobody can fill an inbox with
   * it; per caller, so nobody can walk a list of addresses through it. A
   * traveller who lost an email asks once, perhaps twice.
   */
  voucherResendPerEmail: { limit: 3, windowSeconds: 3600 },
  voucherResendPerIp: { limit: 10, windowSeconds: 3600 },
} as const satisfies Record<string, RateLimitRule>;

@Injectable()
export class RateLimitService {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /**
   * Consumes one unit from a budget, throwing when it is exhausted.
   *
   * INCR then conditional EXPIRE: the counter is created and expired in one
   * round trip, and the window starts at the first request rather than sliding
   * forward with each one — a sliding reset would let a steady attacker never
   * hit the limit.
   */
  async consume(bucket: string, identifier: string, rule: RateLimitRule): Promise<void> {
    const key = `ratelimit:${bucket}:${identifier}`;

    const count = await this.redis.incr(key);

    if (count === 1) {
      await this.redis.expire(key, rule.windowSeconds);
    }

    if (count > rule.limit) {
      const retryAfter = await this.redis.ttl(key);
      throw new ApiException(
        'RATE_LIMITED',
        `Trop de tentatives. Réessayez dans ${Math.max(retryAfter, 1)} secondes.`,
      );
    }
  }

  /**
   * Gives one unit back, for a budget that only counts failures.
   *
   * Consumed first and returned afterwards, rather than counted at the end, so
   * an exhausted caller is still refused before any work is done for it. If the
   * window closed in between, the key starts at -1 with no expiry: that lends
   * the next window one extra attempt, and its first real one sets the expiry.
   */
  async voucher<T>(reference: string, action: () => Promise<T>): Promise<T> {
    const key = reference.trim().toUpperCase();
    await this.consume('voucher-reference', key, { limit: 10, windowSeconds: 3600 });
    const result = await action();
    await this.refund('voucher-reference', key);
    return result;
  }

  async refund(bucket: string, identifier: string): Promise<void> {
    await this.redis.eval(
      "if tonumber(redis.call('get',KEYS[1]) or '0')>0 then return redis.call('decr',KEYS[1]) end return 0",
      1,
      `ratelimit:${bucket}:${identifier}`,
    );
  }

  /** Clears a budget after a successful authentication. */
  async reset(bucket: string, identifier: string): Promise<void> {
    await this.redis.del(`ratelimit:${bucket}:${identifier}`);
  }
}
