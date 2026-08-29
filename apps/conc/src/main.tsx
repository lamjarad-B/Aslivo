import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DeskLoginPage } from '@/pages/desk-login';
import { DeskPage } from '@/pages/desk';
import { refreshSession, session } from '@/lib/api';
import './styles.css';

/**
 * The concierge desk.
 *
 * A separate bundle from the operator space and the traveller site, for the
 * same reason those are separate from each other: a receptionist's session must
 * never be reachable from a page a guest can open.
 *
 * It is the one built for a specific machine — a terminal or a tablet behind a
 * counter — which is why there is no navigation at all. Every screen is either
 * the search or one booking.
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

  if (state === 'out') {
    return (
      <DeskLoginPage
        onSignedIn={(name) => {
          setHotelName(name);
          setState('in');
        }}
      />
    );
  }

  return (
    <DeskPage
      hotelName={hotelName}
      onSignOut={() => {
        void session.end();
        setState('out');
      }}
    />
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
