import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { money } from '@/lib/format';

/**
 * Booking search and support cancellation (EF-293).
 *
 * The cancel button calls the exact same `CancellationService` the traveller's
 * own self-service cancellation uses (EF-167) — a second refund calculation
 * living here, even a slightly different one, is the kind of divergence a
 * financial system cannot afford. What this screen adds is a reason a
 * traveller cannot supply for themselves, and the search that finds the
 * booking in the first place.
 */

interface BookingRow {
  bookingId: string;
  orderId: string;
  orderReference: string;
  bookingReference: string;
  status: string;
  experienceTitle: string;
  operatorName: string;
  customerName: string;
  startsAt: string;
  grossAmountCents: number;
}

interface BookingDetail extends BookingRow {
  operatorPhone: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  paxAdult: number;
  paxChild: number;
  paxInfant: number;
  commissionCents: number;
  paymentMethod: string | null;
  shortCode: string | null;
  scannedAt: string | null;
}

const STATUS_LABEL: Record<string, string> = {
  PENDING: 'En attente',
  CONFIRMED: 'Confirmée',
  EXECUTED: 'Réalisée',
  NO_SHOW: 'Absence',
  CANCELLED_CUSTOMER: 'Annulée (client)',
  CANCELLED_OPERATOR: 'Annulée (opérateur)',
  CANCELLED_MINPAX: 'Annulée (seuil non atteint)',
  CANCELLED_TIMEOUT: 'Annulée (délai)',
  REFUNDED: 'Remboursée',
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
}

export function BookingsPage() {
  const queryClient = useQueryClient();
  const [term, setTerm] = useState('');
  const [submittedTerm, setSubmittedTerm] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const results = useQuery({
    queryKey: ['bookings', 'search', submittedTerm],
    queryFn: () => api<BookingRow[]>(`/admin/bookings?query=${encodeURIComponent(submittedTerm)}`),
    enabled: submittedTerm.trim().length >= 2,
  });

  const detail = useQuery({
    queryKey: ['bookings', 'detail', selectedId],
    queryFn: () => api<BookingDetail>(`/admin/bookings/${selectedId}`),
    enabled: selectedId !== null,
  });

  const cancel = useMutation({
    mutationFn: (input: { bookingId: string; reason: string }) =>
      api<{ refundCents: number; free: boolean }>(`/admin/bookings/${input.bookingId}/cancel`, {
        method: 'POST',
        body: { reason: input.reason },
      }),
    onSuccess: () => {
      setReason('');
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
    },
  });

  const cancellable =
    detail.data && !detail.data.status.startsWith('CANCELLED') && detail.data.status !== 'REFUNDED';

  return (
    <section>
      <h2>Réservations</h2>

      <p className="muted">
        Recherche par référence de commande, code de réservation, code court du bon, ou nom,
        téléphone, e-mail du client.
      </p>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          setSubmittedTerm(term);
          setSelectedId(null);
        }}
      >
        <label htmlFor="booking-search">Recherche</label>
        <input
          id="booking-search"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="ASL-2026-… · ATLAS-4F2 · 6 chiffres · nom du client"
        />
        <button type="submit" disabled={term.trim().length < 2}>
          Chercher
        </button>
      </form>

      {results.isFetching ? <p role="status">Recherche…</p> : null}
      {results.data?.length === 0 ? <p>Aucune réservation ne correspond.</p> : null}

      <ul className="findings">
        {(results.data ?? []).map((row) => (
          <li key={row.bookingId}>
            <strong>{row.experienceTitle}</strong>
            <span className="amount">{money(row.grossAmountCents)}</span>
            <span className="muted">
              {row.orderReference} · {row.bookingReference} · {row.customerName} ·{' '}
              {row.operatorName} · {formatDate(row.startsAt)} ·{' '}
              {STATUS_LABEL[row.status] ?? row.status}
            </span>
            <span className="actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setSelectedId(row.bookingId)}
                aria-pressed={selectedId === row.bookingId}
              >
                Ouvrir
              </button>
            </span>
          </li>
        ))}
      </ul>

      {selectedId && detail.data ? (
        <div className="panel">
          <h3>{detail.data.experienceTitle}</h3>

          <table>
            <tbody>
              <tr>
                <th scope="row">Statut</th>
                <td>{STATUS_LABEL[detail.data.status] ?? detail.data.status}</td>
              </tr>
              <tr>
                <th scope="row">Client</th>
                <td>
                  {detail.data.customerName}
                  {detail.data.customerPhone ? ` · ${detail.data.customerPhone}` : ''}
                  {detail.data.customerEmail ? ` · ${detail.data.customerEmail}` : ''}
                </td>
              </tr>
              <tr>
                <th scope="row">Opérateur</th>
                <td>
                  {detail.data.operatorName}
                  {detail.data.operatorPhone ? ` · ${detail.data.operatorPhone}` : ''}
                </td>
              </tr>
              <tr>
                <th scope="row">Départ</th>
                <td>{formatDate(detail.data.startsAt)}</td>
              </tr>
              <tr>
                <th scope="row">Voyageurs</th>
                <td>
                  {detail.data.paxAdult} adulte(s), {detail.data.paxChild} enfant(s),{' '}
                  {detail.data.paxInfant} bébé(s)
                </td>
              </tr>
              <tr>
                <th scope="row">Montant</th>
                <td className="amount">
                  {money(detail.data.grossAmountCents)} (commission{' '}
                  {money(detail.data.commissionCents)})
                </td>
              </tr>
              <tr>
                <th scope="row">Bon</th>
                <td>
                  {detail.data.shortCode ?? '—'}
                  {detail.data.scannedAt ? ` · scanné le ${formatDate(detail.data.scannedAt)}` : ''}
                </td>
              </tr>
            </tbody>
          </table>

          {cancellable ? (
            <>
              <label htmlFor="cancel-reason">Motif de l’annulation (obligatoire)</label>
              <input
                id="cancel-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Réclamation client, erreur de saisie, service annulé par l’opérateur…"
              />
              <span className="actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={cancel.isPending || reason.trim().length < 4}
                  onClick={() => cancel.mutate({ bookingId: selectedId, reason })}
                >
                  Annuler et rembourser
                </button>
              </span>
            </>
          ) : (
            <p className="muted">Cette réservation n’est plus annulable depuis cet écran.</p>
          )}

          {cancel.isSuccess ? (
            <p className="verdict ok">
              Réservation annulée.{' '}
              {cancel.data.free ? 'Sans frais.' : `Remboursé : ${money(cancel.data.refundCents)}.`}
            </p>
          ) : null}

          {cancel.isError ? (
            <p role="alert" className="error">
              L’annulation a échoué.
            </p>
          ) : null}
        </div>
      ) : null}

      <UnscannedBookings />
    </section>
  );
}

