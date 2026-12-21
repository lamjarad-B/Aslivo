import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { day } from '@/lib/format';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

/**
 * Compliance, before it lapses.
 *
 * Acceptance criteria 7 and 8 are about what happens *after* a document
 * expires: the experience is delisted automatically and the operator is told.
 * This screen exists for the days before that, because an operator whose
 * insurance expires on Friday loses a weekend of bookings, and a phone call on
 * Tuesday costs nothing.
 *
 * Ordered by urgency rather than alphabetically. A list somebody has to sort
 * themselves is a list they stop opening.
 */

interface Alert {
  operatorId: string;
  operatorName: string;
  docType: string;
  expiresAt: string | null;
  daysRemaining: number | null;
  experiencesAtRisk: number;
}

const DOCUMENT: Record<string, string> = {
  RC: 'Registre du commerce',
  CIN: 'Pièce d’identité',
  GUIDE_LICENSE: 'Licence de guide',
  RCP_INSURANCE: 'Assurance RC professionnelle',
  AUTO_ENTREPRENEUR: 'Statut auto-entrepreneur',
  VEHICLE_PERMIT: 'Autorisation de transport',
  RIB: 'Relevé bancaire',
};

export function CompliancePage() {
  const alerts = useQuery({
    queryKey: ['compliance', 'alerts'],
    queryFn: () => api<Alert[]>('/admin/compliance/alerts'),
  });

  return (
    <section>
      <PageHead
        title="Conformité"
        lead="Un agrément qui expire dépublie automatiquement les expériences concernées. Cette liste sert aux jours d’avant."
      />

      <ListState query={alerts} empty="Aucun document proche de l’échéance." />

      {alerts.data && alerts.data.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Échéance</th>
                <th scope="col">Opérateur</th>
                <th scope="col">Document</th>
                <th scope="col">Conséquence</th>
              </tr>
            </thead>
            <tbody>
              {alerts.data.map((alert) => (
                <tr key={`${alert.operatorId}-${alert.docType}`}>
                  <td className="nowrap">
                    <Deadline days={alert.daysRemaining} />
                    {alert.expiresAt ? (
                      <span className="cell-sub">{day(alert.expiresAt)}</span>
                    ) : null}
                  </td>
                  <th scope="row" className="strong">
                    {alert.operatorName}
                  </th>
                  <td>{DOCUMENT[alert.docType] ?? alert.docType}</td>
                  {/*
                    The consequence, not just the date. "Expire dans 6 jours" is
                    a diary entry; "3 expériences seront retirées de la vente"
                    is a reason to pick up the phone.
                  */}
                  <td>
                    {alert.experiencesAtRisk > 0 ? (
                      `${alert.experiencesAtRisk} expérience(s) seront retirées de la vente`
                    ) : (
                      <span className="muted">Aucune expérience concernée</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

/** Inked in once it has lapsed: that one is no longer a warning. */
function Deadline({ days }: { days: number | null }) {
  if (days === null) return <span className="status">Échéance inconnue</span>;
  if (days < 0) return <span className="status due">Expiré depuis {Math.abs(days)} jour(s)</span>;

  return <strong>Dans {days} jour(s)</strong>;
}
