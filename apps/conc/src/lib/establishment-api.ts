import { api } from '@/lib/api';

/**
 * The establishment's own back office (Phase 18): the dashboard, the house
 * selection, and the widget's settings. Distinct from `desk.tsx`, which is the
 * single-purpose terminal a receptionist books from — these three are the
 * screens the establishment's own management reaches occasionally, using the
 * same PIN session.
 */

export interface UpcomingBooking {
  reference: string;
  title: string;
  starts_at: string;
  pax: number;
  hotel_commission_cents: number;
}

export interface EstablishmentDashboard {
  month: string;
  bookings: number;
  cancelled: number;
  grossCents: number;
  commissionCents: number;
  upcoming: UpcomingBooking[];
}

export function fetchDashboard(month: string) {
  return api<EstablishmentDashboard>(
    `/concierge/establishment/dashboard?month=${encodeURIComponent(month)}`,
  );
}

export interface HotelSelectionRow {
  experience_id: string;
  title: string;
  city: string;
  sort_order: number;
  note: string | null;
}

export function fetchSelection() {
  return api<HotelSelectionRow[]>('/concierge/establishment/selection');
}

export function addToSelection(body: { experienceId: string; sortOrder: number; note?: string }) {
  return api<{ selected: true }>('/concierge/establishment/selection', {
    method: 'POST',
    body,
  });
}

export function removeFromSelection(experienceId: string) {
  return api<{ removed: true }>(
    `/concierge/establishment/selection/${encodeURIComponent(experienceId)}`,
    { method: 'DELETE' },
  );
}

/** The public catalogue card, just enough of it to search and pick from. */
export interface CatalogSearchCard {
  slug: string;
  title: string;
  city: string;
}

/**
 * Searches the public catalogue.
 *
 * The card the search returns carries no id — the public catalogue never
 * exposes one — only a slug. Resolving a chosen card to the
 * `experienceId` the selection actually stores is a second call, to the
 * public detail route, which does carry it.
 */
export function searchCatalog(query: string) {
  return api<{ items: CatalogSearchCard[] }>(
    `/catalog/experiences?lang=fr&query=${encodeURIComponent(query)}`,
  );
}

export function resolveExperienceId(slug: string) {
  return api<{ experienceId: string }>(`/catalog/experiences/${encodeURIComponent(slug)}?lang=fr`);
}

export interface WidgetSettings {
  accessSlug: string;
  enabled: boolean;
  origins: string[];
  theme: { primaryColour?: string; logoUrl?: string; locale?: 'fr' | 'en' | 'es' };
}

export function fetchWidgetSettings() {
  return api<WidgetSettings>('/concierge/establishment/widget');
}

export function updateWidgetSettings(body: {
  enabled: boolean;
  origins: string[];
  theme: { primaryColour?: string; logoUrl?: string; locale?: 'fr' | 'en' | 'es' };
}) {
  return api<{ enabled: boolean; origins: string[] }>('/concierge/establishment/widget', {
    method: 'PUT',
    body,
  });
}
