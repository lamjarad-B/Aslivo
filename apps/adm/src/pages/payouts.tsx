import { currentRole } from '@/lib/api';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { day, price } from '@/lib/format';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

/**
 * Payout batches (EF-294).
 *
 * `GET /admin/payouts/preview` has existed since Phase 9 as a per-operator
 * read; nothing ever wrote a `payout_batches` row. Creation and execution stay
 * two separate calls on purpose — a batch is a reviewable snapshot before it
 * is a transfer, and only "Exécuter" ever touches the ledger.
 */

interface BatchSummary {
  id: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  totalCents: number;
  executedAt: string | null;
  createdAt: string;
  operatorCount: number;
}

interface BatchLine {
  id: string;
  operatorId: string;
  operatorName: string;
  grossCents: number;
  commissionCents: number;
  /** Cash the operator already collected on site, netted off. */
  cashOffsetCents: number;
  /** Refunds at the operator's expense, net of the commission given back. */
  refundOffsetCents: number;
  netCents: number;
  status: string;
}

const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Brouillon',
  VALIDATED: 'Validé',
  EXECUTED: 'Exécuté',
  PENDING: 'En attente',
};

export function PayoutsPage() {
  const queryClient = useQueryClient();
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const batches = useQuery({
    queryKey: ['payouts', 'batches'],
    queryFn: () => api<BatchSummary[]>('/admin/payouts/batches'),
  });

  const detail = useQuery({
    queryKey: ['payouts', 'batch', selectedId],
    queryFn: () =>
      api<{ batch: BatchSummary; lines: BatchLine[] }>(`/admin/payouts/batches/${selectedId}`),
    enabled: selectedId !== null,
  });

  const create = useMutation({
    mutationFn: () =>
      api<BatchSummary>('/admin/payouts/batches', {
        method: 'POST',
        body: { periodStart, periodEnd },
      }),
    onSuccess: (batch) => {
      setSelectedId(batch.id);
      void queryClient.invalidateQueries({ queryKey: ['payouts', 'batches'] });
    },
  });

  const execute = useMutation({
    mutationFn: (batchId: string) =>
      api<BatchSummary>(`/admin/payouts/batches/${batchId}/execute`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payouts'] });
    },
  });

  return (
    <section>
      <ManualRefunds />
      <PageHead
        title="Règlements"
        lead="Un lot brouillon ne déplace rien : c’est une photographie de ce qui est dû, par opérateur, pour relire avant d’exécuter. Un opérateur qui doit plus qu’on ne lui doit n’apparaît pas : sa dette est déduite du lot suivant."
      />

      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        <div className="field">
          <label htmlFor="period-start">Début de période</label>
          <input
            id="period-start"
            type="date"
            value={periodStart}
            onChange={(event) => setPeriodStart(event.target.value)}
            required
          />
        </div>

        <div className="field">
          <label htmlFor="period-end">Fin de période</label>
          <input
            id="period-end"
            type="date"
            value={periodEnd}
            onChange={(event) => setPeriodEnd(event.target.value)}
            required
          />
        </div>

        <button
          type="submit"
          className="secondary"
          disabled={create.isPending || !periodStart || !periodEnd}
        >
          Créer le brouillon
        </button>
      </form>

      {create.isError ? (
        <p role="alert" className="error">
          {create.error instanceof ApiRequestError
            ? create.error.detail.message
            : 'Le lot n’a pas pu être créé.'}
        </p>
      ) : null}

      <ListState query={batches} empty="Aucun lot pour le moment." />

      {batches.data && batches.data.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Période</th>
                <th scope="col">Statut</th>
                <th scope="col" className="amount">
                  Opérateurs
                </th>
                <th scope="col" className="amount">
                  Total net
                </th>
                <th scope="col">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {batches.data.map((batch) => (
                <tr key={batch.id} className={selectedId === batch.id ? 'selected' : undefined}>
                  <th scope="row" className="strong nowrap">
                    {day(batch.periodStart)} au {day(batch.periodEnd)}
                  </th>
                  <td>
                    <BatchStatus status={batch.status} />
                  </td>
                  <td className="amount">{batch.operatorCount}</td>
                  <td className="amount">{price(batch.totalCents)}</td>
                  <td>
                    <div className="actions">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setSelectedId(batch.id)}
                        aria-pressed={selectedId === batch.id}
                      >
                        Détail
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {selectedId && detail.isError ? (
        <p role="alert" className="notice alert">
          Le détail du lot n’a pas pu être chargé. Réessayez dans un instant.
        </p>
      ) : null}

      {selectedId && detail.data ? (
        <>
          <div className="section-head queue-head">
            <h2>
              Lot du {day(detail.data.batch.periodStart)} au {day(detail.data.batch.periodEnd)}
            </h2>
            <BatchStatus status={detail.data.batch.status} />
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Opérateur</th>
                  <th scope="col">Statut</th>
                  <th scope="col" className="amount">
                    Brut
                  </th>
                  <th scope="col" className="amount">
                    Commission
                  </th>
                  <th scope="col" className="amount">
                    Espèces encaissées
                  </th>
                  <th scope="col" className="amount">
                    Remboursements
                  </th>
                  <th scope="col" className="amount">
                    Net à verser
                  </th>
                </tr>
              </thead>
              <tbody>
                {detail.data.lines.map((line) => (
                  <tr key={line.id}>
                    <th scope="row" className="strong">
                      {line.operatorName}
                    </th>
                    <td>
                      <BatchStatus status={line.status} />
                    </td>
                    <td className="amount">{price(line.grossCents)}</td>
                    <td className="amount">{price(line.commissionCents)}</td>
                    <td className="amount">{deduction(line.cashOffsetCents)}</td>
                    <td className="amount">{deduction(line.refundOffsetCents)}</td>
                    <td className="amount">{price(line.netCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="hint">
            Net = brut − commission − espèces encaissées − remboursements à la charge de
            l’opérateur. Un remboursement décidé après un règlement précédent est retenu ici, sans
            que la réservation déjà réglée compte à nouveau dans le brut.
          </p>

          {detail.data.batch.status === 'DRAFT' && currentRole() !== 'ADMIN' ? null : detail.data
              .batch.status === 'DRAFT' ? (
            <button
              type="button"
              disabled={execute.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    `Verser ${price(detail.data.batch.totalCents)} à ${detail.data.lines.length} opérateur(s) ? Cette opération ne peut pas être annulée.`,
                  )
                )
                  execute.mutate(detail.data.batch.id);
              }}
            >
              Exécuter : {price(detail.data.batch.totalCents)} à {detail.data.lines.length}{' '}
              opérateur(s)
            </button>
          ) : (
            <p className="notice ok">Ce lot a déjà été exécuté.</p>
          )}

          {execute.isError ? (
            <p role="alert" className="error">
              {execute.error instanceof ApiRequestError
                ? execute.error.detail.message
                : 'L’exécution a échoué.'}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/** A deduction, written as one; nothing when there is none. */
function deduction(cents: number): string {
  if (cents === 0) return '—';
  return cents > 0 ? `− ${price(cents)}` : `+ ${price(-cents)}`;
}

/** Filled once the money has moved, hollow while it has not. */
function ManualRefunds() {
  const pending = useQuery({
    queryKey: ['manual-refunds'],
    queryFn: () =>
      api<
        {
          id: string;
          reference: string;
          payment_method: string;
          amount_cents: number;
          reason: string;
        }[]
      >('/admin/manual-refunds'),
  });
  const complete = useMutation({
    mutationFn: (id: string) =>
      api('/admin/manual-refunds/' + id + '/complete', { method: 'POST' }),
    onSuccess: () => void pending.refetch(),
  });
  if (pending.isError)
    return <p role="alert">Impossible de charger les remboursements au comptoir.</p>;
  if (!pending.data?.length) return null;
  return (
    <aside className="panel">
      <h2>Remboursements manuels à vérifier</h2>
      {pending.data.map((row) => (
        <p key={row.id}>
          {row.reference} · {row.payment_method} · {price(row.amount_cents)} · {row.reason}{' '}
          {currentRole() === 'ADMIN' && (
            <button
              disabled={complete.isPending}
              onClick={() => {
                if (window.confirm('Avez-vous vérifié le remboursement au comptoir ?'))
                  complete.mutate(row.id);
              }}
            >
              Confirmer le remboursement effectué
            </button>
          )}
        </p>
      ))}
    </aside>
  );
}
function BatchStatus({ status }: { status: string }) {
  return (
    <span className={status === 'EXECUTED' ? 'status on' : 'status'}>
      {STATUS_LABEL[status] ?? status}
    </span>
  );
}
