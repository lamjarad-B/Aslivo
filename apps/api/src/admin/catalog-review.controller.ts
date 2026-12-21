import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import {
  reviewDecisionSchema,
  uuidSchema,
  type AccessTokenClaims,
  type ReviewDecision,
} from '@aslivo/contracts';
import { checkMediaSet, type ExperienceStatus } from '@aslivo/domain';
import { ApiException } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AllowPrincipals, RequireRoles } from '../auth/decorators/roles.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { DATABASE, type Db } from '../database/database.module';
import { ExperienceService } from '../operator/experience.service';

/**
 * Catalogue review (RG-103, RG-104).
 *
 * Nothing reaches the catalogue without a person deciding. That is not a
 * workflow preference: the regulatory checks — a guide licence for a guided
 * experience, insurance in force — are the platform's actual differentiator,
 * and an automatic path to publication would make them decorative.
 *
 * The same applies to photographs. The charter's mechanical half is enforced at
 * upload; composition and subject need eyes, and refusing is the whole point —
 * the international catalogues look mediocre in Morocco precisely because
 * nobody looks at what gets uploaded.
 */
@ApiTags('admin')
@ApiBearerAuth()
@AllowPrincipals('ADMIN')
@Controller('admin/catalog')
export class CatalogReviewController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly experiences: ExperienceService,
  ) {}

  @Get('queue')
  @RequireRoles('ADMIN', 'CONTENT')
  @ApiOperation({ summary: 'Experiences awaiting review, oldest first' })
  async queue() {
    const rows = await this.db.execute<{
      id: string;
      slug: string;
      city: string;
      title: string | null;
      operator_name: string;
      version: string;
      submitted_at: string;
      pending_photos: string;
      upcoming_bookings: string;
    }>(sql`
      SELECT e.id, e.slug, e.city, o.legal_name AS operator_name, e.updated_at::text AS version,e.updated_at AS submitted_at,
             (SELECT t.title FROM experience_i18n t
              WHERE t.experience_id = e.id ORDER BY (t.lang = 'fr') DESC LIMIT 1) AS title,
             (SELECT count(*) FROM experience_media m
              WHERE m.experience_id = e.id AND m.review_status = 'PENDING')::text
               AS pending_photos,
             (SELECT count(*) FROM bookings b JOIN availability_slots s ON s.id = b.slot_id
              WHERE b.experience_id = e.id AND b.status = 'CONFIRMED' AND s.starts_at > now())::text
               AS upcoming_bookings
      FROM experiences e
      JOIN operators o ON o.id = e.operator_id
      WHERE e.status = 'IN_REVIEW' AND e.deleted_at IS NULL
      -- Oldest first. A queue ordered any other way leaves the same submission
      -- at the bottom for ever, and the operator watching it is the one who
      -- concludes the platform does not work.
      ORDER BY e.updated_at
      LIMIT 100
    `);

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      city: row.city,
      title: row.title,
      operatorName: row.operator_name,
      version: row.version,
      submittedAt: new Date(row.submitted_at),
      pendingPhotos: Number(row.pending_photos),
      upcomingBookings: Number(row.upcoming_bookings),
    }));
  }

  /**
   * One submission, with everything a reviewer has to decide on (EF-291).
   *
   * The queue gave a count of pending photographs and nothing to look at, so
   * approving a listing meant approving photographs sight unseen — which makes
   * the charter a form somebody fills in rather than a standard anybody
   * upholds. This returns the copy, every photograph with its own status, and
   * the mechanical shortfalls the set still has.
   *
   * The shortfalls are computed against what would be approved, not what is
   * approved now: a reviewer needs to know whether the set *will* satisfy
   * RG-103 once they have said yes to what is in front of them, not whether it
   * did before they started.
   */
  @Get('experiences/:id')
  @RequireRoles('ADMIN', 'CONTENT')
  @ApiOperation({ summary: 'A submission, with its photographs and charter shortfalls (EF-291)' })
  async submission(@Param('id') id: string) {
    const experienceId = parseId(id);

    const [experience] = await this.db.execute<{
      id: string;
      slug: string;
      city: string;
      version: string;
      status: string;
      duration_minutes: number;
      min_pax: number;
      max_pax: number;
      min_age: number | null;
      difficulty: string | null;
      operator_name: string;
      title: string | null;
      summary: string | null;
      description: string | null;
      meeting_instructions: string | null;
    }>(sql`
      SELECT e.id, e.slug, e.city, e.updated_at::text AS version, e.status::text AS status, e.duration_minutes,
             e.min_pax, e.max_pax, e.min_age, e.difficulty::text AS difficulty,
             o.legal_name AS operator_name,
             i.title, i.summary, i.description, i.meeting_instructions
      FROM experiences e
      JOIN operators o ON o.id = e.operator_id
      LEFT JOIN LATERAL (
        SELECT t.* FROM experience_i18n t
        WHERE t.experience_id = e.id ORDER BY (t.lang = 'fr') DESC LIMIT 1
      ) i ON true
      WHERE e.id = ${experienceId} AND e.deleted_at IS NULL
    `);

    if (!experience) throw ApiException.notFound('Experience');

    const media = await this.db.execute<{
      id: string;
      url: string;
      review_status: string;
      rejection_reason: string | null;
      width: number | null;
      height: number | null;
      is_portrait: boolean | null;
      credit: string | null;
      alt_fr: string | null;
      position: number;
    }>(sql`
      SELECT id, url, review_status::text AS review_status, rejection_reason,
             width, height, is_portrait, credit, alt_fr, position
      FROM experience_media
      WHERE experience_id = ${experienceId}
      ORDER BY position
    `);

    // Travellers who already hold a place on terms this submission may change.
    // Dates and headcounts only: judging a listing needs nobody's name.
    const departures = await this.db.execute<{
      starts_at: string;
      bookings: string;
      guests: string;
    }>(sql`
      SELECT s.starts_at, count(*)::text AS bookings,
             sum(b.pax_adult + b.pax_child + b.pax_infant)::text AS guests
      FROM bookings b
      JOIN availability_slots s ON s.id = b.slot_id
      WHERE b.experience_id = ${experienceId} AND b.status = 'CONFIRMED' AND s.starts_at > now()
      GROUP BY s.id, s.starts_at
      ORDER BY s.starts_at
    `);

    const orientationOf = (row: {
      is_portrait: boolean | null;
      width: number | null;
      height: number | null;
    }) => {
      if (row.is_portrait === true) return 'PORTRAIT' as const;
      if (row.width !== null && row.height !== null && row.width === row.height) {
        return 'SQUARE' as const;
      }
      return 'LANDSCAPE' as const;
    };

    // What the set looks like if the reviewer approves everything still
    // pending — the question they are actually answering.
    const prospective = media
      .filter((row) => row.review_status !== 'REJECTED')
      .map((row) => ({ orientation: orientationOf(row) }));

    return {
      id: experience.id,
      slug: experience.slug,
      city: experience.city,
      version: experience.version,
      status: experience.status,
      durationMinutes: Number(experience.duration_minutes),
      minPax: Number(experience.min_pax),
      maxPax: Number(experience.max_pax),
      minAge: experience.min_age === null ? null : Number(experience.min_age),
      difficulty: experience.difficulty,
      operatorName: experience.operator_name,
      title: experience.title,
      summary: experience.summary,
      description: experience.description,
      meetingInstructions: experience.meeting_instructions,
      media: media.map((row) => ({
        id: row.id,
        url: row.url,
        reviewStatus: row.review_status,
        rejectionReason: row.rejection_reason,
        width: row.width,
        height: row.height,
        orientation: orientationOf(row),
        credit: row.credit,
        altFr: row.alt_fr,
      })),
      charter: checkMediaSet(prospective),
      bookedDepartures: departures.map((row) => ({
        startsAt: new Date(row.starts_at),
        bookings: Number(row.bookings),
        guests: Number(row.guests),
      })),
    };
  }

  @Post('experiences/:id/decision')
  @HttpCode(200)
  @RequireRoles('ADMIN', 'CONTENT')
  @ApiOperation({ summary: 'Approves or returns a submitted experience (RG-104)' })
  async decide(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewDecisionSchema)) body: ReviewDecision,
  ) {
    const experienceId = parseId(id);

    const rows = await this.db.execute<{ status: ExperienceStatus }>(sql`
      SELECT status::text AS status FROM experiences WHERE id = ${experienceId}
    `);

    const current = rows[0];
    if (!current) throw ApiException.notFound('Experience');

    if (!body.version || current.status !== 'IN_REVIEW')
      throw ApiException.conflict('Rechargez la fiche avant de décider.');
    const outcome = await this.experiences.transition(
      experienceId,
      current.status,
      body.decision === 'APPROVE' ? 'ACTIVE' : 'DRAFT',
      'ADMIN',
      { reason: body.reason, version: body.version },
    );

    await this.audit(principal.sub, experienceId, `catalog.${body.decision.toLowerCase()}`, {
      reason: body.reason ?? null,
    });

    return outcome;
  }

  @Post('media/:mediaId/decision')
  @HttpCode(200)
  @RequireRoles('ADMIN', 'CONTENT')
  @ApiOperation({ summary: 'Approves or refuses one photograph (RG-103)' })
  async decideMedia(
    @Principal() principal: AccessTokenClaims,
    @Param('mediaId') mediaId: string,
    @Body(new ZodValidationPipe(reviewDecisionSchema)) body: ReviewDecision,
  ) {
    const id = parseId(mediaId);

    if (!body.version) throw ApiException.conflict('Rechargez la fiche avant de décider.');
    await this.db.transaction(async (tx) => {
      const [current] = await tx.execute<{ version: string; status: string }>(
        sql`SELECT e.updated_at::text AS version,e.status FROM experiences e JOIN experience_media m ON m.experience_id=e.id WHERE m.id=${id} FOR UPDATE OF e`,
      );
      if (!current) throw ApiException.notFound('Media');
      if (current.status !== 'IN_REVIEW' || body.version !== current.version)
        throw ApiException.conflict('Rechargez la fiche avant de décider.');
      const updated = await tx.execute<{ id: string }>(sql`
      UPDATE experience_media
      SET review_status = ${body.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED'}::media_review_status,
          rejection_reason = ${body.decision === 'APPROVE' ? null : (body.reason ?? null)},
          reviewed_by = ${principal.sub},
          reviewed_at = now(),
          updated_at = now()
      WHERE id = ${id}
      RETURNING id
    `);

      if (updated.length === 0) throw ApiException.notFound('Media');
    });

    // A refusal is recorded with its reason, and the row is kept. An operator
    // told only "rejected" re-uploads the same photograph, and the reviewer
    // sees it again.
    await this.audit(principal.sub, id, `media.${body.decision.toLowerCase()}`, {
      reason: body.reason ?? null,
    });

    return { mediaId: id, decision: body.decision };
  }

  private async audit(
    actorId: string,
    entityId: string,
    action: string,
    diff: Record<string, unknown>,
  ): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO audit_log (actor_type, actor_id, action, entity_type, entity_id, diff)
      VALUES ('ADMIN', ${actorId}, ${action}, 'experience', ${entityId},
              ${JSON.stringify(diff)}::jsonb)
    `);
  }
}

function parseId(raw: string): string {
  const parsed = uuidSchema.safeParse(raw);
  if (!parsed.success) throw ApiException.notFound('Experience');
  return parsed.data;
}
