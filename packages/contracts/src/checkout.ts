import { z } from 'zod';
import { travellerLanguageSchema } from './primitives';

/**
 * The traveller booking funnel.
 *
 * Acceptance criterion 2 gives ninety seconds from arriving on an experience to
 * having paid, which rules out an account. Nobody creates a password inside
 * ninety seconds, and asking them to is how a funnel loses the people who were
 * ready to buy. So the order is identified by its reference and the traveller
 * is a name, an email and a phone — the three things needed to send a voucher
 * and to call when something goes wrong.
 *
 * The cart is present from the first route rather than added later. A one-line
 * order is a cart of one, and building the funnel around a single booking would
 * have meant rewriting it in Phase 19 instead of extending it.
 */

/**
 * One line: a departure and who is on it.
 *
 * Infants are carried rather than seated and never count towards capacity,
 * which is why they are a separate field instead of being folded into
 * `children`. Folding them in would refuse a family from a departure that has
 * room for them.
 */
export const cartLineSchema = z.object({
  slotId: z.string().uuid(),
  adults: z.number().int().min(1).max(50),
  children: z.number().int().min(0).max(50).default(0),
  infants: z.number().int().min(0).max(20).default(0),
  /**
   * Take the whole departure (EF-110).
   *
   * The party still says who is coming — a private booking of four is four
   * people, and the guide needs that — but the seats taken are the departure's
   * entire capacity, and the price is the operator's private rate. Both follow
   * from this flag alone, so a client cannot buy exclusivity at the per-person
   * fare by setting one and not the other.
   */
  private: z.boolean().default(false),
});

export type CartLineInput = z.infer<typeof cartLineSchema>;

/**
 * A quote: what this basket costs, with nothing reserved.
 *
 * Separate from creating the order on purpose. A traveller adjusting the party
 * size or trying a code must not take a seat out of inventory each time —
 * that is how a departure sells out to people who never bought anything.
 */
export const checkoutQuoteSchema = z.object({
  language: z.enum(['fr', 'en', 'es']).default('fr'),
  lines: z.array(cartLineSchema).min(1).max(10),
  promoCode: z.string().trim().min(2).max(40).optional(),
  /**
   * Drives resident pricing (EF-108).
   *
   * Declared, not proven. Verification belongs at the meeting point where a
   * guide can see a card; making the traveller upload one to see a price would
   * cost more bookings than the fare difference is worth.
   */
  isResident: z.boolean().default(false),
});

export type CheckoutQuote = z.infer<typeof checkoutQuoteSchema>;

/**
 * The traveller.
 *
 * An email because that is where the voucher goes, and a phone because the
 * operator will need to reach them on the morning of the departure. Nothing
 * else is required: every additional mandatory field is a measurable loss at
 * this step, and none of the others is needed to deliver the service.
 */
export const travellerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  phone: z.string().trim().min(6).max(30),
  language: travellerLanguageSchema.default('fr'),
  nationality: z.string().trim().length(2).optional(),
  /** Allergies, a wheelchair, a child who gets carsick. Reaches the operator. */
  note: z.string().trim().max(500).optional(),
  isResident: z.boolean().default(false),
});

export type Traveller = z.infer<typeof travellerSchema>;

/**
 * Where the booking came from.
 *
 * Captured at creation because it is **not reconstructible afterwards**, which
 * is the whole reason it is a column rather than something derived from a log.
 * Marketing indicator 4 — cost per booking per channel — has no meaning without
 * it.
 */
export const bookingSourceSchema = z.enum([
  'SEO',
  'DIRECT',
  'PAID_ADS',
  'SOCIAL',
  'REFERRAL',
  'OPERATOR_LINK',
]);

