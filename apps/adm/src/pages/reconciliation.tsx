import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { money } from '@/lib/format';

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
  ledgerSaleCents: 'Registre — ventes',
  ledgerCommissionCents: 'Registre — commission',
  ledgerRebateCents: 'Registre — rétrocessions',
  ledgerRefundCents: 'Registre — remboursements',
  ledgerCashOffsetCents: 'Registre — compensation espèces',
  collectedOnlineCents: 'Encaissé en ligne',
  collectedCashCents: 'Encaissé en espèces',
  collectedFolioCents: 'Porté sur note',
};

export function ReconciliationPage() {
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10));

  const result = useQuery({
    queryKey: ['reconciliation', day],
    queryFn: () => api<Reconciliation>(`/admin/reconciliation?day=${day}`),
  });

  return (
    <section>
      <h2>Réconciliation</h2>

      <p>
        <label htmlFor="day">Journée</label>
        <input id="day" type="date" value={day} onChange={(event) => setDay(event.target.value)} />
      </p>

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
          <p role="status" className={result.data.balanced ? 'verdict ok' : 'verdict error'}>
            {result.data.balanced
              ? 'Journée équilibrée — aucun écart.'
              : `${result.data.discrepancies.length} écart(s) à instruire.`}
          </p>

          {result.data.discrepancies.length > 0 ? (
            <ul className="findings">
              {result.data.discrepancies.map((discrepancy) => (
                <li key={discrepancy.kind}>
                  <strong>{MEANING[discrepancy.kind] ?? discrepancy.kind}</strong>
                  <span className="amount">{money(discrepancy.deltaCents)}</span>
                  <span className="muted">{discrepancy.detail}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <h3>Totaux de la journée</h3>
          <table>
            <tbody>
              {Object.entries(result.data.totals).map(([key, value]) => (
                <tr key={key}>
                  <th scope="row">{LABEL[key] ?? key}</th>
                  <td className="amount">{money(value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </section>
  );
}
