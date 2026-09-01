import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { money } from '@/lib/format';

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
      <h2>Lots de règlement</h2>

      <p className="muted">
        Un lot brouillon ne déplace rien : c’est une photographie de ce qui est dû, par opérateur,
        pour relire avant d’exécuter.
      </p>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate();
        }}
      >
        <label htmlFor="period-start">Début de période</label>
        <input
          id="period-start"
          type="date"
          value={periodStart}
          onChange={(event) => setPeriodStart(event.target.value)}
          required
        />

        <label htmlFor="period-end">Fin de période</label>
        <input
          id="period-end"
          type="date"
          value={periodEnd}
          onChange={(event) => setPeriodEnd(event.target.value)}
          required
        />

        <button type="submit" disabled={create.isPending || !periodStart || !periodEnd}>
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

      {batches.isPending ? <p role="status">Chargement…</p> : null}
      {batches.data?.length === 0 ? <p>Aucun lot pour le moment.</p> : null}

      <ul className="findings">
        {(batches.data ?? []).map((batch) => (
          <li key={batch.id}>
            <strong>
              {batch.periodStart} → {batch.periodEnd}
            </strong>
            <span className="amount">{money(batch.totalCents)}</span>
            <span className="muted">
              {batch.operatorCount} opérateur(s) · {STATUS_LABEL[batch.status] ?? batch.status}
            </span>
            <span className="actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setSelectedId(batch.id)}
                aria-pressed={selectedId === batch.id}
              >
                Détail
              </button>
            </span>
          </li>
        ))}
      </ul>

      {selectedId && detail.data ? (
        <div className="panel">
          <h3>
            Lot {detail.data.batch.periodStart} → {detail.data.batch.periodEnd}
          </h3>

          <table>
            <thead>
              <tr>
                <th scope="col">Opérateur</th>
                <th scope="col">Brut</th>
                <th scope="col">Commission</th>
                <th scope="col">Net</th>
                <th scope="col">Statut</th>
              </tr>
            </thead>
            <tbody>
              {detail.data.lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.operatorName}</td>
                  <td className="amount">{money(line.grossCents)}</td>
                  <td className="amount">{money(line.commissionCents)}</td>
                  <td className="amount">{money(line.netCents)}</td>
                  <td>{STATUS_LABEL[line.status] ?? line.status}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {detail.data.batch.status === 'DRAFT' ? (
            <button
              type="button"
              disabled={execute.isPending}
              onClick={() => execute.mutate(detail.data.batch.id)}
            >
              Exécuter — {money(detail.data.batch.totalCents)} à {detail.data.lines.length}{' '}
              opérateur(s)
            </button>
          ) : (
            <p className="verdict ok">Ce lot a déjà été exécuté.</p>
          )}

          {execute.isError ? (
            <p role="alert" className="error">
              L’exécution a échoué.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
