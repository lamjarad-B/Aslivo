import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type {
  AvailabilityRuleInput,
  ExperienceDraft,
  ExperienceUpdate,
  MediaRegistration,
  PricingRuleInput,
} from '@aslivo/contracts';
import {
  canTransition,
  checkAgainstCharter,
  checkMediaSet,
  type ExperienceStatus,
  type MediaSetShortfall,
  type TransitionActor,
} from '@aslivo/domain';
import { ApiException } from '../common';
import { DATABASE, type Db } from '../database/database.module';
import { JobDispatcher } from '../queue/job-dispatcher.service';

/**
 * Publishing an experience (EF-120 to EF-127).
 *
 * Acceptance criterion 1 gives an operator ten minutes from signing in to
 * having their first experience ready. Everything here is shaped by that
 * budget: each step saves on its own, nothing is lost when the phone rings, and
 * what is still missing is named at every point rather than discovered at the
 * end by a submission that is refused.
 *
 * Nothing reaches ACTIVE from here. RG-104 reserves that to a human review, and
 * the transition table refuses to express any other path — an automatic route
 * to publication would defeat the regulatory checks the review exists for.
 */

/** What a listing still needs before it may be submitted. */
export type ReadinessShortfall =
  MediaSetShortfall | 'NO_CONTENT' | 'NO_PRICING' | 'NO_DEPARTURE' | 'NO_GUIDE_LICENCE';

export type Readiness = { ready: true } | { ready: false; missing: ReadinessShortfall[] };

export interface ExperienceSummary {
  id: string;
  slug: string;
  status: ExperienceStatus;
  title: string | null;
  city: string;
  approvedPhotos: number;
  pendingPhotos: number;
  hasPricing: boolean;
  upcomingDepartures: number;
  readiness: Readiness;
}

export interface ExperienceContentDetail {
  lang: string;
  title: string;
  summary: string;
  description: string;
  highlights: string[];
  included: string[];
  notIncluded: string[];
  toBring: string[];
  meetingInstructions: string | null;
}

export interface ExperiencePricingDetail {
  id: string;
  pricingMode: string;
  audience: string;
  priority: number;
  priceAdultCents: number;
  priceChildCents: number | null;
  priceInfantCents: number | null;
  priceGroupCents: number | null;
  validFrom: string | null;
  validTo: string | null;
  tiers: { id: string; minPax: number; maxPax: number; priceCents: number }[];
}

export interface ExperienceMediaDetail {
  id: string;
  url: string;
  altFr: string | null;
  altEn: string | null;
  altEs: string | null;
  credit: string | null;
  position: number;
  reviewStatus: string;
  isPortrait: boolean | null;
}

/**
 * Everything the wizard needs to re-render a listing it did not just create.
 *
 * `list()`'s per-row `ExperienceSummary` stays deliberately light — it is
 * fetched for every listing an operator has, in one query, for a page that
 * only needs status and readiness. Opening one listing to edit it is a single
 * fetch, so it can afford to be the full picture: an operator who saves one
 * step and comes back later must see what they already entered, not a form
 * that looks reset.
 */
export interface ExperienceDetail extends ExperienceSummary {
  categoryId: string | null;
  durationMinutes: number;
  minPax: number;
  maxPax: number;
  requiresGuideLicense: boolean;
  /** Sold privately, one party taking the whole departure (EF-110). */
  privatisable: boolean;
  languages: string[];
  content: ExperienceContentDetail[];
  pricingRules: ExperiencePricingDetail[];
  media: ExperienceMediaDetail[];
}

@Injectable()
export class ExperienceService {
  private readonly logger = new Logger(ExperienceService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly jobs: JobDispatcher,
  ) {}

  // ---------------------------------------------------------------------------
  // Creation and editing
  // ---------------------------------------------------------------------------

  async create(operatorId: string, draft: ExperienceDraft): Promise<{ id: string; slug: string }> {
    // The slug is derived from the title once, at creation, and never
    // regenerated. A slug that follows the title would change every time an
    // operator improves their wording, and each change discards the inbound
    // links and ranking accumulated against the old URL (RG-141).
    const slug = await this.allocateSlug(draft.content.title, draft.city);

    return this.db.transaction(async (tx) => {
      const rows = await tx.execute<{ id: string }>(sql`
        INSERT INTO experiences (
          operator_id, slug, status, category_id, city, duration_minutes,
          min_pax, max_pax, requires_guide_license, privatisable, languages
        )
        VALUES (
          ${operatorId}, ${slug}, 'DRAFT', ${draft.categoryId}, ${draft.city},
          ${draft.durationMinutes}, ${draft.minPax}, ${draft.maxPax},
          ${draft.requiresGuideLicense}, ${draft.privatisable},
          ${sql.param(draft.languages)}::text[]
        )
        RETURNING id
      `);

      const id = rows[0]!.id;

      await tx.execute(sql`
        INSERT INTO experience_i18n (
          experience_id, lang, title, summary, description,
          highlights, included, not_included, to_bring, meeting_instructions
        )
        VALUES (
          ${id}, ${draft.content.lang}::language, ${draft.content.title},
          ${draft.content.summary}, ${draft.content.description},
          ${sql.param(draft.content.highlights ?? [])}::text[],
          ${sql.param(draft.content.included ?? [])}::text[],
          ${sql.param(draft.content.notIncluded ?? [])}::text[],
          ${sql.param(draft.content.toBring ?? [])}::text[],
          ${draft.content.meetingInstructions ?? null}
        )
      `);

      this.logger.log({ experienceId: id, operatorId, slug }, 'Experience draft created');

      return { id, slug };
    });
  }

