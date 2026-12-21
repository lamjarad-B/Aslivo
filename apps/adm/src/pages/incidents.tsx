import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

/**
 * Incidents reported during a departure (EF-187, EF-275).
 *
 * An incident is information, and its value is in arriving fast: a vehicle
 * broken down at the edge of the desert, a guest unwell on a trek. Serious ones
 * are already pushed to the alert channel the moment they are reported; this
 * is where somebody says "I have it", so the next person on shift does not call
 * the operator a second time — or assume someone else did.
 *
 * Unacknowledged first, then by severity.
 */

interface IncidentRow {
  id: string;
  severity: 'MINOR' | 'MAJOR' | 'CRITICAL';
  reportedBy: string;
  description: string;
  createdAt: string;
  escalatedAt: string | null;
  acknowledgedAt: string | null;
  operatorName: string;
  operatorPhone: string | null;
  bookingReference: string | null;
}

const SEVERITY: Record<IncidentRow['severity'], string> = {
  CRITICAL: 'Critique',
  MAJOR: 'Majeur',
  MINOR: 'Mineur',
};

const REPORTER: Record<string, string> = {
  CUSTOMER: 'voyageur',
  OPERATOR: 'opérateur',
  ADMIN: 'équipe ou établissement',
};

export function IncidentsPage() {
  const queryClient = useQueryClient();

  const incidents = useQuery({
    queryKey: ['incidents'],
    queryFn: () => api<IncidentRow[]>('/admin/incidents'),
    // An incident is the one list on this back office that changes while it
    // is open on somebody's screen.
    refetchInterval: 60_000,
  });

  const acknowledge = useMutation({
    mutationFn: (id: string) => api(`/admin/incidents/${id}/acknowledge`, { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['incidents'] }),
  });

  return (
    <section>
      <PageHead
        title="Incidents"
        lead="Les incidents majeurs et critiques sont aussi envoyés sur le canal d’alerte. Prendre en charge un incident indique à l’équipe que quelqu’un s’en occupe."
      />

      <ListState query={incidents} empty="Aucun incident signalé." />

      <ul className="queue">
        {(incidents.data ?? []).map((incident) => (
          <li key={incident.id}>
            <div className="queue-head">
              <div>
                <h2>{incident.operatorName}</h2>
                <p className="cell-sub">
                  Signalé par {REPORTER[incident.reportedBy] ?? incident.reportedBy}, le{' '}
                  {dateTime(incident.createdAt)}
                  {incident.bookingReference ? `, réservation ${incident.bookingReference}` : ''}
                </p>
              </div>
              {/* Inked in only while it is both serious and nobody's. */}
              <span
                className={
                  incident.severity !== 'MINOR' && !incident.acknowledgedAt
                    ? 'status due'
                    : 'status'
                }
              >
                {SEVERITY[incident.severity]}
              </span>
            </div>

            <p className="prose">{incident.description}</p>

            <div className="actions">
              {incident.acknowledgedAt ? (
                <span className="status on">
                  Pris en charge le {dateTime(incident.acknowledgedAt)}
                </span>
              ) : (
                <button
                  type="button"
                  disabled={acknowledge.isPending}
                  onClick={() => acknowledge.mutate(incident.id)}
                >
                  Je prends en charge
                </button>
              )}
              {incident.operatorPhone ? (
                <a className="button secondary" href={`tel:${incident.operatorPhone}`}>
                  Appeler le {incident.operatorPhone}
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      {acknowledge.isError ? (
        <p role="alert" className="error">
          La prise en charge n’a pas pu être enregistrée.
        </p>
      ) : null}
    </section>
  );
}
