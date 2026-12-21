import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchDashboard } from '@/lib/establishment-api';

/**
 * The establishment's own month (EF-237).
 *
 * Read from the bookings, not the ledger — an establishment wants to see
 * their own month, and the ledger is the platform's view of it. The two are
 * reconciled daily by the back office, which is where a disagreement belongs,
 * not on a hotelier's screen.
 */

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function DashboardPage() {
  const [month, setMonth] = useState(currentMonth());

  const dashboard = useQuery({
    queryKey: ['dashboard', month],
    queryFn: () => fetchDashboard(month),
  });

  return (
    <section>
      <header className="page-head">
        <h1>Tableau de bord</h1>
        <div>
          <label htmlFor="month">Mois</label>
          <input
            id="month"
            type="month"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          />
        </div>
      </header>

      {dashboard.isLoading ? <p role="status">Chargement…</p> : null}

      {dashboard.isError ? (
        <p role="alert" className="error">
          Le tableau de bord n’a pas pu être chargé.
        </p>
      ) : null}

      {dashboard.data ? (
        <>
          <dl className="stats">
            <div>
              <dt>Commission acquise</dt>
              <dd className="earned">{money(dashboard.data.commissionCents)}</dd>
            </div>
            <div>
              <dt>Chiffre d’affaires</dt>
              <dd>{money(dashboard.data.grossCents)}</dd>
            </div>
            <div>
              <dt>Réservations confirmées</dt>
              <dd>{dashboard.data.bookings}</dd>
            </div>
            <div>
              <dt>Annulées</dt>
              <dd>{dashboard.data.cancelled}</dd>
            </div>
          </dl>

          <h2>Départs à venir</h2>

          {dashboard.data.upcoming.length === 0 ? (
            <p className="empty">Aucun départ à venir sur ce mois.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Départ</th>
                    <th scope="col">Expérience</th>
                    <th scope="col" className="amount">
                      Personnes
                    </th>
                    <th scope="col" className="amount">
                      Commission
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {dashboard.data.upcoming.map((booking) => (
                    <tr key={booking.reference}>
                      <td className="nowrap">{formatDate(booking.starts_at)}</td>
                      <th scope="row">
                        <span className="cell-main">{booking.title}</span>
                        <span className="cell-sub">{booking.reference}</span>
                      </th>
                      <td className="amount">{booking.pax}</td>
                      <td className="amount commission">{money(booking.hotel_commission_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}

function money(cents: number): string {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'MAD',
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Casablanca',
  }).format(new Date(iso));
}
