import { canOperate } from '@/lib/api';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { dateTime, price } from '@/lib/format';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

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
      <PageHead
        title="Réservations"
        lead="Référence de commande, code de réservation, code court du bon, ou nom, téléphone, e-mail du client."
      />

      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          setSubmittedTerm(term);
          setSelectedId(null);
        }}
      >
        <div className="field grow">
          <label htmlFor="booking-search">Recherche</label>
          <input
            id="booking-search"
            type="search"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="ASL-2026-…, ATLAS-4F2, 6 chiffres, nom du client"
          />
        </div>
        <button type="submit" disabled={term.trim().length < 2}>
          Chercher
        </button>
      </form>

      {results.isFetching && !results.data ? <p role="status">Recherche…</p> : null}
      {results.isError ? (
        <p role="alert" className="error">
          La recherche n’a pas abouti.
        </p>
      ) : null}
      {results.data?.length === 0 ? (
        <p className="empty">Aucune réservation ne correspond.</p>
      ) : null}

      {results.data && results.data.length > 0 ? (
        <div className={selectedId && detail.data ? 'split open' : 'split'}>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Départ</th>
                  <th scope="col">Réservation</th>
                  <th scope="col">Client</th>
                  <th scope="col">Statut</th>
                  <th scope="col" className="amount foldable">
                    Montant
                  </th>
                  <th scope="col">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {results.data.map((row) => (
                  <tr
                    key={row.bookingId}
                    className={selectedId === row.bookingId ? 'selected' : undefined}
                  >
                    <td className="nowrap">{dateTime(row.startsAt)}</td>
                    <th scope="row">
                      <span className="cell-main">{row.experienceTitle}</span>
                      <span className="cell-sub">{row.operatorName}</span>
                    </th>
                    <td>
                      {row.customerName}
                      <span className="cell-sub nowrap">{row.bookingReference}</span>
                    </td>
                    <td>
                      <BookingStatus status={row.status} />
                    </td>
                    <td className="amount foldable">{price(row.grossAmountCents)}</td>
                    <td>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => {
                          cancel.reset();
                          setReason('');
                          setSelectedId(row.bookingId);
                        }}
                        aria-pressed={selectedId === row.bookingId}
                        aria-label={`Ouvrir ${row.bookingReference}`}
                      >
                        Ouvrir
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedId && detail.data ? (
            <div className="panel">
              <div className="queue-head">
                <h2>{detail.data.experienceTitle}</h2>
                <BookingStatus status={detail.data.status} />
              </div>

              <dl className="record">
                <dt>Commande</dt>
                <dd>{detail.data.orderReference}</dd>
                <dt>Départ</dt>
                <dd>{dateTime(detail.data.startsAt)}</dd>
                <dt>Client</dt>
                <dd>
                  {detail.data.customerName}
                  {detail.data.customerPhone ? (
                    <span className="cell-sub">{detail.data.customerPhone}</span>
                  ) : null}
                  {detail.data.customerEmail ? (
                    <span className="cell-sub">{detail.data.customerEmail}</span>
                  ) : null}
                </dd>
                <dt>Voyageurs</dt>
                <dd>
                  {detail.data.paxAdult} adulte(s), {detail.data.paxChild} enfant(s),{' '}
                  {detail.data.paxInfant} bébé(s)
                </dd>
                <dt>Opérateur</dt>
                <dd>
                  {detail.data.operatorName}
                  {detail.data.operatorPhone ? (
                    <span className="cell-sub">{detail.data.operatorPhone}</span>
                  ) : null}
                </dd>
                <dt>Montant</dt>
                <dd>
                  <strong>{price(detail.data.grossAmountCents)}</strong>
                  <span className="cell-sub">
                    dont commission {price(detail.data.commissionCents)}
                  </span>
                </dd>
                <dt>Bon</dt>
                <dd>
                  {detail.data.shortCode ?? '—'}
                  {detail.data.scannedAt ? (
                    <span className="cell-sub">scanné le {dateTime(detail.data.scannedAt)}</span>
                  ) : null}
                </dd>
              </dl>

              {cancellable && canOperate() ? (
                <>
                  <div className="field">
                    <label htmlFor="cancel-reason">Motif de l’annulation (obligatoire)</label>
                    <input
                      id="cancel-reason"
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="Réclamation, erreur de saisie…"
                    />
                  </div>
                  <button
                    type="button"
                    className="danger"
                    disabled={cancel.isPending || reason.trim().length < 4}
                    onClick={() => cancel.mutate({ bookingId: selectedId, reason })}
                  >
                    Annuler et rembourser
                  </button>
                </>
              ) : (
                <p className="muted">Cette réservation n’est plus annulable depuis cet écran.</p>
              )}

              {cancel.isSuccess && cancel.variables.bookingId === selectedId ? (
                <p className="notice ok">
                  Réservation annulée.{' '}
                  {cancel.data.free
                    ? 'Sans frais.'
                    : `Remboursé : ${price(cancel.data.refundCents)}.`}
                </p>
              ) : null}

              {cancel.isError && cancel.variables.bookingId === selectedId ? (
                <p role="alert" className="error">
                  L’annulation a échoué.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {canOperate() && <UnscannedBookings />}
    </section>
  );
}

/** Still going ahead, over, or called off — the three a searcher is sorting. */
function BookingStatus({ status }: { status: string }) {
  const off = status.startsWith('CANCELLED') || status === 'REFUNDED' || status === 'NO_SHOW';
  const tone = off ? 'status off' : status === 'PENDING' ? 'status' : 'status on';

  return <span className={tone}>{STATUS_LABEL[status] ?? status}</span>;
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
      <div className="section-head">
        <h2>Départs passés jamais pointés</h2>
        <p className="lead">
          Réservations payées dont le départ est terminé depuis plus de 48 h sans pointage.
          L’opérateur n’est pas réglé tant qu’elles ne sont pas tranchées : appelez-le, puis notez
          ce qui s’est passé.
        </p>
      </div>

      <ListState query={list} empty="Aucune réservation en attente." />

      <ul className="queue">
        {(list.data ?? []).map((row) => {
          const reason = reasons[row.bookingId] ?? '';
          const ready = reason.trim().length >= 10 && !settle.isPending;

          return (
            <li key={row.bookingId}>
              <div className="queue-head">
                <div>
                  <h3>{row.experienceTitle}</h3>
                  <p className="muted">
                    {row.customerName} ×{row.pax}, {dateTime(row.startsAt)}
                  </p>
                </div>
                <div>
                  <p>{row.operatorName}</p>
                  {row.operatorPhone ? (
                    <a href={`tel:${row.operatorPhone}`}>{row.operatorPhone}</a>
                  ) : null}
                </div>
                <p className="muted">{row.reference}</p>
              </div>

              <div className="decide">
                <div className="field">
                  <label htmlFor={`unscanned-${row.bookingId}`}>
                    Ce que l’opérateur a confirmé
                  </label>
                  <input
                    id={`unscanned-${row.bookingId}`}
                    value={reason}
                    minLength={10}
                    onChange={(event) =>
                      setReasons((current) => ({ ...current, [row.bookingId]: event.target.value }))
                    }
                  />
                </div>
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
              </div>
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
