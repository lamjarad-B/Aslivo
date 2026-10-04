import { Module, forwardRef } from '@nestjs/common';
import { VoucherPdfService } from './voucher-pdf.service';
import { VoucherService } from './voucher.service';
import { VoucherDeliveryJob } from './voucher-delivery.job';
import { VoucherController } from './voucher.controller';
import { VoucherResendController } from './voucher-resend.controller';
import { AuthModule } from '../auth/auth.module';
import { NotificationsModule } from '../notifications/notifications.module';

/**
 * Vouchers.
 *
 * Issuing and scanning live together because they are two halves of one
 * guarantee: the code that goes out must be the code that comes back, and both
 * sides read the same signing secret.
 *
 * The PDF service sits here too but is only ever invoked from the worker —
 * rendering takes hundreds of milliseconds and has no business in a request
 * that must answer inside ENF-04's budget.
 */
@Module({
  // forwardRef: notifications needs the PDF service to attach a voucher, and
  // voucher delivery needs the notification service to send it. The cycle is
  // real rather than accidental — the two halves of one delivery.
  imports: [forwardRef(() => NotificationsModule), AuthModule],
  controllers: [VoucherController, VoucherResendController],
  providers: [VoucherService, VoucherPdfService, VoucherDeliveryJob],
  exports: [VoucherService, VoucherPdfService, VoucherDeliveryJob],
})
export class VoucherModule {}
