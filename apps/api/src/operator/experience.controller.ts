import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  availabilityRuleSchema,
  experienceDraftRefined,
  experienceUpdateSchema,
  mediaRegistrationSchema,
  pricingRuleSchema,
  singleSlotSchema,
  uuidSchema,
  type AccessTokenClaims,
  type AvailabilityRuleInput,
  type ExperienceDraft,
  type ExperienceUpdate,
  type MediaRegistration,
  type PricingRuleInput,
  type SingleSlotInput,
} from '@aslivo/contracts';
import { ApiException } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AllowPrincipals } from '../auth/decorators/roles.decorator';
import { Principal } from '../auth/decorators/principal.decorator';
import {
  ExperienceService,
  type ExperienceDetail,
  type ExperienceSummary,
} from './experience.service';
import { MediaStorageService } from './media-storage.service';

/** The only thing the upload-target route needs, and the only thing it accepts. */
const mediaStorageRequest = mediaRegistrationSchema.pick({ mimeType: true }).transform((value) => ({
  contentType: value.mimeType,
}));

/**
 * The experience wizard (EF-120 to EF-127).
 *
 * Acceptance criterion 1: an operator publishes their first experience in under
 * ten minutes. Every route below saves one step and returns what is still
 * missing, so nothing is lost when the phone rings and nothing is discovered
 * only at the end.
 *
 * Scoped to the signed-in operator inside every query, never by a check after
 * the fact. An operator must not be able to read, price or publish another's
 * listing by knowing its id — and the only reliable way to guarantee that is
 * for the query never to return it.
 */
