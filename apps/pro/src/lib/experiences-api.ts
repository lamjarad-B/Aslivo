import { api } from '@/lib/api';

/**
 * Types and calls for the experience wizard (EF-120 to EF-127).
 *
 * Mirrors the API's response shapes rather than importing them: the API is a
 * separate deployable, and importing its types here would tie this bundle's
 * build to a workspace package that carries NestJS with it. `@aslivo/contracts`
 * already covers what the API validates on the way in; what it returns is
 * typed locally, the same way `roadsheet.tsx` types its own responses.
 */

export type ExperienceStatus = 'DRAFT' | 'IN_REVIEW' | 'ACTIVE' | 'PAUSED' | 'DELISTED';

export type ReadinessShortfall =
  | 'NO_CONTENT'
  | 'NO_PRICING'
  | 'NO_DEPARTURE'
  | 'NO_GUIDE_LICENCE'
  | 'NOT_ENOUGH_PHOTOS'
  | 'NO_PORTRAIT_PHOTO'
  | 'NOT_ENOUGH_LANDSCAPE_PHOTOS';

export type Readiness = { ready: true } | { ready: false; missing: ReadinessShortfall[] };

export interface ExperienceSummary {
  id: string;
  slug: string;
  status: ExperienceStatus;
  title: string | null;
  city: string;
  reviewNote: string | null;
  approvedPhotos: number;
  pendingPhotos: number;
  hasPricing: boolean;
  upcomingDepartures: number;
  readiness: Readiness;
}

export interface ExperienceContent {
  lang: string;
  title: string;
  summary: string;
  description: string;
  highlights: string[];
  included: string[];
  notIncluded: string[];
  toBring: string[];
  meetingInstructions: string | null;
}

export interface PricingRule {
  id: string;
  pricingMode: 'PER_PERSON' | 'PER_GROUP' | 'TIERED';
  audience: 'STANDARD' | 'RESIDENT_MA' | 'PRIVATE';
  priority: number;
  priceAdultCents: number;
  priceChildCents: number | null;
  priceInfantCents: number | null;
  priceGroupCents: number | null;
  validFrom: string | null;
  validTo: string | null;
  tiers: { id: string; minPax: number; maxPax: number; priceCents: number }[];
}

export interface MediaItem {
  id: string;
  url: string;
  altFr: string | null;
  altEn: string | null;
  altEs: string | null;
  credit: string | null;
  position: number;
  reviewStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  rejectionReason: string | null;
  isPortrait: boolean | null;
}

export interface ExperienceDetail extends ExperienceSummary {
  categoryId: string | null;
  durationMinutes: number;
  minPax: number;
  maxPax: number;
  requiresGuideLicense: boolean;
  /** Sold privately, one party taking the whole departure (EF-110). */
  privatisable: boolean;
  languages: string[];
  content: ExperienceContent[];
  pricingRules: PricingRule[];
  media: MediaItem[];
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  level: number;
  parentId: string | null;
}

export function listCategories() {
  return api<Category[]>('/operator/experiences/categories');
}

export function listExperiences() {
  return api<ExperienceSummary[]>('/operator/experiences');
}

export function getExperience(id: string) {
  return api<ExperienceDetail>(`/operator/experiences/${id}`);
}

export interface ExperienceDraftInput {
  categoryId: string;
  city: string;
  durationMinutes: number;
  minPax: number;
  maxPax: number;
  requiresGuideLicense: boolean;
  /**
   * Sold privately, one party taking the whole departure (EF-110).
   *
   * Optional on a draft: the wizard's first step is about what the experience
   * is, while privatisation is a commercial decision taken beside its price.
   * Defaults to off server-side.
   */
  privatisable?: boolean;
  languages: string[];
  content: {
    lang: string;
    title: string;
    summary: string;
    description: string;
  };
}

export function createExperience(body: ExperienceDraftInput) {
  return api<{ id: string; slug: string }>('/operator/experiences', { method: 'POST', body });
}

export interface ExperienceUpdateInput {
  categoryId?: string;
  city?: string;
  durationMinutes?: number;
  minPax?: number;
  maxPax?: number;
  requiresGuideLicense?: boolean;
  privatisable?: boolean;
  languages?: string[];
  content?: {
    lang: string;
    title?: string;
    summary?: string;
    description?: string;
    highlights?: string[];
    included?: string[];
    notIncluded?: string[];
    toBring?: string[];
    meetingInstructions?: string;
  };
}

export function updateExperience(id: string, body: ExperienceUpdateInput) {
  return api<ExperienceDetail>(`/operator/experiences/${id}`, { method: 'PATCH', body });
}

