import { currentRole } from '@/lib/api';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SIENNE } from '@aslivo/brand';
import { ApiRequestError } from '@/lib/api';
import { fetchWidgetSettings, updateWidgetSettings } from '@/lib/establishment-api';

/**
 * Widget configuration (EF-239).
 *
 * The origin the browser reports is the widget's only credential — the API
 * checks it on every request, never once at a session's start, because there
 * is no session. What is entered here is therefore not decoration: an origin
 * left off this list is a domain the widget will refuse to run on.
 */
/**
 * `apps/widget` builds to a single `widget.js`; the address it is served from
 * is a deployment decision (not yet wired into the production compose file),
 * so this is a build-time setting rather than a discovered value.
 */
const WIDGET_SCRIPT_URL =
  (import.meta.env['VITE_WIDGET_URL'] as string | undefined) ??
  'https://widget.aslivo.ma/widget.js';

function embedSnippet(accessSlug: string): string {
  return `<script src="${WIDGET_SCRIPT_URL}" data-slug="${accessSlug}"></script>`;
}

export function WidgetSettingsPage() {
  const queryClient = useQueryClient();
  const settings = useQuery({ queryKey: ['widget-settings'], queryFn: fetchWidgetSettings });

  const [enabled, setEnabled] = useState(false);
  const [origins, setOrigins] = useState<string[]>([]);
  const [newOrigin, setNewOrigin] = useState('');
  // The charter's one brand colour — also what the widget paints when an
  // establishment has chosen nothing, so the field and the result agree. The
  // terracotta this replaced predated the charter and matched nothing else.
  const [primaryColour, setPrimaryColour] = useState(SIENNE);
  const [logoUrl, setLogoUrl] = useState('');
  const [locale, setLocale] = useState<'fr' | 'en' | 'es'>('fr');
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; message: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Populated once the read arrives, rather than as `defaultValue` on each
  // field: the query can resolve after this component has already mounted.
  useEffect(() => {
    if (!settings.data) return;
    setEnabled(settings.data.enabled);
    setOrigins(settings.data.origins);
    setPrimaryColour(settings.data.theme.primaryColour ?? SIENNE);
    setLogoUrl(settings.data.theme.logoUrl ?? '');
    setLocale(settings.data.theme.locale ?? 'fr');
  }, [settings.data]);

  const save = useMutation({
    mutationFn: () =>
      updateWidgetSettings({
        enabled,
        origins,
        theme: {
          primaryColour,
          ...(logoUrl.trim() ? { logoUrl: logoUrl.trim() } : {}),
          locale,
        },
      }),
    onSuccess: () => {
      setFeedback({ tone: 'ok', message: 'Enregistré.' });
      void queryClient.invalidateQueries({ queryKey: ['widget-settings'] });
    },
    onError: (err) =>
      setFeedback({
        tone: 'error',
        message: err instanceof ApiRequestError ? err.detail.message : 'Une erreur est survenue.',
      }),
  });

  if (settings.isLoading) return <p role="status">Chargement…</p>;

  if (settings.isError || !settings.data) {
    return (
      <p role="alert" className="error">
        Les réglages n’ont pas pu être chargés.
      </p>
    );
  }

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Widget de réservation</h1>
          <p className="lead">
            Adresse de votre widget : <strong>{settings.data.accessSlug}</strong>
          </p>
        </div>
      </header>

      {/*
        The one thing on this screen a hotelier actually comes back to copy —
        `accessSlug` never changes once assigned, but until this existed
        nowhere on the page turned it into the tag a webmaster can paste.
      */}
      <div className="panel">
        <h2>À coller sur votre site</h2>
        <p className="muted">
          Cette ligne se place dans la page de votre établissement, à l’endroit où le widget doit
          apparaître.
        </p>
        <pre>
          <code>{embedSnippet(settings.data.accessSlug)}</code>
        </pre>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            void navigator.clipboard.writeText(embedSnippet(settings.data.accessSlug)).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 3000);
            });
          }}
        >
          {copied ? 'Copié !' : 'Copier'}
        </button>
      </div>

      <fieldset disabled={currentRole() !== 'MANAGER'}>
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <div className="panel">
            <h2>Activation</h2>
            <label className="choice">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              Widget activé
            </label>
          </div>

          <div className="panel">
            <h2>Domaines autorisés</h2>
            <p className="muted prose">
              Adresse exacte, avec https:// et sans joker : *.riad.ma inclut le prochain
              sous-domaine que votre hébergeur donnera à un autre client.
            </p>

            {origins.length === 0 ? (
              <p>Aucun domaine déclaré.</p>
            ) : (
              <ul className="rows">
                {origins.map((origin) => (
                  <li key={origin}>
                    <span className="cell-main">{origin}</span>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() =>
                        setOrigins(origins.filter((candidate) => candidate !== origin))
                      }
                    >
                      Retirer
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div className="toolbar">
              <div className="field grow">
                <label htmlFor="newOrigin">Ajouter un domaine</label>
                <input
                  id="newOrigin"
                  value={newOrigin}
                  onChange={(event) => setNewOrigin(event.target.value)}
                  placeholder="https://www.monriad.ma"
                />
              </div>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  const trimmed = newOrigin.trim();
                  if (trimmed && !origins.includes(trimmed) && origins.length < 10) {
                    setOrigins([...origins, trimmed]);
                    setNewOrigin('');
                  }
                }}
              >
                Ajouter
              </button>
            </div>
          </div>

          <div className="panel">
            <h2>Apparence</h2>
            <div className="form-grid">
              <div>
                <label htmlFor="primaryColour">Couleur principale</label>
                <input
                  id="primaryColour"
                  type="color"
                  value={primaryColour}
                  onChange={(event) => setPrimaryColour(event.target.value)}
                />
              </div>

              <div>
                <label htmlFor="locale">Langue du widget</label>
                <select
                  id="locale"
                  value={locale}
                  onChange={(event) => setLocale(event.target.value as 'fr' | 'en' | 'es')}
                >
                  <option value="fr">Français</option>
                  <option value="en">Anglais</option>
                  <option value="es">Espagnol</option>
                </select>
              </div>

              <div className="wide">
                <label htmlFor="logoUrl">Logo (adresse d’une image)</label>
                <input
                  id="logoUrl"
                  value={logoUrl}
                  onChange={(event) => setLogoUrl(event.target.value)}
                  placeholder="https://www.monriad.ma/logo.png"
                />
              </div>
            </div>
          </div>

          <button type="submit" disabled={save.isPending}>
            {save.isPending ? 'Enregistrement…' : 'Enregistrer'}
          </button>

          {feedback ? (
            <p role="status" className={feedback.tone === 'error' ? 'error' : 'feedback-ok'}>
              {feedback.message}
            </p>
          ) : null}
        </form>
      </fieldset>
    </section>
  );
}
