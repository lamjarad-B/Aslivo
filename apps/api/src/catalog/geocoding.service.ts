import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { loadApiEnv } from '@aslivo/config';
import type { PlaceSearch, TravellerLanguage } from '@aslivo/contracts';
import { REDIS } from '../redis/redis.module';
import { ApiException } from '../common';

/**
 * Turning an address into a point (EF-146).
 *
 * The one place in the API that reaches outside the platform for something a
 * reader is waiting on, and it is shaped by that. A traveller types the name of
 * their riad; nothing in this database knows where that is, and the alternative
 * to asking someone who does is a feature that only works for the handful of
 * establishments already in `hotels`.
 *
 * Three rules follow from the dependency being outside our control.
 *
 * It is answered from cache whenever possible. The set of things travellers
 * type on a city page is small and repeats endlessly — the same forty riads,
 * the same six squares — so a month of cache turns thousands of lookups into
 * dozens. This is also what keeps us inside OpenStreetMap's usage policy rather
 * than merely near it.
 *
 * It is bounded in time. A geocoder that has stopped answering must fail in
 * five seconds, not hold a request open until the browser gives up: the reader
 * still has a map they can drag a marker on, and they cannot reach it while
 * this is pending.
 *
 * It never becomes a 500. An upstream that is down is a service that is
 * temporarily unavailable, which is a thing the panel can say and offer the
 * marker instead.
 */

export interface Place {
  /** What to show back to the reader, so they can tell two riads apart. */
  name: string;
  latitude: number;
  longitude: number;
}

/** Long, because an address does not move. Nominatim's own guidance is a year. */
const CACHE_SECONDS = 30 * 24 * 3600;

/**
 * Misses are cached too, and for a week rather than a month.
 *
 * A misspelling repeated by one reader is repeated by the next twenty, and each
 * one is an upstream call that returns nothing. A week is short enough that a
 * place newly added to OpenStreetMap becomes findable without a deployment.
 */
const MISS_CACHE_SECONDS = 7 * 24 * 3600;

const TIMEOUT_MS = 5_000;

/** Morocco only. The catalogue sells nowhere else, and the bias is free precision. */
const COUNTRY = 'ma';

@Injectable()
export class GeocodingService {
  private readonly logger = new Logger(GeocodingService.name);

  /**
   * Read once, at construction.
   *
   * The environment is validated at boot and not consulted again — a setting
   * re-read per request is a setting that can be wrong on request nine hundred
   * and right on the nine hundred before it.
   */
  private readonly base: string;
  /** Null when nothing deliverable is configured — see `deliverable` below. */
  private readonly contact: string | null;
  private readonly agent: string;

  constructor(@Inject(REDIS) private readonly redis: Redis) {
    const env = loadApiEnv();

    // Trailing slash removed here rather than guarded at every call site: the
    // variable is written by hand, and "`.../`" plus "`/search`" is a 404 that
    // reads as the geocoder being down.
    this.base = env.GEOCODER_URL.replace(/\/+$/, '');
    this.contact = deliverable(env.GEOCODER_EMAIL ?? env.BRAND_SUPPORT_EMAIL);
    // Nominatim's usage policy asks callers to identify themselves, and treats
    // a generic agent as grounds for refusal. With no address to give, the
    // public site is the contact — a URL somebody can reach a human through,
    // which is the point of the requirement.
    this.agent = `${env.BRAND_NAME}/1.0 (${this.contact ?? `+${env.PUBLIC_WEB_URL}`})`;
  }

  async search(input: PlaceSearch): Promise<Place[]> {
    const query = this.withCity(input.q, input.city);
    const key = `geocode:v1:${input.lang}:${query.toLowerCase()}`;

    const cached = await this.readCache(key);
    if (cached) return cached;

    const places = await this.ask(query, input.lang);

    // Redis being unreachable must not cost the answer we already have.
    try {
      await this.redis.set(
        key,
        JSON.stringify(places),
        'EX',
        places.length > 0 ? CACHE_SECONDS : MISS_CACHE_SECONDS,
      );
    } catch {
      /* The lookup succeeded; only the saving of it did not. */
    }

    return places;
  }

  /**
   * The city appended, unless the reader already typed it.
   *
   * "Riad Yasmine" alone matches in four cities. Appending the page's own city
   * is the context the reader has in their head and did not think to write —
   * and checking first means somebody who *did* write it does not send
   * "Marrakech" twice, which measurably worsens the match.
   */
  private withCity(q: string, city: string | undefined): string {
    if (!city) return q;
    return q.toLowerCase().includes(city.toLowerCase()) ? q : `${q}, ${city}`;
  }

  private async readCache(key: string): Promise<Place[] | null> {
    try {
      const raw = await this.redis.get(key);
      if (raw === null) return null;
      return JSON.parse(raw) as Place[];
    } catch {
      // A corrupt entry or an unreachable Redis both mean "ask upstream".
      return null;
    }
  }

  private async ask(query: string, lang: TravellerLanguage): Promise<Place[]> {
    const params = new URLSearchParams({
      q: query,
      format: 'jsonv2',
      countrycodes: COUNTRY,
      limit: '5',
      'accept-language': lang,
      // The other half of identifying yourself: an address they can write to
      // before they block a range. Sent only when there is a real one — see
      // `deliverable`.
      ...(this.contact ? { email: this.contact } : {}),
    });

    let payload: unknown;

    try {
      const response = await fetch(`${this.base}/search?${params.toString()}`, {
        headers: { 'User-Agent': this.agent, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      if (!response.ok) throw new Error(`geocoder responded ${response.status}`);
      payload = await response.json();
    } catch (cause) {
      // Logged with the reason, returned without it: the message reaches a
      // reader, and an upstream's error text is not ours to forward.
      this.logger.warn(`Geocoding failed: ${cause instanceof Error ? cause.message : 'unknown'}`);
      throw new ApiException('SERVICE_UNAVAILABLE', 'The address lookup is unavailable');
    }

    return this.parse(payload);
  }

  /**
   * Read defensively, because none of this shape is ours.
   *
   * A field that arrives as a string, or missing, or as something else after an
   * upstream release, drops the one entry rather than the response.
   */
  private parse(payload: unknown): Place[] {
    if (!Array.isArray(payload)) return [];

    const places: Place[] = [];

    for (const entry of payload) {
      if (typeof entry !== 'object' || entry === null) continue;
      const row = entry as Record<string, unknown>;

      const latitude = Number(row['lat']);
      const longitude = Number(row['lon']);
      const name = typeof row['display_name'] === 'string' ? row['display_name'] : '';

      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || name === '') continue;

      places.push({ name: name.slice(0, 200), latitude, longitude });
    }

    return places;
  }
}

/**
 * An address worth sending, or null.
 *
 * Nominatim validates the `email` parameter and answers **403** to an
 * undeliverable one — which is how the placeholder that ships in
 * `.env.example`, `support@example.invalid`, silently turned every address
 * lookup into "the geocoder is unavailable" on a machine where the geocoder was
 * perfectly available.
 *
 * The rejected domains are not a guess: RFC 2606 reserves `.invalid`,
 * `.example`, `.test` and `.localhost` precisely so that nothing real can
 * live there. An address on one of them identifies nobody, so it is better
 * omitted than sent — the agent still names the site.
 */
function deliverable(address: string | undefined): string | null {
  if (!address) return null;

  const domain = address.split('@')[1]?.toLowerCase();
  if (!domain) return null;

  const reserved = ['.invalid', '.example', '.test', '.localhost'];
  if (reserved.some((suffix) => domain === suffix.slice(1) || domain.endsWith(suffix))) return null;

  return address;
}