@ApiTags('operator')
@ApiBearerAuth()
@AllowPrincipals('OPERATOR')
@Controller('operator/experiences')
export class ExperienceController {
  constructor(
    private readonly experiences: ExperienceService,
    private readonly storage: MediaStorageService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'The operator’s own listings, with what each still needs' })
  async list(@Principal() principal: AccessTokenClaims): Promise<ExperienceSummary[]> {
    return this.experiences.list(principal.sub);
  }

  // Declared ahead of `:id` below — a dynamic segment matches a literal
  // "categories" too, and route order is match order.
  @Get('categories')
  @ApiOperation({ summary: 'The taxonomy the wizard picks a category from' })
  async categories() {
    return this.experiences.categories();
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Creates a draft experience (EF-120)' })
  async create(
    @Principal() principal: AccessTokenClaims,
    @Body(new ZodValidationPipe(experienceDraftRefined)) body: ExperienceDraft,
  ) {
    return this.experiences.create(principal.sub, body);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One listing and its readiness' })
  async detail(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
  ): Promise<ExperienceDetail> {
    return this.experiences.detail(principal.sub, parseId(id));
  }

  @Patch(':id')
  @HttpCode(200)
  @ApiOperation({ summary: 'Saves one step of the wizard' })
  async update(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(experienceUpdateSchema)) body: ExperienceUpdate,
  ) {
    await this.experiences.update(principal.sub, parseId(id), body);
    return this.experiences.detail(principal.sub, parseId(id));
  }

  @Put(':id/pricing')
  @HttpCode(200)
  @ApiOperation({ summary: 'Adds a pricing rule (EF-124)' })
  async pricing(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(pricingRuleSchema)) body: PricingRuleInput,
  ) {
    return this.experiences.setPricing(principal.sub, parseId(id), body);
  }

  /**
   * A one-time upload target for a photograph.
   *
   * The file goes straight from the operator's browser to object storage and
   * never through the API. Proxying it would put a fifteen-megabyte body on the
   * request path that has to answer inside ENF-04's budget, and would make the
   * API's memory scale with how many operators upload at once.
   */
  @Put(':id/pricing/:ruleId')
  async replacePricing(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Param('ruleId') ruleId: string,
    @Body(new ZodValidationPipe(pricingRuleSchema)) body: PricingRuleInput,
  ) {
    return this.experiences.setPricing(principal.sub, parseId(id), body, parseId(ruleId));
  }

  @Delete(':id/pricing/:ruleId')
  async removePricing(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Param('ruleId') ruleId: string,
  ) {
    await this.experiences.removePricing(principal.sub, parseId(id), parseId(ruleId));
    return { removed: true };
  }

  @Post(':id/media/upload-url')
  @HttpCode(200)
  @ApiOperation({ summary: 'A short-lived direct upload target for one photo' })
  async uploadUrl(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(mediaStorageRequest)) body: { contentType: string },
  ) {
    // Ownership first: an upload target for somebody else's listing is a way to
    // put a file under their name.
    await this.experiences.detail(principal.sub, parseId(id));

    return this.storage.presignExperienceMedia(parseId(id), body.contentType);
  }

  @Post(':id/media')
  @HttpCode(201)
  @ApiOperation({ summary: 'Registers an uploaded photo, judged by the charter (RG-103)' })
  async addMedia(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(mediaRegistrationSchema)) body: MediaRegistration,
  ) {
    const experienceId = parseId(id);

    // The stored object is measured server-side before the charter judges it.
    //
    // The dimensions in the request are a claim by the uploader, and a charter
    // that trusts them enforces nothing — a client sending 4000×3000 for a
    // thumbnail would pass every rule. What the API checks is what is actually
    // in the bucket.
    const actual = await this.storage.inspect(body.storageKey, experienceId);

    return this.experiences.addMedia(
      principal.sub,
      experienceId,
      { ...body, ...actual },
      this.storage.publicUrl(body.storageKey),
    );
  }

  @Delete(':id/media/:mediaId')
  @HttpCode(200)
  @ApiOperation({ summary: 'Removes a photo from a listing' })
  async removeMedia(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Param('mediaId') mediaId: string,
  ) {
    await this.experiences.removeMedia(principal.sub, parseId(id), parseId(mediaId));
    return { removed: true };
  }

  @Post(':id/availability')
  @HttpCode(201)
  @ApiOperation({ summary: 'Generates departures from a weekly pattern (EF-126)' })
  async availability(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(availabilityRuleSchema)) body: AvailabilityRuleInput,
  ) {
    return this.experiences.generateSlots(principal.sub, parseId(id), body);
  }

  @Get(':id/slots')
  @ApiOperation({ summary: 'Upcoming departures and what is committed on each' })
  async slots(@Principal() principal: AccessTokenClaims, @Param('id') id: string) {
    return this.experiences.slots(principal.sub, parseId(id));
  }

  @Post(':id/slots')
  @HttpCode(201)
  @ApiOperation({ summary: 'Adds a single departure outside the pattern' })
  async slot(
    @Principal() principal: AccessTokenClaims,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(singleSlotSchema)) body: SingleSlotInput,
  ) {
    return this.experiences.addSlot(principal.sub, parseId(id), body);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @ApiOperation({ summary: 'Submits for review — never publishes (RG-104)' })
  async submit(@Principal() principal: AccessTokenClaims, @Param('id') id: string) {
    return this.experiences.submit(principal.sub, parseId(id));
  }

  @Post(':id/pause')
  @HttpCode(200)
  @ApiOperation({ summary: 'Withdraws a live listing from sale' })
  async pause(@Principal() principal: AccessTokenClaims, @Param('id') id: string) {
    return this.experiences.setPaused(principal.sub, parseId(id), true);
  }

  @Post(':id/resume')
  @HttpCode(200)
  @ApiOperation({ summary: 'Puts a paused listing back on sale' })
  async resume(@Principal() principal: AccessTokenClaims, @Param('id') id: string) {
    return this.experiences.setPaused(principal.sub, parseId(id), false);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Returns a paused listing to draft — it must be reviewed again (RG-104)',
  })
  async reopen(@Principal() principal: AccessTokenClaims, @Param('id') id: string) {
    return this.experiences.reopen(principal.sub, parseId(id));
  }
}

function parseId(raw: string): string {
  const parsed = uuidSchema.safeParse(raw);
  if (!parsed.success) throw ApiException.notFound('Experience');
  return parsed.data;
}
