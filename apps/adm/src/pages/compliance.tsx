import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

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
      <h2>Conformité</h2>

      <p className="muted">
        Un agrément qui expire dépublie automatiquement les expériences concernées. Cette liste sert
        aux jours d’avant.
      </p>

      {alerts.isPending ? <p role="status">Chargement…</p> : null}
      {alerts.data?.length === 0 ? <p>Aucun document proche de l’échéance.</p> : null}

      <ul className="findings">
        {(alerts.data ?? []).map((alert) => (
          <li key={`${alert.operatorId}-${alert.docType}`}>
            <strong>{alert.operatorName}</strong>
            <span className="amount">{DOCUMENT[alert.docType] ?? alert.docType}</span>
            {/*
              The consequence, not just the date. "Expire dans 6 jours" is a
              diary entry; "3 expériences seront retirées de la vente" is a
              reason to pick up the phone.
            */}
            <span className="muted">
              {alert.daysRemaining === null
                ? 'Échéance inconnue'
                : alert.daysRemaining < 0
                  ? `Expiré depuis ${Math.abs(alert.daysRemaining)} jour(s)`
                  : `Expire dans ${alert.daysRemaining} jour(s)`}
              {alert.experiencesAtRisk > 0
                ? ` — ${alert.experiencesAtRisk} expérience(s) seront retirées de la vente`
                : ''}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
