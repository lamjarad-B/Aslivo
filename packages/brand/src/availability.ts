import { COMPLET, LIBRE, TENSION, TENSION_TEXTE } from './palette';

/**
 * The availability gauge.
 *
 * The charter reserves three colours for the state of the seats and states the
 * thresholds as a share of capacity: free above 25 %, last seats from one seat
 * to 25 %, full at zero.
 *
 * Two rules travel with them and are enforced here rather than left to each
 * screen. The colour never carries the information alone — every state exposes
 * the sentence a screen must print beside the dot, because roughly 8 % of men
 * distinguish red from green poorly and the concierge desk sits in halls that
 * are sometimes very brightly lit. And the colour used for *text* is not always
 * the colour used for the *dot*: amber clears the 3:1 that WCAG 1.4.11 asks of
 * a dot but not the 4.5:1 that running text needs, so the two are separate
 * fields rather than one value used twice.
 */
export type AvailabilityState = 'libre' | 'tension' | 'complet';

export interface AvailabilityTokens {
  state: AvailabilityState;
  /** Dot, fill and gauge track — non-text use, WCAG 1.4.11. */
  colour: string;
  /** The same state as running text — WCAG 1.4.3, always 4.5:1 or better. */
  textColour: string;
  /** Class name the stylesheets key on, shared by every app. */
  className: `seats-${AvailabilityState}`;
}

const TOKENS: Record<AvailabilityState, AvailabilityTokens> = {
  libre: { state: 'libre', colour: LIBRE, textColour: LIBRE, className: 'seats-libre' },
  tension: {
    state: 'tension',
    colour: TENSION,
    textColour: TENSION_TEXTE,
    className: 'seats-tension',
  },
  complet: { state: 'complet', colour: COMPLET, textColour: COMPLET, className: 'seats-complet' },
};

/** The charter's threshold: at or below a quarter of capacity, the gauge tightens. */
export const TENSION_RATIO = 0.25;

/**
 * What to use when capacity is unknown.
 *
 * The traveller catalogue is served `seatsRemaining` and nothing else — the
 * departure payload carries no capacity — so the share-of-capacity rule cannot
 * be computed there. Rather than silently reporting every departure as free,
 * the gauge falls back to the absolute count the site already used before this
 * charter existed. Exposing capacity on the departure payload is what would
 * retire this constant; until then the fallback is at least visible and tested
 * instead of being an inline `<= 3` in one page.
 */
export const TENSION_SEATS_FALLBACK = 3;

/**
 * Resolve the gauge state.
 *
 * `capacity` is optional precisely because the traveller site does not have it;
 * pass it wherever it is known (the operator and concierge tools both are) and
 * the charter's real rule applies.
 */
export function availabilityState(seatsRemaining: number, capacity?: number): AvailabilityState {
  if (seatsRemaining <= 0) return 'complet';

  if (capacity !== undefined && capacity > 0) {
    return seatsRemaining <= capacity * TENSION_RATIO ? 'tension' : 'libre';
  }

  return seatsRemaining <= TENSION_SEATS_FALLBACK ? 'tension' : 'libre';
}

/** The state's colours and class name, ready to spread onto an element. */
export function availabilityTokens(seatsRemaining: number, capacity?: number): AvailabilityTokens {
  return TOKENS[availabilityState(seatsRemaining, capacity)];
}
