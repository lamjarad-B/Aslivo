import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { money } from '@/lib/format';

/**
 * The pilot dashboard (EF-296) and the budget rule that sits beside it.
 *
 * Both on one screen because they answer one question together: where the
 * volume is, and what it cost to get. The marketing plan's discipline rule —
 * stop a channel above 34 MAD per booking, measured weekly — is not a report
 * anyone would run separately from the volumes it is judging.
 *
 * Spend is entered by hand, which is the honest answer: no advertising platform
 * is integrated, and a figure imported from nowhere would be a number this
 * screen presents as measured.
 */

interface Breakdown {
  label: string;
  bookings: number;
  grossCents: number;
  commissionCents: number;
}

interface Insights {
  from: string;
  to: string;
  totals: { bookings: number; grossCents: number; commissionCents: number; travellers: number };
  byCity: Breakdown[];
  byCategory: Breakdown[];
  byChannel: Breakdown[];
}

interface ChannelCost {
  channel: string;
  spendCents: number;
  bookings: number;
  costPerBookingCents: number | null;
  exceedsCeiling: boolean;
}

const CHANNELS = ['SEO', 'DIRECT', 'HOTEL', 'OPERATOR_LINK', 'PAID_ADS', 'SOCIAL'] as const;

function monthStart(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function InsightsPage() {
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);

  const insights = useQuery({
    queryKey: ['insights', from, to],
    queryFn: () => api<Insights>(`/admin/insights?from=${from}&to=${to}`),
  });

  const costs = useQuery({
    queryKey: ['cost-per-booking', from, to],
    queryFn: () => api<ChannelCost[]>(`/admin/marketing/cost-per-booking?from=${from}&to=${to}`),
  });

  return (
    <section>
      <h2>Pilotage</h2>

      <div className="actions">
        <span>
          <label htmlFor="from">Du</label>
          <input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </span>
        <span>
          <label htmlFor="to">Au</label>
          <input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </span>
      </div>

      {insights.isPending ? <p role="status">Chargement…</p> : null}

      {insights.data ? (
        <>
          <table>
            <tbody>
              <tr>
                <th scope="row">Réservations</th>
                <td className="amount">{insights.data.totals.bookings}</td>
              </tr>
              <tr>
                <th scope="row">Voyageurs</th>
                <td className="amount">{insights.data.totals.travellers}</td>
              </tr>
              <tr>
                <th scope="row">Volume d’affaires</th>
                <td className="amount">{money(insights.data.totals.grossCents)}</td>
              </tr>
              <tr>
                <th scope="row">Commission</th>
                <td className="amount">{money(insights.data.totals.commissionCents)}</td>
              </tr>
            </tbody>
          </table>

          <Breakdowns title="Par ville" rows={insights.data.byCity} />
          <Breakdowns title="Par catégorie" rows={insights.data.byCategory} />
          <Breakdowns title="Par canal" rows={insights.data.byChannel} />
        </>
      ) : null}

      <h3>Coût par réservation</h3>

      <p className="muted">
        Au-delà de 34 MAD par réservation, la règle du plan marketing est d’arrêter le canal. Un
        canal avec de la dépense et aucune réservation apparaît ici : c’est précisément celui que la
        règle existe pour attraper.
      </p>

      <ul className="findings">
        {(costs.data ?? []).map((cost) => (
          <li key={cost.channel}>
            <strong>{cost.channel}</strong>
            <span className="amount">
              {cost.costPerBookingCents === null ? '—' : money(cost.costPerBookingCents)}
            </span>
            <span className={cost.exceedsCeiling ? 'error' : 'muted'}>
              {money(cost.spendCents)} dépensés · {cost.bookings} réservation(s)
              {cost.exceedsCeiling ? ' · au-dessus du plafond' : ''}
            </span>
          </li>
        ))}
      </ul>

      <SpendForm />
    </section>
  );
}

function Breakdowns({ title, rows }: { title: string; rows: Breakdown[] }) {
  if (rows.length === 0) return null;

  return (
    <>
      <h3>{title}</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">&nbsp;</th>
            <th scope="col">Réservations</th>
            <th scope="col">Volume</th>
            <th scope="col">Commission</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <td>{row.label}</td>
              <td className="amount">{row.bookings}</td>
              <td className="amount">{money(row.grossCents)}</td>
              <td className="amount">{money(row.commissionCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function SpendForm() {
  const queryClient = useQueryClient();

  const record = useMutation({
    mutationFn: (form: FormData) =>
      api('/admin/marketing/spend', {
        method: 'POST',
        body: {
          channel: String(form.get('channel')),
          periodStart: String(form.get('periodStart')),
          periodEnd: String(form.get('periodEnd')),
          amountCents: Math.round(Number(form.get('amount')) * 100),
          ...(form.get('note') ? { note: String(form.get('note')) } : {}),
        },
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['cost-per-booking'] }),
  });

  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        record.mutate(new FormData(event.currentTarget));
      }}
    >
      <h3>Saisir une dépense</h3>

      <label htmlFor="channel">Canal</label>
      <select id="channel" name="channel" required>
        {CHANNELS.map((channel) => (
          <option key={channel} value={channel}>
            {channel}
          </option>
        ))}
      </select>

      <label htmlFor="periodStart">Début de période</label>
      <input id="periodStart" name="periodStart" type="date" required />

      <label htmlFor="periodEnd">Fin de période</label>
      <input id="periodEnd" name="periodEnd" type="date" required />

      <label htmlFor="amount">Montant (MAD)</label>
      <input id="amount" name="amount" type="number" min={0} step="0.01" required />

      <label htmlFor="note">Précision</label>
      <input id="note" name="note" />

      <button type="submit" disabled={record.isPending}>
        Enregistrer la dépense
      </button>

      {record.isSuccess ? <p className="verdict ok">Dépense enregistrée.</p> : null}

      {record.isError ? (
        <p role="alert" className="error">
          {record.error instanceof ApiRequestError
            ? record.error.detail.message
            : 'La dépense n’a pas pu être enregistrée.'}
        </p>
      ) : null}
    </form>
  );
}
