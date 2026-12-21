import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { LoginPage } from '@/pages/login';
import { RegisterPage } from '@/pages/register';
import { DashboardPage } from '@/pages/dashboard';
import { RoadsheetPage } from '@/pages/roadsheet';
import { ExperiencesPage } from '@/pages/experiences';
import { ExperienceEditorPage } from '@/pages/experience-editor';
import { DocumentsPage } from '@/pages/documents';
import { PayoutsPage } from '@/pages/payouts';
import { ShareLinkPage } from '@/pages/share-link';
import { ResourcesPage } from '@/pages/resources';
import { LocaleContext, LOCALE_DIR, useTranslate, type ProLocale } from '@/lib/i18n';
import { refreshSession, session } from '@/lib/api';
import './styles.css';
import { Lockup } from './brand';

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
      // Two attempts, not five. An operator standing at a meeting point needs
      // to be told the network is down, not watch a spinner for half a minute.
      retry: 1,
      refetchOnWindowFocus: true,
    },
  },
});

const LOCALE_KEY = 'aslivo.pro.locale';

function readLocale(): ProLocale {
  try {
    return window.localStorage.getItem(LOCALE_KEY) === 'ar' ? 'ar' : 'fr';
  } catch {
    return 'fr';
  }
}

function App() {
  useEffect(() => {
    const expire = () => {
      queryClient.clear();
      window.dispatchEvent(
        new CustomEvent('action-error', { detail: 'Session expirée. Reconnectez-vous.' }),
      );
      setSignedIn(false);
    };
    window.addEventListener('session-expired', expire);
    return () => window.removeEventListener('session-expired', expire);
  }, []);
  const [locale, setLocale] = useState<ProLocale>(readLocale);

  /**
   * Three states, not two.
   *
   * The access token is held in memory only, so a reload always starts without
   * one — whether or not the operator has a live session. Deciding from the
   * token alone would drop someone back at the sign-in form on every refresh.
   * The refresh cookie is what actually says whether a session exists, and only
   * the server can read it, so the answer takes a round trip. Rendering the
   * login form during that round trip would make it flash on every reload.
   */
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;

    void refreshSession().then((restored) => {
      if (!cancelled) setSignedIn(restored);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // On the document element, so the whole interface mirrors for Arabic rather
  // than each component deciding for itself.
  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = LOCALE_DIR[locale];

    try {
      window.localStorage.setItem(LOCALE_KEY, locale);
    } catch {
      // A locale that resets on reload is a small annoyance, not a failure.
    }
  }, [locale]);

  return (
    <LocaleContext.Provider value={locale}>
      <BrowserRouter>
        {signedIn === null ? (
          <Booting />
        ) : signedIn ? (
          <Shell locale={locale} onLocaleChange={setLocale} onSignOut={() => setSignedIn(false)} />
        ) : (
          <SignedOut onSignedIn={() => setSignedIn(true)} />
        )}
      </BrowserRouter>
    </LocaleContext.Provider>
  );
}

/** One round trip long. Announced, so a screen reader is not left on silence. */
function Booting() {
  const t = useTranslate();

  return (
    <main className="page">
      <p role="status">{t('common.loading')}</p>
    </main>
  );
}

function Shell({
  locale,
  onLocaleChange,
  onSignOut,
}: {
  locale: ProLocale;
  onLocaleChange: (locale: ProLocale) => void;
  onSignOut: () => void;
}) {
  const t = useTranslate();
  const navigate = useNavigate();

  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="app app-side">
      <a href="#contenu" className="skip-link">
        {t('nav.skip')}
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
            {t('nav.menu')}
          </button>
        </div>

        <div id="sections" className={menuOpen ? 'chrome-body open' : 'chrome-body'}>
          <nav className="chrome-nav">
            <ul>
              {SECTIONS.map((section) => (
                <li key={section.to}>
                  {/* NavLink sets aria-current itself, which is what the
                      stylesheet keys the open section on. */}
                  <NavLink to={section.to} className="nav-link" onClick={() => setMenuOpen(false)}>
                    {t(section.label)}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>

          <div className="chrome-foot">
            <button
              type="button"
              className="quiet"
              // Two languages, so a toggle rather than a menu: one tap, and the
              // label is always in the language being offered.
              onClick={() => onLocaleChange(locale === 'fr' ? 'ar' : 'fr')}
              lang={locale === 'fr' ? 'ar' : 'fr'}
            >
              {locale === 'fr' ? 'العربية' : 'Français'}
            </button>

            <button
              type="button"
              className="quiet"
              onClick={() => {
                // Revokes the refresh token server-side. Clearing local state
                // alone would leave a thirty-day credential live in the cookie
                // jar of what is often a shared phone.
                void session.end();
                queryClient.clear();
                // The address may name a listing. Left in place, the next operator
                // to sign in on this phone lands on one that is not theirs.
                navigate('/roadsheet', { replace: true });
                onSignOut();
              }}
            >
              {t('nav.signOut')}
            </button>
          </div>
        </div>
      </header>

      <main id="contenu" className="page">
        <Routes>
          <Route path="/roadsheet" element={<RoadsheetPage />} />
          <Route path="/experiences" element={<ExperiencesPage />} />
          <Route path="/experiences/:id" element={<ExperienceEditorPage />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/documents" element={<DocumentsPage />} />
          <Route path="/payouts" element={<PayoutsPage />} />
          <Route path="/resources" element={<ResourcesPage />} />
          <Route path="/share-link" element={<ShareLinkPage />} />
          <Route path="*" element={<Navigate to="/roadsheet" replace />} />
        </Routes>
      </main>
    </div>
  );
}

const SECTIONS = [
  { to: '/roadsheet', label: 'nav.roadsheet' },
  { to: '/experiences', label: 'nav.experiences' },
  { to: '/dashboard', label: 'nav.dashboard' },
  { to: '/documents', label: 'nav.documents' },
  { to: '/payouts', label: 'nav.payouts' },
  { to: '/resources', label: 'nav.resources' },
  { to: '/share-link', label: 'nav.shareLink' },
] as const;

/**
 * What a signed-out operator sees.
 *
 * Sign-in first, registration below it — almost everyone arriving here already
 * has an account and wants the six-digit code. A registration form given equal
 * weight puts a decision in front of them that they made months ago.
 */
function SignedOut({ onSignedIn }: { onSignedIn: () => void }) {
  const [registering, setRegistering] = useState(false);

  if (registering) return <RegisterPage onDone={() => setRegistering(false)} />;

  return <LoginPage onSignedIn={onSignedIn} onRegister={() => setRegistering(true)} />;
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ActionError />
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
