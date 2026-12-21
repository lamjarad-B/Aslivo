import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { money, price } from '@/lib/format';
import { PageHead } from '@/components/page-head';

/**
 * The day, reconciled three ways.
 *
 * Acceptance criterion 9. The ledger is append-only, so an error written today
 * cannot be corrected tomorrow — only offset by a further entry somebody must
 * first notice is needed. This screen is what makes anybody notice.
 *
 * The three views are produced independently and compared; a disagreement
 * between any two is a defect to investigate, never a number to adjust. So the
 * interface shows the discrepancies first and in full, and the totals
 * underneath as context rather than as the headline.
 */

interface Discrepancy {
  kind: string;
  deltaCents: number;
  detail: string;
}

interface Reconciliation {
  day: string;
  balanced: boolean;
  discrepancies: Discrepancy[];
  totals: Record<string, number>;
}

/** What each discrepancy actually means, in the words of somebody chasing it. */
const MEANING: Record<string, string> = {
  SALES_VS_LEDGER: 'Les réservations et le registre ne disent pas la même chose.',
  COMMISSION_MISMATCH: 'La commission enregistrée diffère de celle du registre.',
  SPLIT_DOES_NOT_BALANCE: 'Part opérateur + commission ≠ montant brut.',
  COLLECTED_VS_SALES: 'Ce qui est entré ne correspond pas à ce qui a été vendu.',
  CASH_NOT_OFFSET: 'Des espèces encaissées sur place que personne n’a débitées.',
};

const LABEL: Record<string, string> = {
  bookingsGrossCents: 'Brut vendu',
  bookingsCommissionCents: 'Commission',
  bookingsHotelCommissionCents: 'Rétrocession hôtelière',
  bookingsOperatorCents: 'Part opérateur',
  bookingsDiscountCents: 'Remises',
  ledgerSaleCents: 'Ventes',
  ledgerCommissionCents: 'Commission',
  ledgerRebateCents: 'Rétrocessions',
  ledgerRefundCents: 'Remboursements',
  ledgerCashOffsetCents: 'Compensation espèces',
  collectedOnlineCents: 'En ligne',
  collectedCashCents: 'En espèces',
  collectedFolioCents: 'Porté sur note d’hôtel',
};

export function ReconciliationPage() {
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10));

  const result = useQuery({
    queryKey: ['reconciliation', day],
    queryFn: () => api<Reconciliation>(`/admin/reconciliation?day=${day}`),
  });

  return (
    <section>
      <PageHead
        title="Réconciliation"
        lead="Réservations, registre et encaissements, calculés séparément puis comparés. Un écart s’instruit, il ne s’ajuste pas."
      />

      <div className="toolbar">
        <div className="field">
          <label htmlFor="day">Journée</label>
          <input
            id="day"
            type="date"
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </div>
      </div>

      {result.isPending ? <p role="status">Calcul…</p> : null}
      {result.isError ? (
        <p role="alert" className="error">
          La réconciliation n’a pas pu être calculée.
        </p>
      ) : null}

      {result.data ? (
        <>
          {/*
            The verdict first, and stated in words rather than by colour alone
            (WCAG 1.4.1). A balanced day is the case nobody should have to read
            twice; an unbalanced one has to be impossible to skim past.
          */}
          <p role="status" className={result.data.balanced ? 'notice ok' : 'notice alert'}>
            {result.data.balanced
              ? 'Journée équilibrée, aucun écart.'
              : `${result.data.discrepancies.length} écart(s) à instruire.`}
          </p>

          {result.data.discrepancies.length > 0 ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Écart constaté</th>
                    <th scope="col" className="amount">
                      Différence
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {result.data.discrepancies.map((discrepancy) => (
                    <tr key={discrepancy.kind}>
                      <th scope="row">
                        <span className="cell-main">
                          {MEANING[discrepancy.kind] ?? discrepancy.kind}
                        </span>
                        <span className="cell-sub">{discrepancy.detail}</span>
                      </th>
                      <td className="amount">{money(discrepancy.deltaCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <h2>Totaux de la journée</h2>
          {/*
            One table per source, side by side: the whole point of the screen is
            that these three were computed apart, and reading across them is how
            somebody sees which one is out.
          */}
          <div className="columns three">
            {sources(result.data.totals).map((source) => (
              <div key={source.title} className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{source.title}</th>
                      <th scope="col" className="amount">
                        Montant
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {source.rows.map(([key, value]) => (
                      <tr key={key}>
                        <th scope="row">{LABEL[key] ?? key}</th>
                        <td className="amount">{price(value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}

const SOURCES = [
  { title: 'Réservations', prefix: 'bookings' },
  { title: 'Registre', prefix: 'ledger' },
  { title: 'Encaissements', prefix: 'collected' },
];

/**
 * The totals, under the source each one came from.
 *
 * A key no prefix claims still gets a table of its own: a figure added to the
 * API and dropped here silently is the one kind of gap this page exists to show.
 */
function sources(totals: Record<string, number>): { title: string; rows: [string, number][] }[] {
  const entries = Object.entries(totals);
  const known = SOURCES.map(({ title, prefix }) => ({
    title,
    rows: entries.filter(([key]) => key.startsWith(prefix)),
  }));
  const other = entries.filter(([key]) => !SOURCES.some(({ prefix }) => key.startsWith(prefix)));

  return [...known, { title: 'Autres', rows: other }].filter((source) => source.rows.length > 0);
}
