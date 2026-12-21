import { api } from '@/lib/api';

/**
 * The operator's own account: their figures, their compliance file, their
 * money (EF-201, EF-203, EF-207, EF-208).
 *
 * Typed locally rather than imported from the API, for the same reason
 * `experiences-api.ts` is: the API is a separate deployable, and importing its
 * response types here would tie this bundle's build to a package that carries
 * NestJS with it.
 */

export type DocumentType =
  'RC' | 'CIN' | 'GUIDE_LICENSE' | 'RCP_INSURANCE' | 'AUTO_ENTREPRENEUR' | 'VEHICLE_PERMIT' | 'RIB';

export type DocumentStatus = 'PENDING' | 'VALID' | 'REJECTED' | 'EXPIRED';

export interface OperatorProfile {
  id: string;
  legalName: string;
  contactName: string;
  phone: string;
  email: string;
  city: string;
  status: string;
  baselineFillRatePct: string | null;
  /** The token in this operator's own zero-commission share link (EF-206). */
  shareToken: string;
  documents: {
    id: string;
    docType: DocumentType;
    status: DocumentStatus;
    rejectionReason: string | null;
    expiresAt: string | null;
  }[];
  missingDocuments: DocumentType[];
}

export interface OperatorDashboard {
  month: string;
  bookings: number;
  cancelled: number;
  revenueCents: number;
  travellers: number;
  fillRatePct: number | null;
  baselineFillRatePct: number | null;
  ratingAverage: number | null;
}

export interface Payout {
  id: string;
  periodStart: string;
  periodEnd: string;
  grossCents: number;
  commissionCents: number;
  netCents: number;
  status: 'PENDING' | 'EXECUTED' | 'FAILED';
  executedAt: string | null;
}

export interface Invoice {
  id: string;
  number: string;
  issuerType: string;
  amountCents: number;
  vatCents: number | null;
  issuedAt: string;
  bookingReference: string;
}

export function fetchProfile(): Promise<OperatorProfile> {
  return api<OperatorProfile>('/operator/me');
}

export function fetchDashboard(month: string): Promise<OperatorDashboard> {
  return api<OperatorDashboard>(`/operator/dashboard?month=${encodeURIComponent(month)}`);
}

/**
 * Issues a new share link and retires the old one (EF-206).
 *
 * Everything already shared under the previous token stops working the instant
 * this returns, which is the point: a link that reached somewhere it should not
 * have is withdrawn by replacing it, not by asking anybody to take it down.
 */
export function rotateShareLink(): Promise<{ shareToken: string }> {
  return api<{ shareToken: string }>('/operator/share-link/rotate', { method: 'POST' });
}

export function fetchPayouts(): Promise<Payout[]> {
  return api<Payout[]>('/operator/payouts');
}

export function fetchInvoices(): Promise<Invoice[]> {
  return api<Invoice[]>('/operator/invoices');
}

export function fetchDocumentLink(id: string): Promise<{ url: string }> {
  return api<{ url: string }>(`/operator/documents/${id}/link`);
}

/**
 * Uploads a compliance document, in the three steps the photograph path also
 * uses: ask for a target, PUT the file straight to storage, then register the
 * key. The file never passes through the API — which is what keeps a
 * ten-megabyte scan off the request path that has a latency budget.
 */
export async function uploadDocument(input: {
  docType: DocumentType;
  file: File;
  issuedAt?: string;
  expiresAt?: string;
}): Promise<{ id: string; status: DocumentStatus }> {
  const target = await api<{ url: string; key: string }>('/operator/documents/upload-url', {
    method: 'POST',
    body: { docType: input.docType, contentType: input.file.type },
  });

  const upload = await fetch(target.url, {
    method: 'PUT',
    headers: { 'content-type': input.file.type },
    body: input.file,
  });

  if (!upload.ok) {
    throw new Error('L’envoi du document a échoué. Vérifiez la connexion et réessayez.');
  }

  return api<{ id: string; status: DocumentStatus }>('/operator/documents', {
    method: 'POST',
    body: {
      docType: input.docType,
      storageKey: target.key,
      ...(input.issuedAt ? { issuedAt: input.issuedAt } : {}),
      ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
    },
  });
}
