import { Body, Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { desc, eq } from 'drizzle-orm';
import {
  operatorRegistrationSchema,
  type AccessTokenClaims,
  type OperatorRegistration,
} from '@aslivo/contracts';
import { operatorDocuments, operators } from '@aslivo/database';
import { ApiException, ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AllowPrincipals } from '../auth/decorators/roles.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Operator onboarding and profile.
 *
 * Registration is open: an operator signs up, then uploads documents, then a
 * human verifies them. Gating signup behind verification would mean the first
 * thing a prospective operator meets is a wait, and the acquisition cost of
 * getting them there is already spent.
 */
@ApiTags('operator')
@Controller('operator')
export class OperatorController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Post('registration')
  @HttpCode(201)
  @ApiOperation({ summary: 'Registers an operator, pending document verification' })
  async register(
    @Body(new ZodValidationPipe(operatorRegistrationSchema)) body: OperatorRegistration,
    @ClientIp() clientIp: string,
  ): Promise<{ operatorId: string; status: string }> {
    // Open registration, writing a row, telling the caller whether a number is
    // already known. Each of those is right on its own; together and
    // unbudgeted they are a way to fill the operators table and to test a list
    // of numbers against it. Five a day from one address is far above what a
    // person registering their own business needs.
    await this.rateLimit.consume(
      'operator-registration',
      clientIp,
      RATE_LIMITS.operatorRegistration,
    );

    const existing = await this.db
      .select({ id: operators.id })
      .from(operators)
      .where(eq(operators.phone, body.phone))
      .limit(1);

    // The phone is the sign-in identity, so it has to be unique. Saying so
    // plainly is right here: the person is registering their own business and
    // needs to know the number is already taken, not be left guessing.
    if (existing[0]) {
      throw ApiException.conflict('Ce numéro est déjà associé à un compte opérateur.');
    }

    const [created] = await this.db
      .insert(operators)
      .values({
        legalName: body.legalName,
        legalForm: body.legalForm,
        contactName: body.contactName,
        phone: body.phone,
        email: body.email,
        city: body.city,
        // Captured now or never: once an operator is selling through the
        // platform there is no way to recover what their occupancy was before,
        // and the "+25% fill rate" indicator has nothing to measure against.
        baselineFillRatePct:
          body.baselineFillRatePct === undefined ? null : body.baselineFillRatePct.toFixed(2),
        status: 'PENDING',
      })
      .returning({ id: operators.id, status: operators.status });

    if (!created) throw new Error('Operator insert returned no row');

    return { operatorId: created.id, status: created.status };
  }

  @ApiBearerAuth()
  @AllowPrincipals('OPERATOR')
  @Get('me')
  @ApiOperation({ summary: 'Returns the signed-in operator and their onboarding state' })
  async profile(@Principal() principal: AccessTokenClaims) {
    const [operator] = await this.db
      .select({
        id: operators.id,
        legalName: operators.legalName,
        contactName: operators.contactName,
        phone: operators.phone,
        email: operators.email,
        city: operators.city,
        status: operators.status,
        baselineFillRatePct: operators.baselineFillRatePct,
      })
      .from(operators)
      .where(eq(operators.id, principal.sub))
      .limit(1);

    if (!operator) throw ApiException.notFound('Operator');

    const documents = await this.db
      .select({
        id: operatorDocuments.id,
        docType: operatorDocuments.docType,
        status: operatorDocuments.status,
        expiresAt: operatorDocuments.expiresAt,
      })
      .from(operatorDocuments)
      .where(eq(operatorDocuments.operatorId, principal.sub))
      .orderBy(desc(operatorDocuments.createdAt));

    return {
      ...operator,
      documents,
      // Tells the client exactly what is still missing, so the interface can
      // name the next step instead of showing a generic "pending" badge that
      // gives an operator nothing to act on.
      missingDocuments: missingFor(documents.map((d) => d.docType)),
    };
  }
}

/**
 * Documents every operator must hold before publishing.
 *
 * `GUIDE_LICENSE` is deliberately absent: it is required per experience, not
 * per operator, and only when the experience is guided (RG-101). Demanding it
 * of an operator who runs unguided rentals would block them for no reason.
 */
const ALWAYS_REQUIRED = ['RC', 'RCP_INSURANCE', 'RIB'] as const;

function missingFor(held: string[]): string[] {
  const seen = new Set(held);
  return ALWAYS_REQUIRED.filter((docType) => !seen.has(docType));
}
