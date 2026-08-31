import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { money } from '@/lib/format';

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
      : outcome === 'REFUND_PARTIAL'
        ? Math.round(Number(refund.replace(',', '.')) * 100)
        : 0;

  const amountValid =
    Number.isInteger(amountCents) && amountCents >= 0 && amountCents <= data.amountAtStakeCents;

  return (
    <section>
      <header className="page-head">
        <h2>{REASON[data.reason] ?? data.reason}</h2>
        <button type="button" className="secondary" onClick={onClose}>
          Retour à la file
        </button>
      </header>

      <p className="muted">
        {data.bookingReference} · {data.operatorName} · {data.customerName} · ouvert le{' '}
        {new Date(data.openedAt).toLocaleDateString('fr-FR')} · {data.status} ·{' '}
        {money(data.amountAtStakeCents)} en jeu
      </p>

      <h3>Ce qui est reproché</h3>
      <p>{data.description}</p>

      <h3>Pièces</h3>
      {data.evidence.length === 0 ? (
        <p className="muted">Aucune pièce versée.</p>
      ) : (
        <ul className="findings">
          {data.evidence.map((piece) => (
            <li key={piece.id}>
              <strong>
                <a href={piece.fileUrl} target="_blank" rel="noreferrer noopener">
                  {piece.caption ?? 'Pièce jointe'}
                </a>
              </strong>
              <span className="muted">
                {AUTHOR[piece.uploadedBy] ?? piece.uploadedBy} ·{' '}
                {new Date(piece.createdAt).toLocaleDateString('fr-FR')} ·{' '}
                {/*
                  Shown so the file being read can be checked against the file
                  that was submitted. Evidence that can be swapped afterwards is
                  not evidence.
                */}
                <code>{piece.fileHashSha256.slice(0, 16)}…</code>
              </span>
            </li>
          ))}
        </ul>
      )}

      <h3>Échanges</h3>
      <ul className="dispute-timeline">
        {data.messages.map((message) => (
          <li key={message.id} className={message.internal ? 'internal' : undefined}>
            <p className="muted">
              {AUTHOR[message.authorType] ?? message.authorType} ·{' '}
              {new Date(message.createdAt).toLocaleString('fr-FR')}
              {/* Marked, because an internal note must never be read as
                  something either party was told. */}
              {message.internal ? ' · note interne' : ''}
            </p>
            <p>{message.body}</p>
          </li>
        ))}
      </ul>

      <h3>Décision</h3>

      {settled ? (
        <p className="notice">
          Réglé le {new Date(data.resolvedAt!).toLocaleDateString('fr-FR')} — {data.outcome},{' '}
          {money(data.refundCents)}. {data.resolutionNote}
        </p>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            resolve.mutate({ outcome, refundCents: amountCents, note: note.trim() });
          }}
        >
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

          <label htmlFor="refund">Montant remboursé (MAD)</label>
          <input
            id="refund"
            inputMode="decimal"
            // Only a partial refund is a number somebody decides. The others
            // are the booking's total or zero, and letting them be typed is how
            // a "full refund" gets settled for the wrong amount.
            disabled={outcome !== 'REFUND_PARTIAL'}
            value={outcome === 'REFUND_PARTIAL' ? refund : (amountCents / 100).toFixed(2)}
            onChange={(event) => setRefund(event.target.value)}
          />
          <p className="hint">Plafond : {money(data.amountAtStakeCents)}.</p>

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

          <button type="submit" disabled={resolve.isPending || !amountValid || note.trim() === ''}>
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
    </section>
  );
}
