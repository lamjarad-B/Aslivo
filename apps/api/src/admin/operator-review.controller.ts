import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { type AccessTokenClaims } from '@aslivo/contracts';
import { OBJECT_STORAGE, type ObjectStorage } from '@aslivo/integrations';
import { ApiException } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AllowPrincipals, RequireRoles } from '../auth/decorators/roles.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Operator verification (EF-290).
 *
 * `POST /admin/operators/:id/validation` has existed since Phase 13 and flips
 * an operator to VERIFIED. Nothing ever listed who was waiting, and nothing
 * let a reviewer open the documents the decision is supposed to rest on — so
 * the one control that makes this platform's compliance mean anything was a
 * button with no evidence behind it.
 *
 * The checklist is the documents themselves. A separate checklist table would
 * be a second place for the same facts to live, and the one that drifts is
 * always the copy.
 */

const documentDecisionSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reason: z.string().trim().max(1000).optional(),
    /**
     * Corrected by the reviewer against the document itself.
     *
     * The operator types a date from memory; the reviewer is looking at the
     * paper. This is what the nightly compliance sweep will act on, and it
     * withdraws experiences from sale without asking anyone — so the value it
     * reads should be the one a person confirmed.
     */
    expiresAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .refine((value) => value.decision !== 'REJECT' || Boolean(value.reason?.trim()), {
    path: ['reason'],
    message: 'Un motif est obligatoire pour refuser une pièce.',
  });

@ApiTags('admin')
@ApiBearerAuth()
@AllowPrincipals('ADMIN')
@Controller('admin/operators')
export class OperatorReviewController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  @Get()
  @RequireRoles('ADMIN', 'OPS', 'SUPPORT')
  @ApiOperation({ summary: 'Operators awaiting verification, oldest signup first' })
  async list(@Query('status') status?: string) {
    const wanted = status && /^[A-Z_]+$/.test(status) ? status : 'PENDING';

    const rows = await this.db.execute<{
      id: string;
      legal_name: string;
      contact_name: string;
      phone: string;
      email: string;
      city: string;
      status: string;
      created_at: string;
      documents: string;
      pending_documents: string;
    }>(sql`
      SELECT o.id, o.legal_name, o.contact_name, o.phone, o.email, o.city,
             o.status::text, o.created_at::text,
             (SELECT count(*) FROM operator_documents d WHERE d.operator_id = o.id)::text
               AS documents,
             (SELECT count(*) FROM operator_documents d
              WHERE d.operator_id = o.id AND d.status = 'PENDING')::text AS pending_documents
      FROM operators o
      WHERE o.status = ${wanted}::operator_status AND o.deleted_at IS NULL
      -- Oldest first. Anything else leaves the same signup at the bottom for
      -- ever, and that operator is the one who concludes nobody is looking.
      ORDER BY o.created_at
      LIMIT 200
    `);

    return rows.map((row) => ({
      id: row.id,
      legalName: row.legal_name,
      contactName: row.contact_name,
      phone: row.phone,
      email: row.email,
      city: row.city,
      status: row.status,
      createdAt: row.created_at,
      documents: Number(row.documents),
      pendingDocuments: Number(row.pending_documents),
    }));
  }

  @Get(':id/documents')
  @RequireRoles('ADMIN', 'OPS')
  @ApiOperation({ summary: 'An operator’s compliance file, with links to read each piece' })
  async documents(@Param('id') operatorId: string) {
    const rows = await this.db.execute<{
      id: string;
      doc_type: string;
      status: string;
      file_url: string;
      file_hash_sha256: string;
      issued_at: string | null;
      expires_at: string | null;
      rejection_reason: string | null;
      created_at: string;
    }>(sql`
      SELECT id, doc_type::text, status::text, file_url, file_hash_sha256,
             issued_at::text, expires_at::text, rejection_reason, created_at::text
      FROM operator_documents
      WHERE operator_id = ${operatorId}
      ORDER BY created_at DESC
    `);

    // Signed per request, not stored. These objects are private, and a link
    // baked into a response that a browser caches is a link that outlives the
    // session it was issued for.
    return Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        docType: row.doc_type,
        status: row.status,
        // The first eight characters are enough to compare two uploads by eye;
        // the whole digest is on the row for anyone who needs to verify one.
        hashPrefix: row.file_hash_sha256.slice(0, 8),
        issuedAt: row.issued_at,
        expiresAt: row.expires_at,
        rejectionReason: row.rejection_reason,
        createdAt: row.created_at,
        url: await this.storage.presignDownload(row.file_url).catch(() => null),
      })),
    );
  }

  @Post('documents/:documentId/decision')
  @RequireRoles('ADMIN', 'OPS')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accepts or refuses one compliance document' })
  async decideDocument(
    @Principal() principal: AccessTokenClaims,
    @Param('documentId') documentId: string,
    @Body(new ZodValidationPipe(documentDecisionSchema))
    body: z.infer<typeof documentDecisionSchema>,
  ) {
    const status = body.decision === 'APPROVE' ? 'VALID' : 'REJECTED';

    return this.db.transaction(async (tx) => {
      const updated = await tx.execute<{ id: string; operator_id: string }>(sql`
        UPDATE operator_documents
        SET status = ${status}::document_status,
            rejection_reason = ${body.decision === 'APPROVE' ? null : (body.reason ?? null)},
            -- Only overwritten when the reviewer states one, so approving
            -- without touching the date keeps what the operator declared
            -- rather than blanking the column the compliance sweep reads.
            expires_at = coalesce(${body.expiresAt ?? null}::date, expires_at),
            verified_by = ${principal.sub},
            verified_at = now(),
            updated_at = now()
        WHERE id = ${documentId}
        RETURNING id, operator_id
      `);

      const document = updated[0];
      if (!document) throw ApiException.notFound('Document');

      await tx.execute(sql`
        INSERT INTO audit_log (actor_id, actor_type, action, entity_type, entity_id, diff)
        VALUES (${principal.sub}, 'ADMIN',
                ${body.decision === 'APPROVE' ? 'DOCUMENT_ACCEPTED' : 'DOCUMENT_REFUSED'},
                'operator_document', ${documentId},
                ${JSON.stringify({ status, reason: body.reason ?? null })}::jsonb)
      `);

      return { documentId, status, operatorId: document.operator_id };
    });
  }
}
