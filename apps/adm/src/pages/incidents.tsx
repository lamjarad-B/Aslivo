import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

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
      <h2>Incidents</h2>

      <p className="muted">
        Les incidents majeurs et critiques sont aussi envoyés sur le canal d’alerte. Prendre en
        charge un incident indique à l’équipe que quelqu’un s’en occupe.
      </p>

      {incidents.isPending ? <p role="status">Chargement…</p> : null}
      {incidents.data?.length === 0 ? <p>Aucun incident signalé.</p> : null}

      <ul className="findings">
        {(incidents.data ?? []).map((incident) => (
          <li key={incident.id}>
            <strong>
              {SEVERITY[incident.severity]} · {incident.operatorName}
              {incident.bookingReference ? ` · ${incident.bookingReference}` : ''}
            </strong>
            <span className="muted">
              Signalé par {REPORTER[incident.reportedBy] ?? incident.reportedBy} le{' '}
              {incident.createdAt.slice(0, 16).replace('T', ' ')}
              {incident.operatorPhone ? ` · ${incident.operatorPhone}` : ''}
            </span>
            <p>{incident.description}</p>

            <span className="actions">
              {incident.acknowledgedAt ? (
                <span className="muted">
                  Pris en charge le {incident.acknowledgedAt.slice(0, 16).replace('T', ' ')}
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
            </span>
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