  async update(operatorId: string, id: string, patch: ExperienceUpdate): Promise<void> {
    const current = await this.owned(operatorId, id);

    // A published experience is edited through DRAFT, not in place. Changing
    // the duration or the party size of something already on sale would move
    // the terms under bookings already taken against them.
    if (current.status !== 'DRAFT' && current.status !== 'IN_REVIEW') {
      throw new ApiException(
        'CHANGE_NOT_ALLOWED',
        'Mettez l’expérience en pause, puis choisissez « Modifier la fiche »',
      );
    }

    const sets = [];
    if (patch.categoryId !== undefined) sets.push(sql`category_id = ${patch.categoryId}`);
    if (patch.city !== undefined) sets.push(sql`city = ${patch.city}`);
    if (patch.durationMinutes !== undefined) {
      sets.push(sql`duration_minutes = ${patch.durationMinutes}`);
    }
    if (patch.minPax !== undefined) sets.push(sql`min_pax = ${patch.minPax}`);
    if (patch.maxPax !== undefined) sets.push(sql`max_pax = ${patch.maxPax}`);
    if (patch.requiresGuideLicense !== undefined) {
      sets.push(sql`requires_guide_license = ${patch.requiresGuideLicense}`);
    }
    if (patch.privatisable !== undefined) {
      sets.push(sql`privatisable = ${patch.privatisable}`);
    }
    if (patch.languages !== undefined) {
      sets.push(sql`languages = ${sql.param(patch.languages)}::text[]`);
    }

    if (sets.length > 0) {
      await this.db.execute(sql`
        UPDATE experiences SET ${sql.join(sets, sql`, `)}, updated_at = now()
        WHERE id = ${id}
      `);
    }

    if (patch.content) {
      const content = patch.content;
      const lang = content.lang ?? 'fr';

      // Upsert on the composite key: an operator adding an English translation
      // must not overwrite the French one, and editing the French one must not
      // create a second row.
      await this.db.execute(sql`
        INSERT INTO experience_i18n (experience_id, lang, title, summary, description)
        VALUES (${id}, ${lang}::language, ${content.title ?? ''}, ${content.summary ?? ''},
                ${content.description ?? ''})
        ON CONFLICT (experience_id, lang) DO UPDATE SET
          title       = coalesce(${content.title ?? null}, experience_i18n.title),
          summary     = coalesce(${content.summary ?? null}, experience_i18n.summary),
          description = coalesce(${content.description ?? null}, experience_i18n.description),
          highlights  = coalesce(${content.highlights ? sql.param(content.highlights) : null}::text[],
                                 experience_i18n.highlights),
          included    = coalesce(${content.included ? sql.param(content.included) : null}::text[],
                                 experience_i18n.included),
          not_included = coalesce(${content.notIncluded ? sql.param(content.notIncluded) : null}::text[],
                                 experience_i18n.not_included),
          to_bring    = coalesce(${content.toBring ? sql.param(content.toBring) : null}::text[],
                                 experience_i18n.to_bring),
          meeting_instructions = coalesce(${content.meetingInstructions ?? null},
                                          experience_i18n.meeting_instructions),
          updated_at = now()
      `);
    }
  }

  // ---------------------------------------------------------------------------
  // Pricing
  // ---------------------------------------------------------------------------

