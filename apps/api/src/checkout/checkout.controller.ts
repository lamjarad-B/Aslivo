import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  cancelBookingSchema,
  checkoutQuoteSchema,
  createOrderSchema,
  startPaymentSchema,
  uuidSchema,
  type CheckoutQuote,
  type CreateOrder,
  type StartPayment,
} from '@aslivo/contracts';
import { ApiException, ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import { PaymentService, type PaymentStart } from '../payments/payment.service';
import { CheckoutPricingService } from './pricing.service';
import { CheckoutService, type OrderView } from './checkout.service';
import { CancellationService } from './cancellation.service';

/**
 * The traveller funnel (EF-160 to EF-169).
 *
 * Entirely unauthenticated: acceptance criterion 2 allows ninety seconds from
 * an experience page to a paid booking, and nobody creates an account inside
 * that. The order id is the credential — a random uuid handed to the traveller
 * once, which makes their confirmation URL a capability rather than a guess.
 *
 * The customer-facing reference is deliberately **not** accepted anywhere here.
 * `ASL-2026-0001235` is sequential because a support agent has to be able to
 * take it over the phone, and anything sequential can be counted through.
 */
@ApiTags('checkout')
@Public()
@Controller('checkout')
export class CheckoutController {
  constructor(
    private readonly pricing: CheckoutPricingService,
    private readonly checkout: CheckoutService,
    private readonly payments: PaymentService,
    private readonly cancellation: CancellationService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Post('quote')
  @HttpCode(200)
  @ApiOperation({ summary: 'Prices a basket without reserving anything (EF-168)' })
  @Header('Cache-Control', 'no-store')
  async quote(
    @Body(new ZodValidationPipe(checkoutQuoteSchema)) body: CheckoutQuote,
    @ClientIp() clientIp: string,
  ) {
    await this.rateLimit.consume('checkout-quote', clientIp, RATE_LIMITS.checkoutQuote);

    const basket = await this.pricing.price({
      lines: body.lines,
      isResident: body.isResident,
      language: body.language,
      ...(body.promoCode ? { promoCode: body.promoCode } : {}),
    });

    return {
      lines: basket.lines.map((line) => {
        const priced = basket.cart.lines.find((entry) => entry.ref === line.ref)!;

        return {
          slotId: line.slotId,
          experienceSlug: line.experienceSlug,
          title: line.title,
          startsAt: line.startsAt,
          pax: line.pax,
          breakdown: line.breakdown,
          surcharge: line.surcharge,
          grossAmountCents: line.grossAmountCents,
          discountCents: priced.discountCents,
        };
      }),
      grossCents: basket.cart.grossCents,
      discountCents: basket.cart.discountCents,
      // The displayed price is the final price: no fee is ever added at the end
      // of the funnel (RG-160).
      totalCents: basket.cart.totalCents,
      currency: 'MAD',
      // A refused code is reported with its reason rather than silently
      // dropped. "Invalid code" leaves a traveller guessing when the actual
      // answer — it starts tomorrow, the basket is below the floor — is
      // something they can act on.
      promotion: basket.promotion,
    };
  }

  @Post('orders')
  @HttpCode(201)
  @ApiOperation({ summary: 'Creates an order and holds its seats (EF-165, EF-169)' })
  @Header('Cache-Control', 'no-store')
  async create(
    @Body(new ZodValidationPipe(createOrderSchema)) body: CreateOrder,
    @ClientIp() clientIp: string,
  ): Promise<OrderView> {
    // The tightest public budget in the API, because this is the one anonymous
    // call that takes seats out of inventory.
    await this.rateLimit.consume('checkout-order', clientIp, RATE_LIMITS.checkoutOrder);

    return this.checkout.create(body);
  }

  @Get('orders/:orderId')
  @ApiOperation({ summary: 'An order and its lines, by capability URL' })
  @Header('Cache-Control', 'no-store')
  async view(@Param('orderId') orderId: string, @ClientIp() clientIp: string): Promise<OrderView> {
    await this.rateLimit.consume('order-lookup', clientIp, RATE_LIMITS.orderLookup);

    return this.checkout.view(parseId(orderId));
  }

  @Post('orders/:orderId/payment')
  @HttpCode(200)
  @ApiOperation({ summary: 'Starts payment for an order (EF-166)' })
  @Header('Cache-Control', 'no-store')
  async pay(
    @Param('orderId') orderId: string,
    @Body(new ZodValidationPipe(startPaymentSchema)) body: StartPayment,
    @ClientIp() clientIp: string,
  ): Promise<PaymentStart> {
    await this.rateLimit.consume('order-lookup', clientIp, RATE_LIMITS.orderLookup);

    return this.payments.start(parseId(orderId), body);
  }

  @Post('orders/:orderId/abandon')
  @HttpCode(200)
  @ApiOperation({ summary: 'Returns the held seats when a traveller leaves' })
  @Header('Cache-Control', 'no-store')
  async abandon(@Param('orderId') orderId: string, @ClientIp() clientIp: string) {
    await this.rateLimit.consume('order-lookup', clientIp, RATE_LIMITS.orderLookup);

    return this.checkout.abandon(parseId(orderId));
  }

  @Post('orders/:orderId/bookings/:bookingId/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancels one line of an order (EF-167, RG-161)' })
  @Header('Cache-Control', 'no-store')
  async cancel(
    @Param('orderId') orderId: string,
    @Param('bookingId') bookingId: string,
    @Body(new ZodValidationPipe(cancelBookingSchema)) body: { reason?: string },
    @ClientIp() clientIp: string,
  ) {
    await this.rateLimit.consume('order-lookup', clientIp, RATE_LIMITS.orderLookup);

    return this.cancellation.cancelLine({
      orderId: parseId(orderId),
      bookingId: parseId(bookingId),
      ...(body.reason ? { reason: body.reason } : {}),
    });
  }
}

/**
 * A uuid, or a 404.
 *
 * The path parameter binds as a value, so this is not about injection — it is
 * about answering an unparseable id without a database round trip, on routes
 * anybody can call.
 */
function parseId(raw: string): string {
  const parsed = uuidSchema.safeParse(raw);
  if (!parsed.success) throw ApiException.notFound('Order');
  return parsed.data;
}
