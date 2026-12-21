import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { price } from '@/lib/format';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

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

/** Where the booking was made. */
const SALE_LABEL: Record<string, string> = {
  WEB: 'Site voyageur',
  CONCIERGE: 'Comptoir d’hôtel',
  WIDGET: 'Widget',
  ADMIN: 'Back-office',
  API: 'API',
  KIOSK: 'Borne',
};

/** What brought the traveller there: the channels money is spent on. */
const CHANNEL_LABEL: Record<string, string> = {
  SEO: 'Référencement naturel',
  DIRECT: 'Accès direct',
  HOTEL: 'Établissements',
  OPERATOR_LINK: 'Lien opérateur',
  PAID_ADS: 'Publicité payante',
  SOCIAL: 'Réseaux sociaux',
};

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
      <PageHead title="Pilotage" lead="Où se fait le volume, et ce qu’il a coûté de l’obtenir." />

      <div className="toolbar">
        <div className="field">
          <label htmlFor="from">Du</label>
          <input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="to">Au</label>
          <input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>

      {insights.isPending ? <p role="status">Chargement…</p> : null}
      {insights.isError ? (
        <p role="alert" className="error">
          {insights.error instanceof ApiRequestError && insights.error.status === 403
            ? 'Votre rôle ne donne pas accès à cette section.'
            : 'Les volumes n’ont pas pu être chargés.'}
        </p>
      ) : null}

      {insights.data ? (
        <>
          <dl className="stats">
            <div>
              <dt>Réservations</dt>
              <dd>{insights.data.totals.bookings}</dd>
            </div>
            <div>
              <dt>Voyageurs</dt>
              <dd>{insights.data.totals.travellers}</dd>
            </div>
            <div>
              <dt>Volume d’affaires</dt>
              <dd>{price(insights.data.totals.grossCents)}</dd>
            </div>
            <div>
              <dt>Commission</dt>
              <dd>{price(insights.data.totals.commissionCents)}</dd>
            </div>
          </dl>

          <div className="columns">
            <Breakdowns title="Par ville" rows={insights.data.byCity} />
            <Breakdowns title="Par catégorie" rows={insights.data.byCategory} />
            <Breakdowns title="Par canal" rows={insights.data.byChannel} label={SALE_LABEL} />
          </div>
        </>
      ) : null}

      <div className="section-head">
        <h2>Coût par réservation</h2>
        <p className="lead">
          Au-delà de 34 MAD par réservation, la règle du plan marketing est d’arrêter le canal. Un
          canal avec de la dépense et aucune réservation apparaît ici : c’est précisément celui que
          la règle existe pour attraper.
        </p>
      </div>

      <ListState query={costs} empty="Aucune dépense saisie sur cette période." />

      {costs.data && costs.data.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Canal</th>
                <th scope="col">Règle des 34 MAD</th>
                <th scope="col" className="amount">
                  Dépensé
                </th>
                <th scope="col" className="amount">
                  Réservations
                </th>
                <th scope="col" className="amount">
                  Coût par réservation
                </th>
              </tr>
            </thead>
            <tbody>
              {costs.data.map((cost) => (
                <tr key={cost.channel}>
                  <th scope="row" className="strong">
                    {CHANNEL_LABEL[cost.channel] ?? cost.channel}
                  </th>
                  <td>
                    {cost.exceedsCeiling ? (
                      <span className="status due">Au-dessus du plafond</span>
                    ) : (
                      <span className="status on">Respectée</span>
                    )}
                  </td>
                  <td className="amount">{price(cost.spendCents)}</td>
                  <td className="amount">{cost.bookings}</td>
                  <td className="amount">
                    {cost.costPerBookingCents === null ? '—' : price(cost.costPerBookingCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <SpendForm />
    </section>
  );
}

function Breakdowns({
  title,
  rows,
  label = {},
}: {
  title: string;
  rows: Breakdown[];
  label?: Record<string, string>;
}) {
  if (rows.length === 0) return null;

  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">{title}</th>
            <th scope="col" className="amount">
              Réservations
            </th>
            <th scope="col" className="amount">
              Volume
            </th>
            <th scope="col" className="amount">
              Commission
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{label[row.label] ?? row.label}</th>
              <td className="amount">{row.bookings}</td>
              <td className="amount">{price(row.grossCents)}</td>
              <td className="amount">{price(row.commissionCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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

      <div className="form-grid">
        <div>
          <label htmlFor="channel">Canal</label>
          <select id="channel" name="channel" required>
            {CHANNELS.map((channel) => (
              <option key={channel} value={channel}>
                {CHANNEL_LABEL[channel]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="periodStart">Début de période</label>
          <input id="periodStart" name="periodStart" type="date" required />
        </div>

        <div>
          <label htmlFor="periodEnd">Fin de période</label>
          <input id="periodEnd" name="periodEnd" type="date" required />
        </div>

        <div>
          <label htmlFor="amount">Montant (MAD)</label>
          <input id="amount" name="amount" type="number" min={0} step="0.01" required />
        </div>

        <div className="wide">
          <label htmlFor="note">Précision (facultatif)</label>
          <input id="note" name="note" />
        </div>
      </div>

      <button type="submit" disabled={record.isPending}>
        Enregistrer la dépense
      </button>

      {record.isSuccess ? <p className="notice ok">Dépense enregistrée.</p> : null}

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
