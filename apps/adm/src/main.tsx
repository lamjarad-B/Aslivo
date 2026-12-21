import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
import { api, ApiRequestError, refreshSession, session } from '@/lib/api';
import { canOpen, ROLE_LABEL } from '@/lib/access';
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
 * It opens on the day's reconciliation, which is what costs most when nobody
 * looks.
 */

function ActionError() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    const report = (event: Event) => setMessage((event as CustomEvent<string>).detail);
    window.addEventListener('action-error', report);
    return () => window.removeEventListener('action-error', report);
  }, []);
  return message ? (
    <p role="alert" className="error">
      {message}{' '}
      <button type="button" onClick={() => setMessage('')}>
        Fermer
      </button>
    </p>
  ) : null;
}
const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: () =>
      window.dispatchEvent(
        new CustomEvent('action-error', {
          detail: 'Chargement impossible. Vérifiez la connexion et réessayez.',
        }),
      ),
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      if (!mutation.options.onError)
        window.dispatchEvent(
          new CustomEvent('action-error', {
            detail:
              error.name === 'ApiRequestError'
                ? error.message
                : 'Impossible d’enregistrer la demande. Réessayez.',
          }),
        );
    },
  }),
  defaultOptions: {
    queries: {
      // One retry for a network that dropped; none for a role that is refused,
      // which would only hold back the sentence that says so.
      retry: (failures, error) =>
        failures < 1 && !(error instanceof ApiRequestError && error.status === 403),
      refetchOnWindowFocus: true,
      staleTime: 30_000,
    },
  },
});

/**
 * Grouped by the job, not listed flat.
 *
 * Fifteen sections in one run is a list somebody rereads every time. The daily
 * ones come first — what costs most when nobody looks — and each role finds its
 * own work inside one or two groups.
 */
const GROUPS = [
  {
    label: 'Au quotidien',
    views: [
      { id: 'reconciliation', label: 'Réconciliation', render: () => <ReconciliationPage /> },
      { id: 'bookings', label: 'Réservations', render: () => <BookingsPage /> },
      { id: 'incidents', label: 'Incidents', render: () => <IncidentsPage /> },
      { id: 'disputes', label: 'Litiges', render: () => <DisputesPage /> },
    ],
  },
  {
    label: 'Argent',
    views: [
      { id: 'payouts', label: 'Règlements', render: () => <PayoutsPage /> },
      { id: 'promotions', label: 'Promotions', render: () => <PromotionsPage /> },
      { id: 'currencies', label: 'Devises', render: () => <CurrenciesPage /> },
    ],
  },
  {
    label: 'Réseau',
    views: [
      { id: 'operators', label: 'Opérateurs', render: () => <OperatorsPage /> },
      { id: 'compliance', label: 'Conformité', render: () => <CompliancePage /> },
      { id: 'hotels', label: 'Établissements', render: () => <HotelsPage /> },
    ],
  },
  {
    label: 'Catalogue',
    views: [
      { id: 'catalog', label: 'Revue catalogue', render: () => <CatalogReviewPage /> },
      { id: 'reviews', label: 'Avis', render: () => <ReviewsPage /> },
      { id: 'editorial', label: 'Éditorial', render: () => <EditorialPage /> },
    ],
  },
  {
    label: 'Suivi',
    views: [
      { id: 'insights', label: 'Pilotage', render: () => <InsightsPage /> },
      { id: 'audit', label: 'Audit', render: () => <AuditPage /> },
    ],
  },
] as const;

type ViewId = (typeof GROUPS)[number]['views'][number]['id'];

function App() {
  useEffect(() => {
    const expire = () => {
      queryClient.clear();
      window.dispatchEvent(
        new CustomEvent('action-error', { detail: 'Session expirée. Reconnectez-vous.' }),
      );
      setRole('');
      setView(null);
      setState('out');
    };
    window.addEventListener('session-expired', expire);
    return () => window.removeEventListener('session-expired', expire);
  }, []);
  /**
   * Three states, not two.
   *
   * The access token lives in memory only, so a reload starts without one
   * whether or not a session exists. Deciding from the token alone would send
   * somebody back through a password and a six-digit code on every refresh.
   */
  const [state, setState] = useState<'checking' | 'out' | 'in'>('checking');
  const [role, setRole] = useState('');
  const [view, setView] = useState<ViewId | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    void (async () => {
      if (!(await refreshSession())) {
        setState('out');
        return;
      }

      // The renewed token says who may do what, but only to the API. Asked
      // before the menu is drawn, because the menu depends on it.
      try {
        const me = await api<{ role?: string }>('/auth/me');
        setRole(me.role ?? '');
        setState('in');
      } catch {
        setState('out');
      }
    })();
  }, []);

  if (state === 'checking') {
    return (
      <main className="page">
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

  // Only what this role can open. A section that answers "refused" is not a
  // choice, and the first one left is where each job actually starts.
  const groups = GROUPS.map((group) => ({
    label: group.label,
    views: group.views.filter((entry) => canOpen(role, entry.id)),
  })).filter((group) => group.views.length > 0);

  const views = groups.flatMap((group) => group.views);
  const current = views.find((entry) => entry.id === view) ?? views[0];

  function open(id: ViewId) {
    setView(id);
    setMenuOpen(false);
    // The sections share one document, so the next one would otherwise open
    // wherever the last was left.
    window.scrollTo(0, 0);
  }

  return (
    <div className="app app-side">
      {/* WCAG 2.4.1: the first focusable thing, before the whole section list. */}
      <a href="#contenu" className="skip-link">
        Aller au contenu
      </a>

      <header className="chrome">
        <div className="chrome-bar">
          <div>
            <Lockup />
            <p className="chrome-title">Back-office</p>
          </div>
          <button
            type="button"
            className="quiet chrome-menu"
            aria-expanded={menuOpen}
            aria-controls="sections"
            onClick={() => setMenuOpen((current) => !current)}
          >
            Menu
          </button>
        </div>

        <div id="sections" className={menuOpen ? 'chrome-body open' : 'chrome-body'}>
          <nav className="chrome-nav" aria-label="Sections">
            {groups.map((group, index) => (
              <div key={group.label} className="chrome-group">
                <p className="chrome-label" id={`group-${index}`}>
                  {group.label}
                </p>
                <ul aria-labelledby={`group-${index}`}>
                  {group.views.map((entry) => (
                    <li key={entry.id}>
                      <button
                        type="button"
                        className="nav-link"
                        onClick={() => open(entry.id)}
                        // WCAG 2.4.8: a list where nothing says which section is
                        // open announces identical choices to a screen reader.
                        aria-current={entry.id === current?.id ? 'page' : undefined}
                      >
                        {entry.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>

          <div className="chrome-foot">
            {role ? <span>{ROLE_LABEL[role] ?? role}</span> : null}
            <button
              type="button"
              className="quiet"
              onClick={() => {
                void session.end();
                // The next person to sign in on this machine may hold another
                // role: nothing this one opened or loaded is theirs to see.
                queryClient.clear();
                setRole('');
                setView(null);
                setMenuOpen(false);
                setState('out');
              }}
            >
              Fermer la session
            </button>
          </div>
        </div>
      </header>

      <main id="contenu" className="page">
        {current ? (
          current.render()
        ) : (
          <p className="notice">Aucune section n’est ouverte à votre rôle.</p>
        )}
      </main>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Root element missing');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ActionError />
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
