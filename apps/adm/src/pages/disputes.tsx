import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { money } from '@/lib/format';
import { DisputeDetailPage } from '@/pages/dispute-detail';

/**
 * Disputes past their deadline.
 *
 * An open dispute freezes the operator's payout for that booking, so every day
 * one sits here is a day somebody is owed money and cannot have it. That is why
 * the list is only the overdue ones: a queue showing everything is a queue
 * where the overdue ones are indistinguishable.
 *
 * Resolution is deliberately not one click. Settling a dispute moves money, and
 * `RESOLVED` is terminal — a refund already paid cannot be un-sent, because the
 * ledger is append-only. So this screen surfaces and routes, and the decision
 * is taken on the dispute itself, with its evidence and its timeline in front
 * of the person taking it.
 */

interface Dispute {
  id: string;
  bookingReference: string;
  operatorName: string;
  reason: string;
  status: string;
  openedAt: string;
  dueAt: string;
  amountAtStakeCents: number;
}

const REASON: Record<string, string> = {
  SERVICE_NOT_DELIVERED: 'Prestation non fournie',
  NOT_AS_DESCRIBED: 'Non conforme à l’annonce',
  SAFETY: 'Sécurité',
  OPERATOR_NO_SHOW: 'Opérateur absent',
  CUSTOMER_NO_SHOW: 'Client absent',
  BILLING: 'Facturation',
  OTHER: 'Autre',
};

export function DisputesPage() {
  const [open, setOpen] = useState<string | null>(null);

  const overdue = useQuery({
    queryKey: ['disputes', 'overdue'],
    queryFn: () => api<Dispute[]>('/admin/disputes/overdue'),
  });

  if (open) return <DisputeDetailPage id={open} onClose={() => setOpen(null)} />;

  return (
    <section>
      <h2>Litiges en retard</h2>

      <p className="muted">
        Un litige ouvert gèle le règlement de l’opérateur sur cette réservation. Chaque jour ici est
        un jour où quelqu’un attend son argent.
      </p>

      {overdue.isPending ? <p role="status">Chargement…</p> : null}
      {overdue.data?.length === 0 ? <p>Aucun litige au-delà de son délai.</p> : null}

      <ul className="findings">
        {(overdue.data ?? []).map((dispute) => (
          <li key={dispute.id}>
            <strong>{REASON[dispute.reason] ?? dispute.reason}</strong>
            <span className="amount">{money(dispute.amountAtStakeCents)}</span>
            <span className="muted">
              {dispute.bookingReference} · {dispute.operatorName} · échéance{' '}
              {new Date(dispute.dueAt).toLocaleDateString('fr-FR')} · {dispute.status}
            </span>
            <span className="actions">
              <button type="button" onClick={() => setOpen(dispute.id)}>
                Instruire
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
