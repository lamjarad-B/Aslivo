import { DocumentStorageService } from '../operator/document-storage.service';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PaymentsModule } from '../payments/payments.module';
import { DisputeController, IncidentController } from './dispute.controller';
import { DisputeService } from './dispute.service';

/**
 * Disputes and incidents.
 *
 * The service is exported because the back-office resolves through it: a
 * resolution moves money and must go through the one path that writes the
 * ledger entries in the same transaction as the status change.
 */
@Module({
  imports: [AuthModule, PaymentsModule],
  controllers: [DisputeController, IncidentController],
  providers: [DisputeService, DocumentStorageService],
  exports: [DisputeService],
})
export class DisputesModule {}
