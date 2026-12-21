import { canOperate } from '@/lib/api';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { dateTime, day, price } from '@/lib/format';
import { DISPUTE_STATUS } from '@/lib/labels';
import { PageHead } from '@/components/page-head';

/**
 * Deciding one dispute (EF-272).
 *
 * The overdue list surfaces and routes; this is where the decision is taken,
 * with the evidence and the timeline on the same screen as the button. That is
 * not presentation: settling moves money, and `RESOLVED` is terminal — the
 * ledger is append-only, so a refund already paid cannot be un-sent.
 *
 * Which is why the outcome drives the amount rather than sitting beside it. A
 * full refund fills in the booking's own total and locks the field; no refund
 * and a withdrawal force it to zero. The only case where somebody types a
 * number is the only case where a number is a judgement — and it is capped at
 * what the booking took, because a dispute cannot return more than was paid.
 */

const REASON: Record<string, string> = {
  SERVICE_NOT_DELIVERED: 'Prestation non fournie',
  NOT_AS_DESCRIBED: 'Non conforme à l’annonce',
  SAFETY: 'Sécurité',
  OPERATOR_NO_SHOW: 'Opérateur absent',
  CUSTOMER_NO_SHOW: 'Client absent',
  BILLING: 'Facturation',
  OTHER: 'Autre',
};

const OUTCOMES = [
  { value: 'REFUND_FULL', label: 'Remboursement intégral' },
  { value: 'REFUND_PARTIAL', label: 'Remboursement partiel' },
  { value: 'NO_REFUND', label: 'Aucun remboursement' },
  { value: 'GOODWILL', label: 'Geste commercial' },
  { value: 'WITHDRAWN', label: 'Litige retiré' },
] as const;

type Outcome = (typeof OUTCOMES)[number]['value'];

const AUTHOR: Record<string, string> = {
  CUSTOMER: 'Client',
  OPERATOR: 'Opérateur',
  ADMIN: 'Aslivo',
  HOTEL: 'Hébergement',
  SYSTEM: 'Système',
};

interface Message {
  id: string;
  authorType: string;
  body: string;
  internal: boolean;
  createdAt: string;
}

interface Evidence {
  id: string;
  uploadedBy: string;
  fileUrl: string;
  fileHashSha256: string;
  caption: string | null;
  createdAt: string;
}

interface Dispute {
  id: string;
  bookingReference: string;
  operatorName: string;
  customerName: string;
  reason: string;
  status: string;
  description: string;
  openedAt: string;
  outcome: string | null;
  refundCents: number;
  resolutionNote: string | null;
  resolvedAt: string | null;
  amountAtStakeCents: number;
  messages: Message[];
  evidence: Evidence[];
}

