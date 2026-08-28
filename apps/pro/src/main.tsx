import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LoginPage } from '@/pages/login';
import { RoadsheetPage } from '@/pages/roadsheet';
import { LocaleContext, LOCALE_DIR, useTranslate, type ProLocale } from '@/lib/i18n';
import { session } from '@/lib/api';
import './styles.css';

const queryClient = new QueryClient({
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
  const [locale, setLocale] = useState<ProLocale>(readLocale);
  const [signedIn, setSignedIn] = useState(() => session.accessToken !== null);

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
      {signedIn ? (
        <Shell locale={locale} onLocaleChange={setLocale} onSignOut={() => setSignedIn(false)} />
      ) : (
        <LoginPage onSignedIn={() => setSignedIn(true)} />
      )}
    </LocaleContext.Provider>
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

  return (
    <>
      <header className="chrome">
        <span className="brand">{t('app.name')}</span>

        <nav>
          <button
            type="button"
            className="secondary"
            // Two languages, so a toggle rather than a menu: one tap, and the
            // label is always in the language being offered.
            onClick={() => onLocaleChange(locale === 'fr' ? 'ar' : 'fr')}
            lang={locale === 'fr' ? 'ar' : 'fr'}
          >
            {locale === 'fr' ? 'العربية' : 'Français'}
          </button>

          <button
            type="button"
            className="secondary"
            onClick={() => {
              session.end();
              queryClient.clear();
              onSignOut();
            }}
          >
            {t('nav.signOut')}
          </button>
        </nav>
      </header>

      <main>
        <RoadsheetPage />
      </main>
    </>
  );
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root');

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
