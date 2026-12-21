import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { useTranslate } from '@/lib/i18n';
import { listExperiences } from '@/lib/experiences-api';

/**
 * Vehicles, guides and venues (EF-127, EF-128, EF-212).
 *
 * The shared-gauge machinery has been in the database since phase 17 — the
 * sorted advisory locks, the cross-experience capacity, the conflict query —
 * and no operator could reach any of it. A minibus that serves three
 * excursions was expressible only by hand in SQL.
 *
 * Three things on one screen, because they are one question asked three ways.
 *
 * **What do I have.** A resource is a *count of interchangeable things*, not a
 * named one: three guides who can each run the tour are one resource of
 * capacity three. Naming them individually means the operator re-plans their
 * whole month the first time one is ill.
 *
 * **Where is it committed.** The calendar shows what each resource is on the
 * hook for, over a window. It is the answer to "can I add a departure on
 * Thursday", which is otherwise a question an operator answers from memory.
 *
 * **Where have I over-committed.** Conflicts are *reported, not prevented*.
 * The seat lock stops two bookings taking the same capacity; nothing stops an
 * operator attaching the same vehicle to two departures that overlap, because
 * that assignment passes through no booking at all. Refusing it at the point of
 * assignment would be refusing a plan they may be about to fix; discovering it
 * at the meeting point is the outcome this screen exists to prevent.
 */

type ResourceKind = 'GUIDE' | 'VEHICLE' | 'VENUE' | 'EQUIPMENT';

interface Resource {
  id: string;
  kind: ResourceKind;
  name: string;
  capacity: number;
  seats: number | null;
  active: boolean;
}

interface CalendarRow {
  resource_id: string;
  resource_name: string;
  kind: string;
  capacity: number;
  slot_id: string;
  experience_id: string;
  starts_at: string;
  ends_at: string;
  units: number;
  seats_booked: number;
}

interface Conflict {
  resource_id: string;
  resource_name: string;
  capacity: number;
  committed: string;
  starts_at: string;
  ends_at: string;
  slot_ids: string[];
}

const KIND_LABEL: Record<ResourceKind, string> = {
  GUIDE: 'Guide',
  VEHICLE: 'Véhicule',
  VENUE: 'Lieu',
  EQUIPMENT: 'Matériel',
};

/** A fortnight: long enough to plan, short enough to read. */
function defaultWindow(): { from: string; to: string } {
  const today = new Date();
  const later = new Date(today.getTime() + 14 * 86_400_000);

  return {
    from: today.toISOString().slice(0, 10),
    to: later.toISOString().slice(0, 10),
  };
}

