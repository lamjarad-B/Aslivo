import { Fragment, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

/**
 * Destination and theme pages (EF-298).
 *
 * The marketing calendar puts these online in month 4 for a commercial opening
 * in month 6 — "a page published in month 4 starts generating traffic in month
 * 7" — so `published` is a deliberate switch, not a side effect of saving. A
 * page saved mid-draft must not turn up in a search result.
 *
 * The body is plain text and long. It is the content that ranks, and a
 * two-sentence page ranks for nothing; the API refuses anything under a hundred
 * and twenty characters for that reason rather than as a formality.
 */

interface PageSummary {
  id: string;
  kind: string;
  slug: string;
  filterValue: string;
  sortOrder: number;
  published: boolean;
  title: string | null;
  languages: string[];
}

interface Translation {
  lang: string;
  title: string;
  summary: string;
  body: string;
}

interface PageDetail extends Omit<PageSummary, 'title' | 'languages'> {
  translations: Translation[];
}

const KIND_LABEL: Record<string, string> = {
  DESTINATION: 'Destination',
  THEME: 'Thème',
};

const LANGUAGE_LABEL: Record<string, string> = {
  fr: 'Français',
  en: 'Anglais',
  es: 'Espagnol',
};

const ADJECTIVE: Record<string, string> = {
  fr: 'française',
  en: 'anglaise',
  es: 'espagnole',
};

const EMPTY: Translation = { lang: 'fr', title: '', summary: '', body: '' };

export function EditorialPage() {
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const pages = useQuery({
    queryKey: ['editorial'],
    queryFn: () => api<PageSummary[]>('/admin/editorial'),
  });

  return (
    <section>
      <PageHead
        title="Pages éditoriales"
        lead="Les pages destination et thème du site voyageur. Elles filtrent le catalogue elles-mêmes : une sélection figée d’expériences serait périmée dès qu’un opérateur met une annonce en pause."
      >
        <button
          type="button"
          className={creating ? 'secondary' : undefined}
          aria-expanded={creating}
          onClick={() => {
            setCreating((current) => !current);
            setEditingId(null);
          }}
        >
          {creating ? 'Fermer' : 'Nouvelle page'}
        </button>
      </PageHead>

      {creating ? <PageForm onDone={() => setCreating(false)} /> : null}

      <ListState query={pages} empty="Aucune page éditoriale." />

      {pages.data && pages.data.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Page</th>
                <th scope="col">Statut</th>
                <th scope="col">Type</th>
                <th scope="col">Filtre du catalogue</th>
                <th scope="col">Langues</th>
                <th scope="col">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {pages.data.map((page) => (
                <Fragment key={page.id}>
                  <tr className={editingId === page.id ? 'selected' : undefined}>
                    <th scope="row">
                      <span className="cell-main">{page.title ?? page.slug}</span>
                      <span className="cell-sub">/{page.slug}</span>
                    </th>
                    <td>
                      <span className={page.published ? 'status on' : 'status'}>
                        {page.published ? 'Publiée' : 'Brouillon'}
                      </span>
                    </td>
                    <td>{KIND_LABEL[page.kind] ?? page.kind}</td>
                    <td>{page.filterValue}</td>
                    <td>{page.languages.join(', ').toUpperCase() || 'Aucune'}</td>
                    <td>
                      <div className="actions">
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => {
                            setEditingId(editingId === page.id ? null : page.id);
                            setCreating(false);
                          }}
                          aria-expanded={editingId === page.id}
                        >
                          {editingId === page.id ? 'Fermer' : 'Modifier'}
                        </button>
                      </div>
                    </td>
                  </tr>

                  {/* Under its own row: opened below the whole table, the form
                      was off the screen of whoever had just asked for it. */}
                  {editingId === page.id ? (
                    <tr className="dossier">
                      <td colSpan={6}>
                        <PageForm
                          pageId={page.id}
                          onDone={() => {
                            setEditingId(null);
                            void queryClient.invalidateQueries({ queryKey: ['editorial'] });
                          }}
                        />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function PageForm({ pageId, onDone }: { pageId?: string; onDone: () => void }) {
  const queryClient = useQueryClient();

  const [kind, setKind] = useState('DESTINATION');
  const [slug, setSlug] = useState('');
  const [filterValue, setFilterValue] = useState('');
  const [sortOrder, setSortOrder] = useState('100');
  const [published, setPublished] = useState(false);
  const [translations, setTranslations] = useState<Translation[]>([EMPTY]);

  const detail = useQuery({
    queryKey: ['editorial', pageId],
    queryFn: () => api<PageDetail>(`/admin/editorial/${pageId}`),
    enabled: pageId !== undefined,
  });

  // Filled once the read arrives rather than as defaultValue on each field:
  // the query can resolve after this component has already mounted.
  useEffect(() => {
    if (!detail.data) return;
    setKind(detail.data.kind);
    setSlug(detail.data.slug);
    setFilterValue(detail.data.filterValue);
    setSortOrder(String(detail.data.sortOrder));
    setPublished(detail.data.published);
    setTranslations(detail.data.translations.length > 0 ? detail.data.translations : [EMPTY]);
  }, [detail.data]);

  const save = useMutation({
    mutationFn: () =>
      api(pageId ? `/admin/editorial/${pageId}` : '/admin/editorial', {
        method: 'POST',
        body: {
          kind,
          slug,
          filterValue,
          sortOrder: Number(sortOrder),
          published,
          translations,
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['editorial'] });
      onDone();
    },
  });

  const update = (index: number, field: keyof Translation, value: string) =>
    setTranslations((current) =>
      current.map((entry, position) => (position === index ? { ...entry, [field]: value } : entry)),
    );

  const used = new Set(translations.map((entry) => entry.lang));
  const available = ['fr', 'en', 'es'].filter((lang) => !used.has(lang));

  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <h2>{pageId ? 'Modifier la page' : 'Nouvelle page'}</h2>

      <div className="form-grid">
        <div>
          <label htmlFor="kind">Type</label>
          <select id="kind" value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="DESTINATION">Destination</option>
            <option value="THEME">Thème</option>
          </select>
        </div>

        <div>
          <label htmlFor="slug">Identifiant d’URL</label>
          <input
            id="slug"
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            placeholder="marrakech"
            required
          />
        </div>

        <div>
          <label htmlFor="filterValue">
            {kind === 'DESTINATION' ? 'Ville filtrée' : 'Identifiant de catégorie filtrée'}
          </label>
          <input
            id="filterValue"
            value={filterValue}
            onChange={(event) => setFilterValue(event.target.value)}
            required
          />
        </div>

        <div>
          <label htmlFor="sortOrder">Ordre d’affichage</label>
          <input
            id="sortOrder"
            type="number"
            min={0}
            max={9999}
            value={sortOrder}
            onChange={(event) => setSortOrder(event.target.value)}
          />
        </div>
      </div>

      <label className="choice" htmlFor="published">
        <input
          id="published"
          type="checkbox"
          checked={published}
          onChange={(event) => setPublished(event.target.checked)}
        />
        Publiée sur le site
      </label>

      {translations.map((entry, index) => (
        <div key={entry.lang} className="translation">
          <h3>{LANGUAGE_LABEL[entry.lang] ?? entry.lang.toUpperCase()}</h3>

          <div className="form-grid">
            <div className="wide">
              <label htmlFor={`title-${entry.lang}`}>Titre</label>
              <input
                id={`title-${entry.lang}`}
                value={entry.title}
                onChange={(event) => update(index, 'title', event.target.value)}
                required
              />
            </div>

            <div className="wide">
              <label htmlFor={`summary-${entry.lang}`}>Résumé (méta-description)</label>
              <input
                id={`summary-${entry.lang}`}
                value={entry.summary}
                onChange={(event) => update(index, 'summary', event.target.value)}
                required
              />
            </div>

            <div className="wide">
              <label htmlFor={`body-${entry.lang}`}>Texte de la page</label>
              <textarea
                id={`body-${entry.lang}`}
                rows={10}
                value={entry.body}
                onChange={(event) => update(index, 'body', event.target.value)}
                required
              />
            </div>

            {entry.lang !== 'fr' ? (
              <div className="wide">
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    setTranslations((current) =>
                      current.filter((_, position) => position !== index),
                    )
                  }
                >
                  Retirer cette langue
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ))}

      <div className="actions">
        <button type="submit" disabled={save.isPending}>
          Enregistrer
        </button>
        {available.map((lang) => (
          <button
            key={lang}
            type="button"
            className="secondary"
            onClick={() => setTranslations((current) => [...current, { ...EMPTY, lang }])}
          >
            Ajouter la version {ADJECTIVE[lang] ?? lang}
          </button>
        ))}
      </div>

      {save.isError ? (
        <p role="alert" className="error">
          {save.error instanceof ApiRequestError
            ? save.error.detail.message
            : 'La page n’a pas pu être enregistrée.'}
        </p>
      ) : null}
    </form>
  );
}