export const createOrderSchema = z.object({
  lines: z.array(cartLineSchema).min(1).max(10),
  traveller: travellerSchema,
  promoCode: z.string().trim().min(2).max(40).optional(),
  source: bookingSourceSchema.default('DIRECT'),
  /**
   * Set when the traveller arrived through an operator's own share link.
   *
   * The commission consequence is real — zero on that operator's own lines
   * (RG-203) — so it is recorded per order and resolved per line against the
   * operator who actually owns each experience.
   *
   * A token, never the operator's id: the link is published, so it must expose
   * no internal identifier and must be replaceable if it reaches somewhere it
   * should not have. An unknown token resolves to nobody and the order is
   * priced at the standard rate, rather than being refused — a traveller who
   * followed a stale link should still be able to buy.
   */
  operatorLinkToken: z
    .string()
    .trim()
    .min(16)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, 'Jeton de lien attendu')
    .optional(),
  /**
   * The establishment whose embedded widget sent the traveller here (EF-239).
   *
   * Carried in the checkout link the widget builds, because the booking itself
   * completes on the traveller site rather than inside the widget — so the
   * origin the widget authenticates with is long gone by then, and the slug is
   * all that is left of where the booking came from.
   *
   * Attribution only. A widget booking pays the standard online rate with no
   * rebate (the establishment's subscription already covers that channel), so
   * a forged slug moves no money — it would only misfile a booking on one
   * hotel's own dashboard, which is why this is not signed.
   */
  widgetSlug: z.string().trim().min(1).max(120).optional(),
  /**
   * Required, and generated by the client.
   *
   * A traveller whose connection drops at the moment they submit will press the
   * button again. Without a key from the client that is two orders and two sets
   * of seats, and the second one is discovered when two vouchers arrive.
   */
  idempotencyKey: z.string().uuid(),
  /**
   * The traveller ticked "I have read the booking conditions".
   *
   * A literal `true`, not a boolean: an order sent without it, or with
   * `false`, is refused rather than recorded as a refusal nobody acted on.
   */
  acceptTerms: z.literal(true, { error: 'Acceptez les conditions de réservation' }),
});

export type CreateOrder = z.infer<typeof createOrderSchema>;

/**
 * The version of the booking conditions the site currently shows.
 *
 * Recorded on every web order. Change it whenever the conditions page changes
 * in substance, so each order keeps pointing at the text its traveller accepted.
 */
export const TERMS_VERSION = '2026-10-04';

/**
 * How the traveller pays.
 *
 * Card and Moroccan e-wallets (EF-164). A wallet is not a convenience here: a
 * large part of the domestic market holds no international card, and a funnel
 * that accepts only cards excludes resident travellers from a platform whose
 * resident pricing exists precisely to serve them.
 *
 * All three settle identically — an intent, a redirect, a signed callback — so
 * the wallet needs no separate path through the ledger. Only the provider that
 * captures differs.
 *
 * The omission of `CASH_ONSITE` is deliberate rather than unfinished. Cash on
 * site is genuinely the Moroccan norm and the concierge desk offers it — but
 * there a receptionist has seen the guest and the room folio is recourse. On
 * the open web there is neither, and the guarantee that would replace them, a
 * card imprint above 1 500 MAD, is open question B2 and has no provider behind
 * it. Offering cash here would let anyone hold seats on any departure,
 * anonymously and without limit, at no cost to themselves.
 */
export const checkoutPaymentMethodSchema = z.enum(['CARD_INTL', 'CARD_MA', 'WALLET_MA']);

export type CheckoutPaymentMethod = z.infer<typeof checkoutPaymentMethodSchema>;

export const startPaymentSchema = z.object({
  method: checkoutPaymentMethodSchema,
  /**
   * Where the provider sends the traveller back.
   *
   * Validated against the platform's own public origin server-side. An
   * unchecked return URL is an open redirect on the one page where a traveller
   * has just entered payment details and is primed to trust whatever comes
   * next.
   */
  returnUrl: z.string().url().max(500),
});

export type StartPayment = z.infer<typeof startPaymentSchema>;

/**
 * Cancelling one line of an order.
 *
 * A line, never the order: a cart is N bookings with N operators, and
 * cancelling Tuesday must not disturb Thursday or tell Thursday's operator
 * anything about it.
 */
export const cancelBookingSchema = z.object({
  /** The traveller's own words, forwarded to the operator. */
  reason: z.string().trim().max(500).optional(),
});