export function ResourcesPage() {
  const t = useTranslate();
  const queryClient = useQueryClient();
  const [window_, setWindow] = useState(defaultWindow);
  const [assigning, setAssigning] = useState<string | null>(null);

  const resources = useQuery({
    queryKey: ['resources'],
    queryFn: () => api<Resource[]>('/operator/resources'),
  });

  const calendar = useQuery({
    queryKey: ['resources', 'calendar', window_.from, window_.to],
    queryFn: () =>
      api<CalendarRow[]>(`/operator/resources/calendar?from=${window_.from}&to=${window_.to}`),
  });

  const conflicts = useQuery({
    queryKey: ['resources', 'conflicts'],
    queryFn: () => api<Conflict[]>('/operator/resources/conflicts'),
  });

  const experiences = useQuery({ queryKey: ['experiences'], queryFn: listExperiences });

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['resources'] });
  };

  const create = useMutation({
    mutationFn: (body: { kind: ResourceKind; name: string; capacity: number; seats?: number }) =>
      api('/operator/resources', { method: 'POST', body }),
    onSuccess: invalidate,
  });

  const assign = useMutation({
    mutationFn: (input: { resourceId: string; experienceId: string; units: number }) =>
      api(`/operator/resources/${input.resourceId}/experiences`, {
        method: 'POST',
        body: { experienceId: input.experienceId, units: input.units },
      }),
    onSuccess: () => {
      setAssigning(null);
      invalidate();
    },
  });

  const byResource = new Map<string, CalendarRow[]>();
  for (const row of calendar.data ?? []) {
    const existing = byResource.get(row.resource_id) ?? [];
    existing.push(row);
    byResource.set(row.resource_id, existing);
  }

  return (
    <section>
      {calendar.isError && <p role="alert">Impossible de charger le calendrier.</p>}
      <header className="page-head">
        <div>
          <h1>{t('resources.title')}</h1>
          <p className="lead">{t('resources.lead')}</p>
        </div>
      </header>

      {/*
        Conflicts first. They are the only thing on this page that is already
        wrong, and burying them under a form is how an over-committed vehicle
        reaches a Saturday morning.
      */}
      {(conflicts.data ?? []).length > 0 ? (
        <>
          <h2>{t('resources.conflicts')}</h2>
          <ul className="rows">
            {(conflicts.data ?? []).map((conflict) => (
              <li key={`${conflict.resource_id}-${conflict.starts_at}`}>
                <div>
                  <span className="cell-main">{conflict.resource_name}</span>
                  <span className="cell-sub">
                    {new Date(conflict.starts_at).toLocaleString('fr-FR')},{' '}
                    {conflict.slot_ids.length} {t('resources.departures')}
                  </span>
                </div>
                <span className="status due">
                  {conflict.committed}/{conflict.capacity}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h2>{t('resources.mine')}</h2>

      {/* Above the list, because it is what the departures under each one cover. */}
      <fieldset>
        <legend>{t('resources.window')}</legend>
        <div className="toolbar">
          <div className="field">
            <label htmlFor="from">{t('resources.from')}</label>
            <input
              id="from"
              type="date"
              value={window_.from}
              onChange={(event) =>
                setWindow((current) => ({ ...current, from: event.target.value }))
              }
            />
          </div>
          <div className="field">
            <label htmlFor="to">{t('resources.to')}</label>
            <input
              id="to"
              type="date"
              value={window_.to}
              onChange={(event) => setWindow((current) => ({ ...current, to: event.target.value }))}
            />
          </div>
        </div>
      </fieldset>

      {create.isError ? (
        <p role="alert" className="error">
          {create.error instanceof ApiRequestError
            ? create.error.detail.message
            : t('error.generic')}
        </p>
      ) : null}

      {resources.isPending ? <p role="status">{t('common.loading')}</p> : null}
      {resources.data?.length === 0 ? <p className="empty">{t('resources.none')}</p> : null}

      <ul className="queue">
        {(resources.data ?? []).map((resource) => (
          <li key={resource.id}>
            <div className="queue-head">
              <div>
                <h3>{resource.name}</h3>
                <p className="cell-sub">
                  {KIND_LABEL[resource.kind] ?? resource.kind} ×{resource.capacity}
                  {resource.seats === null
                    ? ''
                    : `, ${resource.seats} ${t('resources.seatsShort')}`}
                  {resource.active ? '' : `, ${t('resources.inactive')}`}
                </p>
              </div>

              <button
                type="button"
                className="secondary"
                aria-expanded={assigning === resource.id}
                onClick={() => setAssigning(assigning === resource.id ? null : resource.id)}
              >
                {t('resources.assign')}
              </button>
            </div>

            {assigning === resource.id ? (
              <form
                className="toolbar"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  assign.mutate({
                    resourceId: resource.id,
                    experienceId: String(form.get('experienceId')),
                    units: Number(form.get('units')) || 1,
                  });
                }}
              >
                <div className="field grow">
                  <label htmlFor={`exp-${resource.id}`}>{t('resources.experience')}</label>
                  <select id={`exp-${resource.id}`} name="experienceId" required>
                    {(experiences.data ?? []).map((experience) => (
                      <option key={experience.id} value={experience.id}>
                        {experience.title ?? experience.slug}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor={`units-${resource.id}`}>{t('resources.units')}</label>
                  <input
                    id={`units-${resource.id}`}
                    name="units"
                    type="number"
                    min={1}
                    max={50}
                    defaultValue={1}
                    aria-describedby={`units-hint-${resource.id}`}
                  />
                </div>

                <button type="submit" disabled={assign.isPending}>
                  {t('resources.assign')}
                </button>
                <p className="hint" id={`units-hint-${resource.id}`}>
                  {t('resources.unitsHint')}
                </p>
              </form>
            ) : null}

            {/* What this resource is on the hook for, in the window above. */}
            {(byResource.get(resource.id) ?? []).length > 0 ? (
              <ul className="resource-calendar">
                {(byResource.get(resource.id) ?? []).map((row) => (
                  <li key={row.slot_id}>
                    {new Date(row.starts_at).toLocaleString('fr-FR', {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                      timeZone: 'Africa/Casablanca',
                    })}{' '}
                    · ×{row.units} · {row.seats_booked} {t('resources.seatsShort')}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>

      <form
        className="panel"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const seats = Number(form.get('seats'));

          create.mutate({
            kind: String(form.get('kind')) as ResourceKind,
            name: String(form.get('name') ?? '').trim(),
            capacity: Number(form.get('capacity')) || 1,
            // Only meaningful on something people sit in. Sent as absent rather
            // than zero, which would read as a vehicle with no seats.
            ...(Number.isFinite(seats) && seats > 0 ? { seats } : {}),
          });
          event.currentTarget.reset();
        }}
      >
        <h2>{t('resources.add')}</h2>

        <div className="form-grid">
          <div>
            <label htmlFor="kind">{t('resources.kind')}</label>
            <select id="kind" name="kind" defaultValue="VEHICLE">
              {(Object.keys(KIND_LABEL) as ResourceKind[]).map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_LABEL[kind]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="name">{t('resources.name')}</label>
            <input id="name" name="name" required autoComplete="off" />
          </div>

          <div>
            <label htmlFor="capacity">{t('resources.capacity')}</label>
            <input id="capacity" name="capacity" type="number" min={1} max={500} defaultValue={1} />
            <p className="hint">{t('resources.capacityHint')}</p>
          </div>

          <div>
            <label htmlFor="seats">{t('resources.seats')}</label>
            <input id="seats" name="seats" type="number" min={1} max={500} />
            <p className="hint">{t('resources.seatsHint')}</p>
          </div>
        </div>

        <button type="submit" disabled={create.isPending}>
          {t('resources.add')}
        </button>
      </form>
    </section>
  );
}
