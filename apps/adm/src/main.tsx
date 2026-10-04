import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SignInPage } from '@/pages/sign-in';
import { ReconciliationPage } from '@/pages/reconciliation';
import { CatalogReviewPage } from '@/pages/catalog-review';
import { CompliancePage } from '@/pages/compliance';
import { DisputesPage } from '@/pages/disputes';
import { IncidentsPage } from '@/pages/incidents';
import { BookingsPage } from '@/pages/bookings';
import { PayoutsPage } from '@/pages/payouts';
import { HotelsPage } from '@/pages/hotels';
import { OperatorsPage } from '@/pages/operators';
import { ReviewsPage } from '@/pages/reviews';
import { PromotionsPage } from '@/pages/promotions';
import { EditorialPage } from '@/pages/editorial';
import { CurrenciesPage } from '@/pages/currencies';
import { InsightsPage } from '@/pages/insights';
import { AuditPage } from '@/pages/audit';
import { refreshSession, session } from '@/lib/api';
import './styles.css';
import { Lockup } from './brand';

/**
 * The back office.
 *
 * The fourth bundle, and the one with the most dangerous powers: these routes
 * refund payments, unpublish operators and read customer data. A separate
 * origin from the three others is what keeps a session that can do all of that
 * out of reach of any page a guest, a traveller or an operator can open.
 *
 * The views are ordered by what costs most when nobody looks: the day's
 * reconciliation, then the two screens that move money on a person's own
 * action — a support cancellation, a payout batch — then the catalogue queue
 * that gates publication, then compliance, establishments and the disputes
 * holding operators' money.
 */

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: true,
      staleTime: 30_000,
    },
  },
});

const VIEWS = [
  { id: 'reconciliation', label: 'Réconciliation', render: () => <ReconciliationPage /> },
  { id: 'insights', label: 'Pilotage', render: () => <InsightsPage /> },
  { id: 'bookings', label: 'Réservations', render: () => <BookingsPage /> },
  { id: 'payouts', label: 'Règlements', render: () => <PayoutsPage /> },
  { id: 'operators', label: 'Opérateurs', render: () => <OperatorsPage /> },
  { id: 'catalog', label: 'Revue catalogue', render: () => <CatalogReviewPage /> },
  { id: 'reviews', label: 'Avis', render: () => <ReviewsPage /> },
  { id: 'compliance', label: 'Conformité', render: () => <CompliancePage /> },
  { id: 'hotels', label: 'Établissements', render: () => <HotelsPage /> },
  { id: 'promotions', label: 'Promotions', render: () => <PromotionsPage /> },
  { id: 'editorial', label: 'Éditorial', render: () => <EditorialPage /> },
  { id: 'currencies', label: 'Devises', render: () => <CurrenciesPage /> },
  { id: 'disputes', label: 'Litiges', render: () => <DisputesPage /> },
  { id: 'incidents', label: 'Incidents', render: () => <IncidentsPage /> },
  { id: 'audit', label: 'Audit', render: () => <AuditPage /> },
] as const;

type ViewId = (typeof VIEWS)[number]['id'];

function App() {
  /**
   * Three states, not two.
   *
   * The access token lives in memory only, so a reload starts without one
   * whether or not a session exists. Deciding from the token alone would send
   * somebody back through a password and a six-digit code on every refresh.
   */
  const [state, setState] = useState<'checking' | 'out' | 'in'>('checking');
  const [role, setRole] = useState('');
  const [view, setView] = useState<ViewId>('reconciliation');

  useEffect(() => {
    void (async () => {
      setState((await refreshSession()) ? 'in' : 'out');
    })();
  }, []);

  if (state === 'checking') {
    return (
      <main className="shell narrow">
        <p role="status">Ouverture de la session…</p>
      </main>
    );
  }

  if (state === 'out') {
    return (
      <SignInPage
        onSignedIn={(signedInRole) => {
          setRole(signedInRole);
          setState('in');
        }}
      />
    );
  }

  const current = VIEWS.find((entry) => entry.id === view) ?? VIEWS[0];

  return (
    <>
      {/* WCAG 2.4.1: the first focusable thing, before the whole tab list. */}
      <a href="#contenu" className="skip-link">
        Aller au contenu
      </a>

      <div className="shell">
        <header>
          <Lockup />
          <h1>Back-office</h1>
          <span className="muted">{role}</span>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              void session.end();
              setState('out');
            }}
          >
            Fermer la session
          </button>
        </header>

        <nav aria-label="Sections">
          <ul className="tabs">
            {VIEWS.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => setView(entry.id)}
                  // WCAG 2.4.8: a tab list where nothing says which tab is open
                  // announces four identical choices to a screen reader.
                  aria-current={entry.id === view ? 'page' : undefined}
                >
                  {entry.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <main id="contenu">{current.render()}</main>
      </div>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Root element missing');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