  /**
   * Adds a pricing rule.
   *
   * Overlapping windows for the same audience are refused by an exclusion
   * constraint in the database rather than by a check here. Two applicable
   * rules make a price ambiguous, and an ambiguous price is a traveller charged
   * the wrong amount — a guarantee worth having in the one place no code path
   * can bypass.
   */
  async setPricing(
    operatorId: string,
    id: string,
    rule: PricingRuleInput,
  ): Promise<{ id: string }> {
    await this.owned(operatorId, id);

    return this.db.transaction(async (tx) => {
      const rows = await tx.execute<{ id: string }>(sql`
        INSERT INTO pricing_rules (
          experience_id, pricing_mode, audience, priority,
          price_adult_cents, price_child_cents, price_infant_cents, price_group_cents,
          valid_from, valid_to
        )
        VALUES (
          ${id}, ${rule.pricingMode}::pricing_mode, ${rule.audience}::pricing_audience,
          ${rule.priority}, ${rule.priceAdultCents}, ${rule.priceChildCents ?? null},
          ${rule.priceInfantCents ?? null}, ${rule.priceGroupCents ?? null},
          ${rule.validFrom ?? null}::date, ${rule.validTo ?? null}::date
        )
        RETURNING id
      `);

      const ruleId = rows[0]!.id;

      for (const tier of rule.tiers) {
        await tx.execute(sql`
          INSERT INTO price_tiers (pricing_rule_id, min_pax, max_pax, price_cents)
          VALUES (${ruleId}, ${tier.minPax}, ${tier.maxPax}, ${tier.priceCents})
        `);
      }

      return { id: ruleId };
    });
  }

  // ---------------------------------------------------------------------------
  // Media — the enforceable photographic charter
  // ---------------------------------------------------------------------------

  /**
   * Registers an uploaded photograph, judged against the charter.
   *
   * The mechanical half is decided here and immediately: resolution, weight,
   * format, aspect ratio. What fails is refused with its reasons named, so an
   * operator can re-shoot rather than wait a day to be told the file was too
   * small.
   *
   * What passes is `PENDING`, never approved. Composition and subject need a
   * person, and the whole differentiator of the catalogue is that somebody
   * actually looks — the platform funds no photography, so the standard is the
   * only thing it holds.
   */
  async addMedia(
    operatorId: string,
    id: string,
    media: MediaRegistration,
    publicUrl: string,
  ): Promise<{ id: string; accepted: boolean; violations: string[] }> {
    await this.owned(operatorId, id);

    const verdict = checkAgainstCharter({
      width: media.width,
      height: media.height,
      fileSize: media.fileSize,
      mimeType: media.mimeType,
    });

    if (!verdict.accepted) {
      // Refused outright rather than stored as REJECTED. A file that fails on
      // resolution is not a moderation decision somebody should have to make;
      // it is a re-upload, and the operator is told so while they still have
      // the original open.
      throw new ApiException(
        'VALIDATION_FAILED',
        `Photo refusée par la charte : ${verdict.violations.join(', ')}`,
      );
    }

    const rows = await this.db.execute<{ id: string }>(sql`
      INSERT INTO experience_media (
        experience_id, url, storage_key, type, position, alt_fr, alt_en, alt_es,
        width, height, is_portrait, review_status, credit
      )
      VALUES (
        ${id}, ${publicUrl}, ${media.storageKey}, 'PHOTO', ${media.position}, ${media.altFr},
        ${media.altEn ?? null}, ${media.altEs ?? null},
        ${media.width}, ${media.height}, ${verdict.orientation === 'PORTRAIT'},
        'PENDING', ${media.credit ?? null}
      )
      RETURNING id
    `);

    const mediaId = rows[0]!.id;

    // Queued, not awaited. Encoding five widths in two formats takes seconds,
    // and the operator is waiting to be told their photograph was accepted —
    // which it already is. The catalogue serves the original until the
    // renditions land, so the page works throughout.
    //
    // A failure to enqueue is swallowed by the dispatcher, deliberately. The
    // row then sits in the backlog index that migration 0015 creates, and
    // `pnpm run media:variants` picks it up: an unreachable Redis should cost a
    // heavier photograph for a while, never a refused upload.
    await this.jobs.generateMediaVariants(mediaId);

    return { id: mediaId, accepted: true, violations: [] };
  }

  async removeMedia(operatorId: string, id: string, mediaId: string): Promise<void> {
    await this.owned(operatorId, id);

    await this.db.execute(sql`
      DELETE FROM experience_media WHERE id = ${mediaId} AND experience_id = ${id}
    `);
  }

  // ---------------------------------------------------------------------------
  // Departures
  // ---------------------------------------------------------------------------

