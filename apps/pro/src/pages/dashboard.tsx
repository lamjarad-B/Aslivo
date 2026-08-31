import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslate } from '@/lib/i18n';
import { fetchDashboard } from '@/lib/account-api';

/**
 * The operator's month (EF-203).
 *
 * Four figures and two rates, because an operator opens this between departures
 * rather than sitting down to it. Revenue is what reaches them — the
 * `operator_amount_cents` after commission — not gross: a headline built on
 * gross reads as a bigger number than any payout will ever be, and an operator
 * who notices that once stops trusting the rest of the screen.
 */
export function DashboardPage() {
  const t = useTranslate();
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));

  const dashboard = useQuery({
    queryKey: ['dashboard', month],
    queryFn: () => fetchDashboard(month),
  });

  return (
    <section>
      <header className="page-head">
        <h1>{t('dashboard.title')}</h1>
      </header>

      <label htmlFor="month">{t('dashboard.month')}</label>
      <input
        id="month"
        type="month"
        value={month}
        onChange={(event) => setMonth(event.target.value)}
      />

      {dashboard.isLoading ? <p className="muted">{t('common.loading')}</p> : null}

      {dashboard.data ? (
        <>
          <ul className="totals">
            <li>
              <span className="muted">{t('dashboard.bookings')}</span>
              <span className="totals-value">{dashboard.data.bookings}</span>
            </li>
            <li>
              <span className="muted">{t('dashboard.travellers')}</span>
              <span className="totals-value">{dashboard.data.travellers}</span>
            </li>
            <li>
              <span className="muted">{t('dashboard.revenue')}</span>
              <span className="totals-value earned">
                {(dashboard.data.revenueCents / 100).toLocaleString('fr-FR', {
                  maximumFractionDigits: 0,
                })}{' '}
                MAD
              </span>
            </li>
            <li>
              <span className="muted">{t('dashboard.cancelled')}</span>
              <span className="totals-value">{dashboard.data.cancelled}</span>
            </li>
          </ul>

          <p>
            <strong>{t('dashboard.fillRate')}</strong>{' '}
            {dashboard.data.fillRatePct === null ? (
              <span className="muted">{t('dashboard.fillRateNone')}</span>
            ) : (
              <>
                {dashboard.data.fillRatePct} %
                {/*
                  Shown beside the rate, never as a computed "+25 %". The
                  baseline is what the operator declared about themselves at
                  signup; presenting a derived improvement figure as measured
                  would dress up a self-report as evidence.
                */}
                {dashboard.data.baselineFillRatePct === null ? null : (
                  <span className="muted">
                    {' '}
                    — {t('dashboard.baseline')} {dashboard.data.baselineFillRatePct} %
                  </span>
                )}
              </>
            )}
          </p>

          <p>
            <strong>{t('dashboard.rating')}</strong>{' '}
            {dashboard.data.ratingAverage === null ? (
              <span className="muted">{t('dashboard.ratingNone')}</span>
            ) : (
              <>{dashboard.data.ratingAverage.toFixed(1)} / 5</>
            )}
          </p>
        </>
      ) : null}
    </section>
  );
}