export interface PricingRuleInput {
  pricingMode: 'PER_PERSON' | 'PER_GROUP' | 'TIERED';
  audience: 'STANDARD' | 'RESIDENT_MA' | 'PRIVATE';
  priority: number;
  priceAdultCents: number;
  priceChildCents?: number | null;
  priceInfantCents?: number | null;
  priceGroupCents?: number | null;
  validFrom?: string | null;
  validTo?: string | null;
  tiers: { minPax: number; maxPax: number; priceCents: number }[];
}

export function addPricingRule(id: string, body: PricingRuleInput, replaces?: string) {
  return api<{ id: string }>(
    `/operator/experiences/${id}/pricing${replaces ? '/' + replaces : ''}`,
    { method: 'PUT', body },
  );
}

export function removePricingRule(id: string, ruleId: string) {
  return api(`/operator/experiences/${id}/pricing/${ruleId}`, { method: 'DELETE' });
}

export function requestMediaUploadUrl(id: string, mimeType: string) {
  return api<{ url: string; key: string; expiresIn: number }>(
    `/operator/experiences/${id}/media/upload-url`,
    { method: 'POST', body: { mimeType } },
  );
}

export interface MediaRegistrationInput {
  storageKey: string;
  width: number;
  height: number;
  fileSize: number;
  mimeType: string;
  altFr: string;
  altEn?: string;
  altEs?: string;
  position: number;
  credit?: string;
}

export function registerMedia(id: string, body: MediaRegistrationInput) {
  return api<{ id: string; accepted: boolean; violations: string[] }>(
    `/operator/experiences/${id}/media`,
    { method: 'POST', body },
  );
}

export function removeMedia(id: string, mediaId: string) {
  return api<{ removed: true }>(`/operator/experiences/${id}/media/${mediaId}`, {
    method: 'DELETE',
  });
}

export interface AvailabilityRuleInput {
  daysOfWeek: number[];
  startTime: string;
  capacity: number;
  validFrom: string;
  validTo: string;
  cutoffMinutes: number;
}

export function generateAvailability(id: string, body: AvailabilityRuleInput) {
  return api<{ created: number }>(`/operator/experiences/${id}/availability`, {
    method: 'POST',
    body,
  });
}

export function addSlot(
  id: string,
  body: { startsAt: string; capacity: number; cutoffMinutes: number },
) {
  return api(`/operator/experiences/${id}/slots`, { method: 'POST', body });
}

export interface Slot {
  id: string;
  startsAt: string;
  status: string;
  capacityTotal: number;
  capacityBooked: number;
  capacityHeld: number;
  capacityExternal: number;
}

export function listSlots(id: string) {
  return api<Slot[]>(`/operator/experiences/${id}/slots`);
}

/** EF-209: seats the operator sold outside the platform, on one departure. */
export function declareExternalBlock(body: { slotId: string; seats: number; note?: string }) {
  return api<{ capacityExternal: number; seatsRemaining: number }>(
    '/operator/roadsheet/external-block',
    { method: 'POST', body },
  );
}

export function submitExperience(id: string) {
  return api<{ status: ExperienceStatus }>(`/operator/experiences/${id}/submit`, {
    method: 'POST',
  });
}

export function pauseExperience(id: string) {
  return api<{ status: ExperienceStatus }>(`/operator/experiences/${id}/pause`, {
    method: 'POST',
  });
}

export function resumeExperience(id: string) {
  return api<{ status: ExperienceStatus }>(`/operator/experiences/${id}/resume`, {
    method: 'POST',
  });
}

export function reopenExperience(id: string) {
  return api<{ status: ExperienceStatus }>(`/operator/experiences/${id}/reopen`, {
    method: 'POST',
  });
}

/**
 * Uploads a photograph and registers it, in the three steps the API's
 * direct-to-storage design requires: a short-lived signed target, the PUT
 * itself, then registration against the listing.
 *
 * Dimensions are read from the file client-side to satisfy the registration
 * schema — the API re-measures the stored object before the charter judges it,
 * so what is sent here is only ever a claim, never trusted.
 */
export async function uploadMedia(
  experienceId: string,
  file: File,
  details: { altFr: string; altEn?: string; altEs?: string; credit?: string; position: number },
): Promise<{ id: string; accepted: boolean; violations: string[] }> {
  const { width, height } = await readImageDimensions(file);

  const target = await requestMediaUploadUrl(experienceId, file.type);

  const upload = await fetch(target.url, {
    method: 'PUT',
    headers: { 'content-type': file.type },
    body: file,
  });

  if (!upload.ok) {
    throw new Error('L’envoi de la photo a échoué. Vérifiez la connexion et réessayez.');
  }

  return registerMedia(experienceId, {
    storageKey: target.key,
    width,
    height,
    fileSize: file.size,
    mimeType: file.type,
    altFr: details.altFr,
    altEn: details.altEn,
    altEs: details.altEs,
    credit: details.credit,
    position: details.position,
  });
}

function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    };

    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Fichier image illisible.'));
    };

    image.src = url;
  });
}