  /**
   * Generates departures from a weekly pattern.
   *
   * Expanded into real rows rather than resolved on read. A departure is a
   * thing that gets booked, cancelled, given a capacity override and counted
   * against a shared resource — none of which a recurrence rule can carry. The
   * rule is kept beside them so the pattern can be extended later.
   *
   * Times are Moroccan local. Generating in UTC would drift the departure hour
   * across a daylight-saving boundary, which for a sunrise balloon flight is
   * the difference between a flight and a refund.
   */
  async generateSlots(
    operatorId: string,
    id: string,
    rule: AvailabilityRuleInput,
  ): Promise<{ created: number; skipped: number }> {
    await this.owned(operatorId, id);

    await this.db.execute(sql`
      INSERT INTO availability_rules (
        experience_id, days_of_week, start_time, capacity, valid_from, valid_to, cutoff_minutes
      )
      VALUES (
        ${id}, ${sql.param(rule.daysOfWeek)}::smallint[], ${rule.startTime}::time,
        ${rule.capacity}, ${rule.validFrom}::date, ${rule.validTo}::date, ${rule.cutoffMinutes}
      )
    `);

    // One statement. Generating dates in TypeScript and inserting them one by
    // one would be several hundred round trips for a season, and would have to
    // reimplement the timezone arithmetic the database already does correctly.
    const inserted = await this.db.execute<{ id: string }>(sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total, status)
      SELECT ${id},
             (day + ${rule.startTime}::time) AT TIME ZONE 'Africa/Casablanca',
             ${rule.capacity},
             'OPEN'
      FROM generate_series(${rule.validFrom}::date, ${rule.validTo}::date, interval '1 day') AS day
      WHERE EXTRACT(ISODOW FROM day)::int = ANY(${sql.param(rule.daysOfWeek)}::int[])
        -- A departure already in the past is not a departure. Generating one
        -- would put a slot nobody can book into every availability count.
        AND (day + ${rule.startTime}::time) AT TIME ZONE 'Africa/Casablanca' > now()
      -- Re-running the same pattern must not fail, and must not duplicate: an
      -- operator extending a season by a month re-submits the whole window.
      ON CONFLICT (experience_id, starts_at) DO NOTHING
      RETURNING id
    `);

    const expected = await this.db.execute<{ count: string }>(sql`
      SELECT count(*)::text AS count
      FROM generate_series(${rule.validFrom}::date, ${rule.validTo}::date, interval '1 day') AS day
      WHERE EXTRACT(ISODOW FROM day)::int = ANY(${sql.param(rule.daysOfWeek)}::int[])
        AND (day + ${rule.startTime}::time) AT TIME ZONE 'Africa/Casablanca' > now()
    `);

    const created = inserted.length;
    const skipped = Number(expected[0]?.count ?? 0) - created;

    this.logger.log({ experienceId: id, created, skipped }, 'Departures generated');

    return { created, skipped };
  }

  async addSlot(
    operatorId: string,
    id: string,
    slot: { startsAt: string; capacity: number },
  ): Promise<{ created: boolean }> {
    await this.owned(operatorId, id);

    const rows = await this.db.execute<{ id: string }>(sql`
      INSERT INTO availability_slots (experience_id, starts_at, capacity_total, status)
      VALUES (${id}, ${slot.startsAt}::timestamptz, ${slot.capacity}, 'OPEN')
      ON CONFLICT (experience_id, starts_at) DO NOTHING
      RETURNING id
    `);

    return { created: rows.length > 0 };
  }

  /**
   * Upcoming departures, with what is already committed on each.
   *
   * The four capacity figures are returned separately rather than as one
   * "seats left": an operator declaring seats they sold at their own desk
   * (EF-209) needs to see what is booked, what is held mid-checkout, and what
   * they have already blocked — a single remaining figure hides which of those
   * a refusal came from.
   */
  async slots(
    operatorId: string,
    id: string,
  ): Promise<
    {
      id: string;
      startsAt: string;
      status: string;
      capacityTotal: number;
      capacityBooked: number;
      capacityHeld: number;
      capacityExternal: number;
    }[]
  > {
    await this.owned(operatorId, id);

    const rows = await this.db.execute<{
      id: string;
      starts_at: string;
      status: string;
      capacity_total: number;
      capacity_booked: number;
      capacity_held: number;
      capacity_external: number;
    }>(sql`
      SELECT id, starts_at::text, status::text,
             capacity_total, capacity_booked, capacity_held, capacity_external
      FROM availability_slots
      WHERE experience_id = ${id} AND starts_at >= now()
      ORDER BY starts_at
      LIMIT 200
    `);

    return rows.map((row) => ({
      id: row.id,
      startsAt: row.starts_at,
      status: row.status,
      capacityTotal: row.capacity_total,
      capacityBooked: row.capacity_booked,
      capacityHeld: row.capacity_held,
      capacityExternal: row.capacity_external,
    }));
  }

  // ---------------------------------------------------------------------------
  // Publication
  // ---------------------------------------------------------------------------

  /**
   * Submits a draft for review.
   *
   * Readiness is checked here and reported in full. Refusing with a single
   * "incomplete" would send the operator hunting; the list says exactly what to
   * do next, which is the difference between finishing in ten minutes and
   * abandoning.
   */
  async submit(operatorId: string, id: string): Promise<{ status: ExperienceStatus }> {
    const current = await this.owned(operatorId, id);
    const readiness = await this.readiness(id);

    if (!readiness.ready) {
      throw new ApiException('CHANGE_NOT_ALLOWED', `Il manque : ${readiness.missing.join(', ')}`);
    }

    return this.transition(id, current.status, 'IN_REVIEW', 'OPERATOR');
  }

  async setPaused(
    operatorId: string,
    id: string,
    paused: boolean,
  ): Promise<{ status: ExperienceStatus }> {
    const current = await this.owned(operatorId, id);

    return this.transition(id, current.status, paused ? 'PAUSED' : 'ACTIVE', 'OPERATOR');
  }

  /**
   * Reopens a paused listing for editing.
   *
   * It cannot be resumed from here: the only way back on sale is another
   * review, so an approved listing never changes unseen (RG-104).
   */
  async reopen(operatorId: string, id: string): Promise<{ status: ExperienceStatus }> {
    const current = await this.owned(operatorId, id);

    return this.transition(id, current.status, 'DRAFT', 'OPERATOR');
  }

  /**
   * Moves an experience, or refuses to.
   *
   * The transition table is the authority, not the caller. It is what makes
   * "nothing becomes ACTIVE without a human" (RG-104) a property of the system
   * rather than of whoever wrote the last route.
   */
  async transition(
    id: string,
    from: ExperienceStatus,
    to: ExperienceStatus,
    actor: TransitionActor,
    reason?: string,
  ): Promise<{ status: ExperienceStatus }> {
    const decision = canTransition(from, to, actor);

    if (!decision.allowed) {
      throw new ApiException(
        'CHANGE_NOT_ALLOWED',
        decision.reason === 'ACTOR_NOT_PERMITTED'
          ? 'Ce changement d’état ne vous appartient pas'
          : `Transition impossible : ${from} → ${to}`,
      );
    }

    await this.db.execute(sql`
      UPDATE experiences
      SET status = ${to}::experience_status,
          published_at = CASE WHEN ${to} = 'ACTIVE' THEN coalesce(published_at, now())
                              ELSE published_at END,
          updated_at = now()
      WHERE id = ${id} AND status = ${from}::experience_status
    `);

    this.logger.log({ experienceId: id, from, to, actor, reason }, 'Experience status changed');

    return { status: to };
  }

  // ---------------------------------------------------------------------------
  // Reading
  // ---------------------------------------------------------------------------

  /**
   * The taxonomy the wizard's first step picks from.
   *
   * French only: the pro interface serves French and Arabic (EF-323 is a
   * traveller-site concern), and a category with no French name is a content
   * gap to fill, not a reason to hide it from the picker — the slug stands in
   * until it is.
   */
  async categories(): Promise<
    { id: string; slug: string; name: string; level: number; parentId: string | null }[]
  > {
    const rows = await this.db.execute<{
      id: string;
      slug: string;
      level: number;
      parent_id: string | null;
      name: string;
    }>(sql`
      SELECT c.id, c.slug, c.level, c.parent_id, coalesce(i.name, c.slug) AS name
      FROM categories c
      LEFT JOIN category_i18n i ON i.category_id = c.id AND i.lang = 'fr'
      ORDER BY c.level, c.sort_order
    `);

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      level: row.level,
      parentId: row.parent_id,
    }));
  }

  /**
   * The operator's listings, in one round trip.
   *
   * Counted in the query rather than per row. Summarising each listing
   * separately meant three statements apiece — counts, then readiness, then its
   * photographs — so an operator with twenty experiences opened their main
   * screen with sixty round trips, and it got worse the more successful they
   * were. The readiness rules still live in the domain; only the gathering
   * moved.
   */
  async list(operatorId: string): Promise<ExperienceSummary[]> {
    const rows = await this.db.execute<{
      id: string;
      slug: string;
      status: ExperienceStatus;
      title: string | null;
      city: string;
      approved: string;
      pending: string;
      pricing: string;
      departures: string;
      has_content: boolean;
      requires_licence: boolean;
      valid_licence: string;
      portrait: string;
      landscape: string;
    }>(sql`
      SELECT e.id, e.slug, e.status::text AS status, e.city,
             (SELECT t.title FROM experience_i18n t
              WHERE t.experience_id = e.id ORDER BY (t.lang = 'fr') DESC LIMIT 1) AS title,
             counts.approved, counts.pending, counts.portrait, counts.landscape,
             (SELECT count(*) FROM pricing_rules p
              WHERE p.experience_id = e.id)::text AS pricing,
             (SELECT count(*) FROM availability_slots s
              WHERE s.experience_id = e.id AND s.status = 'OPEN' AND s.starts_at > now())::text
               AS departures,
             EXISTS (SELECT 1 FROM experience_i18n t
                     WHERE t.experience_id = e.id AND length(t.description) >= 120) AS has_content,
             e.requires_guide_license AS requires_licence,
             (SELECT count(*) FROM operator_documents d
              WHERE d.operator_id = e.operator_id AND d.doc_type = 'GUIDE_LICENSE'
                AND d.status = 'VALID'
                AND (d.expires_at IS NULL OR d.expires_at > current_date))::text AS valid_licence
      FROM experiences e
      JOIN LATERAL (
        SELECT
          count(*) FILTER (WHERE m.review_status = 'APPROVED')::text AS approved,
          count(*) FILTER (WHERE m.review_status = 'PENDING')::text  AS pending,
          -- A square image serves either layout, so it counts for both.
          count(*) FILTER (WHERE m.review_status = 'APPROVED' AND m.is_portrait)::text
            AS portrait,
          count(*) FILTER (WHERE m.review_status = 'APPROVED' AND NOT m.is_portrait)::text
            AS landscape
        FROM experience_media m
        WHERE m.experience_id = e.id AND m.type = 'PHOTO'
      ) counts ON true
      WHERE e.operator_id = ${operatorId} AND e.deleted_at IS NULL
      ORDER BY e.created_at DESC
    `);

    return rows.map((row) => {
      // The same rule `readiness()` applies, given the counts this query
      // already gathered rather than a second read — placeholders standing in
      // for photos the single-listing path fetches individually, since
      // `checkMediaSet` only ever looks at each one's orientation.
      const missing = deriveMissing({
        hasContent: row.has_content,
        pricingCount: Number(row.pricing),
        departuresCount: Number(row.departures),
        requiresLicence: row.requires_licence,
        validLicenceCount: Number(row.valid_licence),
        photos: [
          ...Array.from({ length: Number(row.portrait) }, () => ({
            orientation: 'PORTRAIT' as const,
          })),
          ...Array.from({ length: Number(row.landscape) }, () => ({
            orientation: 'LANDSCAPE' as const,
          })),
        ],
      });

      return {
        id: row.id,
        slug: row.slug,
        status: row.status,
        title: row.title,
        city: row.city,
        approvedPhotos: Number(row.approved),
        pendingPhotos: Number(row.pending),
        hasPricing: Number(row.pricing) > 0,
        upcomingDepartures: Number(row.departures),
        readiness: missing.length === 0 ? { ready: true } : { ready: false, missing },
      };
    });
  }

  async detail(operatorId: string, id: string): Promise<ExperienceDetail> {
    const current = await this.owned(operatorId, id);
    const summary = await this.summarise(current);

    const [basics] = await this.db.execute<{
      category_id: string | null;
      duration_minutes: number;
      min_pax: number;
      max_pax: number;
      requires_guide_license: boolean;
      privatisable: boolean;
      languages: string[];
    }>(sql`
      SELECT category_id, duration_minutes, min_pax, max_pax, requires_guide_license,
             privatisable, languages
      FROM experiences WHERE id = ${id}
    `);

    const contentRows = await this.db.execute<{
      lang: string;
      title: string;
      summary: string;
      description: string;
      highlights: string[] | null;
      included: string[] | null;
      not_included: string[] | null;
      to_bring: string[] | null;
      meeting_instructions: string | null;
    }>(sql`
      SELECT lang::text AS lang, title, summary, description, highlights, included,
             not_included, to_bring, meeting_instructions
      FROM experience_i18n WHERE experience_id = ${id} ORDER BY lang
    `);

    const pricingRows = await this.db.execute<{
      id: string;
      pricing_mode: string;
      audience: string;
      priority: number;
      price_adult_cents: number;
      price_child_cents: number | null;
      price_infant_cents: number | null;
      price_group_cents: number | null;
      valid_from: string | null;
      valid_to: string | null;
    }>(sql`
      SELECT id, pricing_mode::text AS pricing_mode, audience::text AS audience, priority,
             price_adult_cents, price_child_cents, price_infant_cents, price_group_cents,
             valid_from::text AS valid_from, valid_to::text AS valid_to
      FROM pricing_rules WHERE experience_id = ${id} ORDER BY priority DESC, created_at
    `);

    const tierRows =
      pricingRows.length === 0
        ? []
        : await this.db.execute<{
            id: string;
            pricing_rule_id: string;
            min_pax: number;
            max_pax: number;
            price_cents: number;
          }>(sql`
            SELECT id, pricing_rule_id, min_pax, max_pax, price_cents
            FROM price_tiers
            WHERE pricing_rule_id = ANY(${sql.param(pricingRows.map((rule) => rule.id))}::uuid[])
            ORDER BY min_pax
          `);

    const mediaRows = await this.db.execute<{
      id: string;
      url: string;
      alt_fr: string | null;
      alt_en: string | null;
      alt_es: string | null;
      credit: string | null;
      position: number;
      review_status: string;
      is_portrait: boolean | null;
    }>(sql`
      SELECT id, url, alt_fr, alt_en, alt_es, credit, position,
             review_status::text AS review_status, is_portrait
      FROM experience_media
      WHERE experience_id = ${id} AND type = 'PHOTO'
      ORDER BY position
    `);

    return {
      ...summary,
      categoryId: basics?.category_id ?? null,
      durationMinutes: Number(basics?.duration_minutes ?? 0),
      minPax: Number(basics?.min_pax ?? 1),
      maxPax: Number(basics?.max_pax ?? 1),
      requiresGuideLicense: basics?.requires_guide_license ?? false,
      privatisable: basics?.privatisable ?? false,
      languages: basics?.languages ?? [],
      content: contentRows.map((row) => ({
        lang: row.lang,
        title: row.title,
        summary: row.summary,
        description: row.description,
        highlights: row.highlights ?? [],
        included: row.included ?? [],
        notIncluded: row.not_included ?? [],
        toBring: row.to_bring ?? [],
        meetingInstructions: row.meeting_instructions,
      })),
      pricingRules: pricingRows.map((rule) => ({
        id: rule.id,
        pricingMode: rule.pricing_mode,
        audience: rule.audience,
        priority: rule.priority,
        priceAdultCents: Number(rule.price_adult_cents),
        priceChildCents: rule.price_child_cents === null ? null : Number(rule.price_child_cents),
        priceInfantCents: rule.price_infant_cents === null ? null : Number(rule.price_infant_cents),
        priceGroupCents: rule.price_group_cents === null ? null : Number(rule.price_group_cents),
        validFrom: rule.valid_from,
        validTo: rule.valid_to,
        tiers: tierRows
          .filter((tier) => tier.pricing_rule_id === rule.id)
          .map((tier) => ({
            id: tier.id,
            minPax: Number(tier.min_pax),
            maxPax: Number(tier.max_pax),
            priceCents: Number(tier.price_cents),
          })),
      })),
      media: mediaRows.map((row) => ({
        id: row.id,
        url: row.url,
        altFr: row.alt_fr,
        altEn: row.alt_en,
        altEs: row.alt_es,
        credit: row.credit,
        position: row.position,
        reviewStatus: row.review_status,
        isPortrait: row.is_portrait,
      })),
    };
  }

  private async summarise(row: {
    id: string;
    slug: string;
    status: ExperienceStatus;
    title: string | null;
    city: string;
  }): Promise<ExperienceSummary> {
    const [counts] = await this.db.execute<{
      approved: string;
      pending: string;
      pricing: string;
      departures: string;
    }>(sql`
      SELECT
        (SELECT count(*) FROM experience_media m
         WHERE m.experience_id = ${row.id} AND m.review_status = 'APPROVED')::text AS approved,
        (SELECT count(*) FROM experience_media m
         WHERE m.experience_id = ${row.id} AND m.review_status = 'PENDING')::text AS pending,
        (SELECT count(*) FROM pricing_rules p
         WHERE p.experience_id = ${row.id})::text AS pricing,
        (SELECT count(*) FROM availability_slots s
         WHERE s.experience_id = ${row.id} AND s.status = 'OPEN'
           AND s.starts_at > now())::text AS departures
    `);

    return {
      id: row.id,
      slug: row.slug,
      status: row.status,
      title: row.title,
      city: row.city,
      approvedPhotos: Number(counts?.approved ?? 0),
      pendingPhotos: Number(counts?.pending ?? 0),
      hasPricing: Number(counts?.pricing ?? 0) > 0,
      upcomingDepartures: Number(counts?.departures ?? 0),
      readiness: await this.readiness(row.id),
    };
  }

  /**
   * What is still missing before this can be submitted.
   *
   * Reported at every read, not only on submission. An operator who learns at
   * the last step that they need a portrait photograph has already spent their
   * ten minutes.
   *
   * Photographs are counted **approved**, not uploaded: five pending files are
   * not five photographs, and letting them count would put an unreviewed
   * listing in front of a reviewer as complete.
   */
  async readiness(id: string): Promise<Readiness> {
    const [row] = await this.db.execute<{
      has_content: boolean;
      pricing: string;
      departures: string;
      requires_licence: boolean;
      valid_licence: string;
    }>(sql`
      SELECT
        EXISTS (SELECT 1 FROM experience_i18n t
                WHERE t.experience_id = e.id AND length(t.description) >= 120) AS has_content,
        (SELECT count(*) FROM pricing_rules p WHERE p.experience_id = e.id)::text AS pricing,
        (SELECT count(*) FROM availability_slots s
         WHERE s.experience_id = e.id AND s.status = 'OPEN' AND s.starts_at > now())::text
          AS departures,
        e.requires_guide_license AS requires_licence,
        -- RG-101: a guided experience cannot publish without a valid licence
        -- held by its operator. Checked at submission as well as by the nightly
        -- compliance sweep, so a listing never reaches review already blocked.
        (SELECT count(*) FROM operator_documents d
         WHERE d.operator_id = e.operator_id AND d.doc_type = 'GUIDE_LICENSE'
           AND d.status = 'VALID'
           AND (d.expires_at IS NULL OR d.expires_at > current_date))::text AS valid_licence
      FROM experiences e WHERE e.id = ${id}
    `);

    if (!row) throw ApiException.notFound('Experience');

    const photos = await this.db.execute<{ is_portrait: boolean | null }>(sql`
      SELECT is_portrait FROM experience_media
      WHERE experience_id = ${id} AND review_status = 'APPROVED' AND type = 'PHOTO'
    `);

    const missing = deriveMissing({
      hasContent: row.has_content,
      pricingCount: Number(row.pricing),
      departuresCount: Number(row.departures),
      requiresLicence: row.requires_licence,
      validLicenceCount: Number(row.valid_licence),
      photos: photos.map((photo) => ({
        orientation: photo.is_portrait ? ('PORTRAIT' as const) : ('LANDSCAPE' as const),
      })),
    });

    return missing.length === 0 ? { ready: true } : { ready: false, missing };
  }

  // ---------------------------------------------------------------------------

  /**
   * The experience, if it belongs to this operator.
   *
   * Ownership is a WHERE clause, never a check after the fact. An operator must
   * not be able to read — or price, or publish — another's listing by knowing
   * its id, and the only reliable way to guarantee that is for the query never
   * to return it.
   */
  private async owned(
    operatorId: string,
    id: string,
  ): Promise<{
    id: string;
    slug: string;
    status: ExperienceStatus;
    title: string | null;
    city: string;
  }> {
    const rows = await this.db.execute<{
      id: string;
      slug: string;
      status: ExperienceStatus;
      title: string | null;
      city: string;
    }>(sql`
      SELECT e.id, e.slug, e.status::text AS status, e.city,
             (SELECT t.title FROM experience_i18n t
              WHERE t.experience_id = e.id ORDER BY (t.lang = 'fr') DESC LIMIT 1) AS title
      FROM experiences e
      WHERE e.id = ${id} AND e.operator_id = ${operatorId} AND e.deleted_at IS NULL
    `);

    if (!rows[0]) throw ApiException.notFound('Experience');
    return rows[0];
  }

  /**
   * A stable, unique slug.
   *
   * Derived once from the title and the city, then suffixed if taken. It never
   * changes afterwards: a slug that followed the title would discard every
   * inbound link and ranking signal each time an operator improved their
   * wording (RG-141).
   */
  private async allocateSlug(title: string, city: string): Promise<string> {
    const base = slugify(`${city}-${title}`).slice(0, 100) || 'experience';

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;

      const taken = await this.db.execute<{ id: string }>(sql`
        SELECT id FROM experiences WHERE slug = ${candidate}
      `);

      if (taken.length === 0) return candidate;
    }

    return `${base}-${Date.now().toString(36)}`;
  }
}

/**
 * What is still missing before a listing may be submitted, given the counts a
 * caller already read.
 *
 * `list()` and `readiness()` used to each derive this independently — the same
 * business rule computed two ways, one from aggregate photo counts, one from a
 * per-photo query. A new shortfall added to only one of them is how the bulk
 * operator view and the single-listing view come to silently disagree about
 * what "ready" means.
 */
function deriveMissing(input: {
  hasContent: boolean;
  pricingCount: number;
  departuresCount: number;
  requiresLicence: boolean;
  validLicenceCount: number;
  photos: { orientation: 'PORTRAIT' | 'LANDSCAPE' }[];
}): ReadinessShortfall[] {
  const missing: ReadinessShortfall[] = [];

  if (!input.hasContent) missing.push('NO_CONTENT');
  if (input.pricingCount === 0) missing.push('NO_PRICING');
  if (input.departuresCount === 0) missing.push('NO_DEPARTURE');
  if (input.requiresLicence && input.validLicenceCount === 0) missing.push('NO_GUIDE_LICENCE');

  missing.push(...checkMediaSet(input.photos).shortfalls);

  return missing;
}

/** Lowercase, unaccented, hyphen-separated. Nothing a URL has to escape. */
function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
