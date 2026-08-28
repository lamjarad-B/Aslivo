import { Injectable, Logger } from '@nestjs/common';
import { renderToBuffer } from '@react-pdf/renderer';
import { toDataURL } from 'qrcode';
import { VoucherDocument, type VoucherDocumentData } from './voucher-document';

/**
 * Renders the voucher PDF.
 *
 * Runs on the worker, never in the request path: rendering takes hundreds of
 * milliseconds and would put ENF-04 (p95 under 350 ms) at the mercy of a
 * layout engine. Confirmation returns immediately; the PDF follows.
 *
 * The QR is rendered locally rather than fetched from an image service. A
 * voucher that depends on a third party at render time is a voucher that
 * cannot be produced when that third party is down — and it would leak a
 * booking reference to whoever runs it.
 */
@Injectable()
export class VoucherPdfService {
  private readonly logger = new Logger(VoucherPdfService.name);

  async render(data: Omit<VoucherDocumentData, 'qrDataUri'>, qrPayload: string): Promise<Buffer> {
    const qrDataUri = await toDataURL(qrPayload, {
      // Level M tolerates roughly 15% damage — enough for a voucher that has
      // been folded in a pocket or printed on a tired hotel printer.
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 320,
      color: { dark: '#000000', light: '#ffffff' },
    });

    const started = Date.now();
    const buffer = await renderToBuffer(VoucherDocument({ ...data, qrDataUri }));

    this.logger.log(
      { reference: data.bookingReference, bytes: buffer.length, ms: Date.now() - started },
      'Voucher PDF rendered',
    );

    return buffer;
  }
}