export function DisputeDetailPage({ id, onClose }: { id: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [outcome, setOutcome] = useState<Outcome>('REFUND_PARTIAL');
  const [refund, setRefund] = useState('0');
  const [note, setNote] = useState('');

  const dispute = useQuery({
    queryKey: ['disputes', id],
    queryFn: () => api<Dispute>(`/admin/disputes/${id}`),
  });

  const resolve = useMutation({
    mutationFn: (body: { outcome: Outcome; refundCents: number; note: string }) =>
      api(`/admin/disputes/${id}/resolution`, { method: 'POST', body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['disputes'] });
      onClose();
    },
  });

  if (dispute.isPending) return <p role="status">Chargement…</p>;
  if (!dispute.data) return <p className="error">Litige introuvable.</p>;

  const data = dispute.data;
  const settled = data.resolvedAt !== null;

  // The outcome decides the amount everywhere it is not a judgement.
  const amountCents =
    outcome === 'REFUND_FULL'
      ? data.amountAtStakeCents
      : outcome === 'REFUND_PARTIAL' || outcome === 'GOODWILL'
        ? Math.round(Number(refund.replace(',', '.')) * 100)
        : 0;

  const amountValid =
    (!['GOODWILL', 'REFUND_PARTIAL'].includes(outcome) || amountCents > 0) &&
    Number.isInteger(amountCents) &&
    amountCents >= 0 &&
    amountCents <= data.amountAtStakeCents;

  return (
    <section>
      <PageHead
        title={REASON[data.reason] ?? data.reason}
        lead={`Réservation ${data.bookingReference}, litige ouvert le ${day(data.openedAt)}.`}
      >
        <button type="button" className="secondary" onClick={onClose}>
          Retour à la file
        </button>
      </PageHead>

      {/* The evidence and the exchange on one side, the decision on the other:
          whoever settles this has both in view when they do. */}
      <div className="split open">
        <div className="stack">
          <dl className="panel record">
            <dt>En jeu</dt>
            <dd>
              <strong>{price(data.amountAtStakeCents)}</strong>
            </dd>
            <dt>Client</dt>
            <dd>{data.customerName}</dd>
            <dt>Opérateur</dt>
            <dd>{data.operatorName}</dd>
            <dt>Statut</dt>
            <dd>{DISPUTE_STATUS[data.status] ?? data.status}</dd>
          </dl>

          <h2>Ce qui est reproché</h2>
          <p className="prose">{data.description}</p>

          <h2>Pièces</h2>
          {data.evidence.length === 0 ? (
            <p className="empty">Aucune pièce versée.</p>
          ) : (
            <ul className="rows">
              {data.evidence.map((piece) => (
                <li key={piece.id}>
                  <div>
                    <a
                      className="cell-main"
                      href={piece.fileUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      {piece.caption ?? 'Pièce jointe'}
                    </a>
                    <span className="cell-sub">
                      {AUTHOR[piece.uploadedBy] ?? piece.uploadedBy}, le {day(piece.createdAt)}
                    </span>
                  </div>
                  {/*
                    Shown so the file being read can be checked against the file
                    that was submitted. Evidence that can be swapped afterwards
                    is not evidence.
                  */}
                  <code>{piece.fileHashSha256.slice(0, 16)}…</code>
                </li>
              ))}
            </ul>
          )}

          <h2>Échanges</h2>
          {data.messages.length === 0 ? <p className="empty">Aucun message.</p> : null}
          <ul className="dispute-timeline">
            {data.messages.map((message) => (
              <li key={message.id} className={message.internal ? 'internal' : undefined}>
                <p>
                  <strong>{AUTHOR[message.authorType] ?? message.authorType}</strong>{' '}
                  <span className="muted">
                    {dateTime(message.createdAt)}
                    {/* Marked, because an internal note must never be read as
                        something either party was told. */}
                    {message.internal ? ' (note interne)' : ''}
                  </span>
                </p>
                <p>{message.body}</p>
              </li>
            ))}
          </ul>
        </div>

        <div className="panel">
          <h2>Décision</h2>

          {!settled && !canOperate() ? null : settled ? (
            <p className="notice ok">
              Réglé le {day(data.resolvedAt!)} :{' '}
              {OUTCOMES.find((entry) => entry.value === data.outcome)?.label ?? data.outcome},{' '}
              {price(data.refundCents)}. {data.resolutionNote}
            </p>
          ) : (
            <form
              className="stack"
              onSubmit={(event) => {
                event.preventDefault();
                resolve.mutate({ outcome, refundCents: amountCents, note: note.trim() });
              }}
            >
              <div>
                <label htmlFor="outcome">Issue</label>
                <select
                  id="outcome"
                  value={outcome}
                  onChange={(event) => setOutcome(event.target.value as Outcome)}
                >
                  {OUTCOMES.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="refund">Montant remboursé (MAD)</label>
                <input
                  id="refund"
                  inputMode="decimal"
                  // Only a partial refund is a number somebody decides. The others
                  // are the booking's total or zero, and letting them be typed is how
                  // a "full refund" gets settled for the wrong amount.
                  disabled={outcome !== 'REFUND_PARTIAL' && outcome !== 'GOODWILL'}
                  value={
                    outcome === 'REFUND_PARTIAL' || outcome === 'GOODWILL'
                      ? refund
                      : (amountCents / 100).toFixed(2)
                  }
                  onChange={(event) => setRefund(event.target.value)}
                />
                <p className="hint">Plafond : {price(data.amountAtStakeCents)}.</p>
              </div>

              <div>
                <label htmlFor="note">Motivation</label>
                <textarea
                  id="note"
                  rows={4}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  required
                />
                <p className="hint">
                  Conservée avec le litige. C’est ce qui est produit si la décision est contestée.
                </p>
              </div>

              <button
                type="submit"
                disabled={resolve.isPending || !amountValid || note.trim() === ''}
              >
                {resolve.isPending ? 'Enregistrement…' : 'Régler le litige'}
              </button>
              <p className="hint">
                Définitif : un litige réglé ne se rouvre pas, et un remboursement déjà versé ne
                s’annule pas.
              </p>
            </form>
          )}

          {resolve.isError ? (
            <p role="alert" className="error">
              {resolve.error instanceof ApiRequestError
                ? resolve.error.message
                : 'La décision n’a pas été enregistrée.'}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
