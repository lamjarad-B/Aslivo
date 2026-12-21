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
        <div>
          <label htmlFor="month">{t('dashboard.month')}</label>
          <input
            id="month"
            type="month"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          />
        </div>
      </header>

      {dashboard.isLoading ? <p className="muted">{t('common.loading')}</p> : null}

      {dashboard.data ? (
        <>
          <dl className="stats">
            <div>
              <dt>{t('dashboard.revenue')}</dt>
              <dd className="earned">
                {(dashboard.data.revenueCents / 100).toLocaleString('fr-FR', {
                  maximumFractionDigits: 0,
                })}{' '}
                MAD
              </dd>
            </div>
            <div>
              <dt>{t('dashboard.bookings')}</dt>
              <dd>{dashboard.data.bookings}</dd>
            </div>
            <div>
              <dt>{t('dashboard.travellers')}</dt>
              <dd>{dashboard.data.travellers}</dd>
            </div>
            <div>
              <dt>{t('dashboard.cancelled')}</dt>
              <dd>{dashboard.data.cancelled}</dd>
            </div>
          </dl>

          <dl className="panel record">
            <dt>{t('dashboard.fillRate')}</dt>
            <dd>
              {dashboard.data.fillRatePct === null ? (
                <span className="muted">{t('dashboard.fillRateNone')}</span>
              ) : (
                <>
                  <strong>{dashboard.data.fillRatePct} %</strong>
                  {/*
                    Shown beside the rate, never as a computed "+25 %". The
                    baseline is what the operator declared about themselves at
                    signup; presenting a derived improvement figure as measured
                    would dress up a self-report as evidence.
                  */}
                  {dashboard.data.baselineFillRatePct === null ? null : (
                    <span className="cell-sub">
                      {t('dashboard.baseline')} {dashboard.data.baselineFillRatePct} %
                    </span>
                  )}
                </>
              )}
            </dd>
            <dt>{t('dashboard.rating')}</dt>
            <dd>
              {dashboard.data.ratingAverage === null ? (
                <span className="muted">{t('dashboard.ratingNone')}</span>
              ) : (
                <strong>{dashboard.data.ratingAverage.toFixed(1)} / 5</strong>
              )}
            </dd>
          </dl>
        </>
      ) : null}
    </section>
  );
}
