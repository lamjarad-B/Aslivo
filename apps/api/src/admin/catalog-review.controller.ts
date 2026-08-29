import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import {
  reviewDecisionSchema,
  uuidSchema,
  type AccessTokenClaims,
  type ReviewDecision,
} from '@aslivo/contracts';
import type { ExperienceStatus } from '@aslivo/domain';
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
      submitted_at: string;
      pending_photos: string;
    }>(sql`
      SELECT e.id, e.slug, e.city, o.legal_name AS operator_name, e.updated_at AS submitted_at,
             (SELECT t.title FROM experience_i18n t
              WHERE t.experience_id = e.id ORDER BY (t.lang = 'fr') DESC LIMIT 1) AS title,
             (SELECT count(*) FROM experience_media m
              WHERE m.experience_id = e.id AND m.review_status = 'PENDING')::text
               AS pending_photos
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
      submittedAt: new Date(row.submitted_at),
      pendingPhotos: Number(row.pending_photos),
    }));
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

    const outcome = await this.experiences.transition(
      experienceId,
      current.status,
      body.decision === 'APPROVE' ? 'ACTIVE' : 'DRAFT',
      'ADMIN',
      body.reason,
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

    const updated = await this.db.execute<{ id: string }>(sql`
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
