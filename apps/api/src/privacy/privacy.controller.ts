import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { PrivacyService, type SubjectExport } from './privacy.service';

/**
 * A traveller's own data (ENF-09).
 *
 * Public, and authorised by the pair the traveller actually holds — the booking
 * reference and its six-digit code — exactly as the voucher is. There is no
 * account to sign into, so anything else would either invent one or key the
 * request on an email address, which would make this an endpoint that hands
 * somebody's travel history to anyone who knows where they receive mail.
 *
 * Both are POSTs. A GET returning a person's whole file would sit in browser
 * history, in a proxy log and in a referrer header, and an erasure that a
 * crawler or a link preview could trigger by fetching a URL is not a thing that
 * should be able to exist.
 */

const subjectRequestSchema = z.object({
  bookingReference: z
    .string()
    .trim()
    .min(8)
    .max(64)
    .regex(/^[A-Z0-9-]+$/i, 'Référence de bon attendue'),
  shortCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Code à six chiffres attendu'),
});

const verifiedSchema = subjectRequestSchema.extend({ emailCode: z.string().regex(/^\d{6}$/) });
const erasureSchema = verifiedSchema.extend({
  /**
   * Typed out, because this cannot be undone.
   *
   * The pair proves the caller holds the booking; it does not prove they meant
   * to erase it. An accidental call from a client retrying a request would
   * otherwise empty somebody's file for good.
   */
  confirm: z.literal('EFFACER'),
});

@ApiTags('privacy')
@Controller('privacy')
export class PrivacyController {
  constructor(
    private readonly privacy: PrivacyService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Public()
  @Post('challenge')
  @HttpCode(200)
  async challenge(
    @Body(
      new ZodValidationPipe(subjectRequestSchema.extend({ action: z.enum(['erase', 'export']) })),
    )
    body: z.infer<typeof subjectRequestSchema> & { action: 'erase' | 'export' },
    @ClientIp() ip: string,
  ) {
    await this.rateLimit.consume('privacy-challenge', ip, RATE_LIMITS.otpPerIp);
    await this.rateLimit.consume(
      'privacy-mail',
      body.bookingReference.toUpperCase(),
      RATE_LIMITS.otpPerEmail,
    );
    return this.rateLimit.voucher(body.bookingReference, () =>
      this.privacy.challenge(body.bookingReference, body.shortCode, body.action),
    );
  }

  @Public()
  @Post('export')
  @HttpCode(200)
  @ApiOperation({ summary: 'Everything held about one traveller (ENF-09)' })
  async exportSubject(
    @Body(new ZodValidationPipe(verifiedSchema)) body: z.infer<typeof verifiedSchema>,
    @ClientIp() clientIp: string,
  ): Promise<SubjectExport> {
    // The same budget the voucher read uses: a reference comes from a sequence,
    // and unbudgeted this would be a way to walk it looking for valid pairs.
    await this.rateLimit.consume('privacy-export', clientIp, RATE_LIMITS.voucherRead);

    return this.rateLimit.voucher(body.bookingReference, () =>
      this.privacy.exportSubject(body.bookingReference, body.shortCode, body.emailCode),
    );
  }

  @Public()
  @Post('erase')
  @HttpCode(200)
  @ApiOperation({ summary: 'Erases a traveller’s identifying data (ENF-09)' })
  async eraseSubject(
    @Body(new ZodValidationPipe(erasureSchema)) body: z.infer<typeof erasureSchema>,
    @ClientIp() clientIp: string,
  ) {
    await this.rateLimit.consume('privacy-erase', clientIp, RATE_LIMITS.voucherRead);

    return this.rateLimit.voucher(body.bookingReference, () =>
      this.privacy.eraseSubject(body.bookingReference, body.shortCode, body.emailCode),
    );
  }
}
