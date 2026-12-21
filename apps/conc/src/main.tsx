import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { DeskLoginPage } from '@/pages/desk-login';
import { DeskPage } from '@/pages/desk';
import { DashboardPage } from '@/pages/dashboard';
import { SelectionPage } from '@/pages/selection';
import { WidgetSettingsPage } from '@/pages/widget-settings';
import { PrearrivalPage } from '@/pages/prearrival';
import { refreshSession, session } from '@/lib/api';
import './styles.css';
import { Lockup } from './brand';

/**
 * The concierge desk, and the establishment's own back office (Phase 18).
 *
 * A separate bundle from the operator space and the traveller site, for the
 * same reason those are separate from each other: a receptionist's session must
 * never be reachable from a page a guest can open.
 *
 * The desk itself (`/`) is still built for one specific machine — a terminal
 * or tablet behind a counter — and its own content is unchanged: every screen
 * there is either the search or one booking, with the same number of taps as
 * before. What sits above it now is a thin nav strip,
 * there only because the three screens behind it — the establishment's own
 * dashboard, house selection and widget settings — need *some* way to be
 * reached, and a receptionist mid-booking can simply not look at it.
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
      // One retry, not five. A receptionist with a guest waiting needs to be
      // told the network is down, not watch a spinner for half a minute.
      retry: 1,
      // A desk terminal sits idle between guests. Refetching when it comes back
      // into focus is what stops somebody selling a departure that filled while
      // the screen was asleep.
      refetchOnWindowFocus: true,
      staleTime: 30_000,
    },
  },
});

function App() {
  useEffect(() => {
    const expire = () => {
      queryClient.clear();
      window.dispatchEvent(
        new CustomEvent('action-error', { detail: 'Session expirée. Reconnectez-vous.' }),
      );
      setHotelName('');
      setState('out');
    };
    window.addEventListener('session-expired', expire);
    return () => window.removeEventListener('session-expired', expire);
  }, []);
  /**
   * Three states, not two.
   *
   * The access token lives in memory only, so a reload always starts without
   * one whether or not a session exists. Deciding from the token alone would
   * drop a receptionist back at the PIN pad every time the terminal reloads —
   * which, on a machine that stays open all day, is exactly when it is least
   * welcome. The refresh cookie is what actually says whether a session exists.
   */
  const [state, setState] = useState<'checking' | 'out' | 'in'>('checking');
  const [hotelName, setHotelName] = useState('');

  useEffect(() => {
    void (async () => {
      setState((await refreshSession()) ? 'in' : 'out');
    })();
  }, []);

  if (state === 'checking') {
    return (
      <main className="page">
        <p role="status">Ouverture du comptoir…</p>
      </main>
    );
  }

  return (
    <BrowserRouter>
      {state === 'out' ? (
        <DeskLoginPage
          onSignedIn={(name) => {
            setHotelName(name);
            setState('in');
          }}
        />
      ) : (
        <Shell
          hotelName={hotelName}
          onSignOut={() => {
            queryClient.clear();
            setHotelName('');
            void session.end();
            setState('out');
          }}
        />
      )}
    </BrowserRouter>
  );
}

function Shell({ hotelName, onSignOut }: { hotelName: string; onSignOut: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="app app-top">
      <a href="#contenu" className="skip-link">
        Aller au contenu
      </a>

      <header className="chrome">
        <div className="chrome-bar">
          <Lockup />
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
            <ul>
              {SECTIONS.map((section) => (
                <li key={section.to}>
                  {/* NavLink sets aria-current itself, which is what the
                      stylesheet keys the open section on. */}
                  <NavLink
                    to={section.to}
                    end
                    className="nav-link"
                    onClick={() => setMenuOpen(false)}
                  >
                    {section.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>

          <div className="chrome-foot">
            <button type="button" className="quiet" onClick={onSignOut}>
              Fermer la session
            </button>
          </div>
        </div>
      </header>

      <main id="contenu" className="page">
        <Routes>
          <Route path="/" element={<DeskPage hotelName={hotelName} />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/selection" element={<SelectionPage />} />
          <Route path="/widget" element={<WidgetSettingsPage />} />
          <Route path="/prearrival" element={<PrearrivalPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

const SECTIONS = [
  { to: '/', label: 'Comptoir' },
  { to: '/dashboard', label: 'Tableau de bord' },
  { to: '/selection', label: 'Sélection maison' },
  { to: '/widget', label: 'Widget' },
  { to: '/prearrival', label: 'Avant l’arrivée' },
];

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
