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
    <main className="desk">
      <header>
        <h1>Tableau de bord</h1>
      </header>

      <p>
        <label htmlFor="month">Mois</label>
        <input
          id="month"
          type="month"
          value={month}
          onChange={(event) => setMonth(event.target.value)}
        />
      </p>

      {dashboard.isLoading ? <p role="status">Chargement…</p> : null}

      {dashboard.isError ? (
        <p role="alert" className="error">
          Le tableau de bord n’a pas pu être chargé.
        </p>
      ) : null}

      {dashboard.data ? (
        <>
          <ul className="totals">
            <li>
              <span className="totals-value">{dashboard.data.bookings}</span>
              <span className="muted">réservations confirmées</span>
            </li>
            <li>
              <span className="totals-value">{dashboard.data.cancelled}</span>
              <span className="muted">annulées</span>
            </li>
            <li>
              <span className="totals-value">{money(dashboard.data.grossCents)}</span>
              <span className="muted">chiffre d’affaires</span>
            </li>
            <li>
              <span className="totals-value earned">{money(dashboard.data.commissionCents)}</span>
              <span className="muted">commission acquise</span>
            </li>
          </ul>

          <h2>Départs à venir</h2>

          {dashboard.data.upcoming.length === 0 ? (
            <p className="muted">Aucun départ à venir sur ce mois.</p>
          ) : (
            <ul className="results">
              {dashboard.data.upcoming.map((booking) => (
                <li key={booking.reference} className="result upcoming">
                  <span className="title">{booking.title}</span>
                  <span className="commission">{money(booking.hotel_commission_cents)}</span>
                  <span className="muted">{formatDate(booking.starts_at)}</span>
                  <span className="muted">
                    {booking.reference} · {booking.pax} pers.
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </main>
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