interface UnscannedRow {
  bookingId: string;
  reference: string;
  startsAt: string;
  experienceTitle: string;
  operatorName: string;
  operatorPhone: string | null;
  customerName: string;
  pax: number;
}

/**
 * Paid bookings whose departure ended with nobody checked in.
 *
 * The payout follows the scan, so each of these is an operator who will not be
 * paid — or a traveller who never came — until somebody decides which. The
 * decision is taken after calling the operator, and its reason is required:
 * it is what the operator and the audit log will read later.
 */
function UnscannedBookings() {
  const queryClient = useQueryClient();
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const list = useQuery({
    queryKey: ['bookings', 'unscanned'],
    queryFn: () => api<UnscannedRow[]>('/admin/bookings/unscanned'),
  });

  const settle = useMutation({
    mutationFn: (input: { id: string; outcome: 'EXECUTED' | 'NO_SHOW'; reason: string }) =>
      api(`/admin/bookings/${input.id}/execution`, {
        method: 'POST',
        body: { outcome: input.outcome, reason: input.reason },
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['bookings', 'unscanned'] }),
  });

  return (
    <>
      <h3>Départs passés jamais pointés</h3>
      <p className="muted">
        Réservations payées dont le départ est terminé depuis plus de 48 h sans pointage.
        L’opérateur n’est pas réglé tant qu’elles ne sont pas tranchées : appelez-le, puis notez ce
        qui s’est passé.
      </p>

      {list.isPending ? <p role="status">Chargement…</p> : null}
      {list.data?.length === 0 ? <p>Aucune réservation en attente.</p> : null}

      <ul className="findings">
        {(list.data ?? []).map((row) => {
          const reason = reasons[row.bookingId] ?? '';
          const ready = reason.trim().length >= 10 && !settle.isPending;

          return (
            <li key={row.bookingId}>
              <strong>
                {row.reference} · {row.experienceTitle}
              </strong>
              <span className="muted">
                {row.startsAt.slice(0, 16).replace('T', ' ')} · {row.customerName} ×{row.pax}
              </span>
              <span className="muted">
                {row.operatorName}
                {row.operatorPhone ? ` · ${row.operatorPhone}` : ''}
              </span>

              <label htmlFor={`unscanned-${row.bookingId}`}>Ce que l’opérateur a confirmé</label>
              <input
                id={`unscanned-${row.bookingId}`}
                value={reason}
                minLength={10}
                onChange={(event) =>
                  setReasons((current) => ({ ...current, [row.bookingId]: event.target.value }))
                }
              />

              <span className="actions">
                <button
                  type="button"
                  disabled={!ready}
                  onClick={() => settle.mutate({ id: row.bookingId, outcome: 'EXECUTED', reason })}
                >
                  Prestation effectuée
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={!ready}
                  onClick={() => settle.mutate({ id: row.bookingId, outcome: 'NO_SHOW', reason })}
                >
                  Client absent
                </button>
              </span>
            </li>
          );
        })}
      </ul>

      {settle.isError ? (
        <p role="alert" className="error">
          La décision n’a pas pu être enregistrée.
        </p>
      ) : null}
    </>
  );
}
