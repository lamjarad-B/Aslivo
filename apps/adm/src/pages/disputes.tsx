import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { day, price } from '@/lib/format';
import { DISPUTE_STATUS } from '@/lib/labels';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';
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
      <PageHead
        title="Litiges en retard"
        lead="Un litige ouvert gèle le règlement de l’opérateur sur cette réservation. Chaque jour ici est un jour où quelqu’un attend son argent."
      />

      <ListState query={overdue} empty="Aucun litige au-delà de son délai." />

      {overdue.data && overdue.data.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Échéance</th>
                <th scope="col">Motif</th>
                <th scope="col">Opérateur</th>
                <th scope="col">Statut</th>
                <th scope="col" className="amount">
                  En jeu
                </th>
                <th scope="col">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {overdue.data.map((dispute) => (
                <tr key={dispute.id}>
                  <td className="nowrap">{day(dispute.dueAt)}</td>
                  <th scope="row">
                    <span className="cell-main">{REASON[dispute.reason] ?? dispute.reason}</span>
                    <span className="cell-sub">{dispute.bookingReference}</span>
                  </th>
                  <td>{dispute.operatorName}</td>
                  <td>
                    <span className="status">
                      {DISPUTE_STATUS[dispute.status] ?? dispute.status}
                    </span>
                  </td>
                  <td className="amount">{price(dispute.amountAtStakeCents)}</td>
                  <td>
                    <div className="actions">
                      <button type="button" onClick={() => setOpen(dispute.id)}>
                        Instruire
                      </button>
                    </div>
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
