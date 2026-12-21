import { useQuery } from '@tanstack/react-query';
import { useTranslate, type TranslationKey } from '@/lib/i18n';
import { fetchInvoices, fetchPayouts } from '@/lib/account-api';

/**
 * What the operator has been paid, and the invoices behind it (EF-207, EF-208).
 *
 * Both on one screen rather than two: an operator checking a payout is
 * checking it against something, and sending them to a second tab to find the
 * invoice is how a question becomes a support call.
 */
export function PayoutsPage() {
  const t = useTranslate();

  const payouts = useQuery({ queryKey: ['payouts'], queryFn: fetchPayouts });
  const invoices = useQuery({ queryKey: ['invoices'], queryFn: fetchInvoices });

  return (
    <section>
      <header className="page-head">
        <h1>{t('payouts.title')}</h1>
      </header>

      {payouts.isLoading ? <p className="muted">{t('common.loading')}</p> : null}
      {payouts.data?.length === 0 ? <p className="empty">{t('payouts.none')}</p> : null}

      {payouts.data && payouts.data.length > 0 ? (
        <ul className="rows">
          {payouts.data.map((payout) => (
            <li key={payout.id}>
              <div>
                <span className="cell-main">
                  {payout.periodStart} → {payout.periodEnd}
                </span>
                <span className="cell-sub">
                  {t('payouts.gross')} {mad(payout.grossCents)}, {t('payouts.commission')}{' '}
                  {mad(payout.commissionCents)}
                </span>
              </div>
              <span className="status">
                {t(`payouts.status.${payout.status}` as TranslationKey)}
              </span>
              <span className="row-amount">{mad(payout.netCents)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <h2>{t('payouts.invoices')}</h2>

      {invoices.data?.length === 0 ? <p className="empty">{t('payouts.invoicesNone')}</p> : null}

      {invoices.data && invoices.data.length > 0 ? (
        <ul className="rows">
          {invoices.data.map((invoice) => (
            <li key={invoice.id}>
              <div>
                <span className="cell-main">{invoice.number}</span>
                <span className="cell-sub">
                  {invoice.bookingReference}, {t('payouts.invoiceDate')}{' '}
                  {invoice.issuedAt.slice(0, 10)}
                </span>
              </div>
              <span className="row-amount">{mad(invoice.amountCents)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function mad(cents: number): string {
  return `${(cents / 100).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} MAD`;
}
