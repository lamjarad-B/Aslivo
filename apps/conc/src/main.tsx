import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
 * there is either the search or one booking, at the same size and with the
 * same number of taps as before. What sits above it now is a thin nav strip,
 * there only because the three screens behind it — the establishment's own
 * dashboard, house selection and widget settings — need *some* way to be
 * reached, and a receptionist mid-booking can simply not look at it.
 */

const queryClient = new QueryClient({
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
      <main className="desk">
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
            void session.end();
            setState('out');
          }}
        />
      )}
    </BrowserRouter>
  );
}

function Shell({ hotelName, onSignOut }: { hotelName: string; onSignOut: () => void }) {
  return (
    <>
      <nav className="chrome-nav">
        <Lockup />
        <NavLink to="/" end className={({ isActive }) => navClass(isActive)}>
          Comptoir
        </NavLink>
        <NavLink to="/dashboard" className={({ isActive }) => navClass(isActive)}>
          Tableau de bord
        </NavLink>
        <NavLink to="/selection" className={({ isActive }) => navClass(isActive)}>
          Sélection maison
        </NavLink>
        <NavLink to="/widget" className={({ isActive }) => navClass(isActive)}>
          Widget
        </NavLink>
        <NavLink to="/prearrival" className={({ isActive }) => navClass(isActive)}>
          Avant l’arrivée
        </NavLink>
        <button type="button" className="secondary" onClick={onSignOut}>
          Fermer la session
        </button>
      </nav>

      <Routes>
        <Route path="/" element={<DeskPage hotelName={hotelName} onSignOut={onSignOut} />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/selection" element={<SelectionPage />} />
        <Route path="/widget" element={<WidgetSettingsPage />} />
        <Route path="/prearrival" element={<PrearrivalPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

function navClass(isActive: boolean): string {
  return isActive ? 'nav-link active' : 'nav-link';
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
