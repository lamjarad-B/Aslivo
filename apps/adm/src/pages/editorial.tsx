import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';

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
      <h2>Pages éditoriales</h2>

      <p className="muted">
        Les pages destination et thème du site voyageur. Elles filtrent le catalogue elles-mêmes :
        une sélection figée d’expériences serait périmée dès qu’un opérateur met une annonce en
        pause.
      </p>

      <button
        type="button"
        onClick={() => {
          setCreating((current) => !current);
          setEditingId(null);
        }}
      >
        {creating ? 'Fermer' : 'Nouvelle page'}
      </button>

      {creating ? <PageForm onDone={() => setCreating(false)} /> : null}

      {pages.isPending ? <p role="status">Chargement…</p> : null}
      {pages.data?.length === 0 ? <p>Aucune page éditoriale.</p> : null}

      <ul className="findings">
        {(pages.data ?? []).map((page) => (
          <li key={page.id}>
            <strong>{page.title ?? page.slug}</strong>
            <span className="muted">{page.published ? 'Publiée' : 'Brouillon'}</span>
            <span className="muted">
              {KIND_LABEL[page.kind] ?? page.kind} · /{page.slug} · filtre « {page.filterValue} » ·{' '}
              {page.languages.join(', ') || 'aucune traduction'}
            </span>
            <span className="actions">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setEditingId(editingId === page.id ? null : page.id);
                  setCreating(false);
                }}
                aria-pressed={editingId === page.id}
              >
                Modifier
              </button>
            </span>
          </li>
        ))}
      </ul>

      {editingId ? (
        <PageForm
          pageId={editingId}
          onDone={() => {
            setEditingId(null);
            void queryClient.invalidateQueries({ queryKey: ['editorial'] });
          }}
        />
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
      current.map((entry, position) =>
        position === index ? { ...entry, [field]: value } : entry,
      ),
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
      <h3>{pageId ? 'Modifier la page' : 'Nouvelle page'}</h3>

      <label htmlFor="kind">Type</label>
      <select id="kind" value={kind} onChange={(event) => setKind(event.target.value)}>
        <option value="DESTINATION">Destination</option>
        <option value="THEME">Thème</option>
      </select>

      <label htmlFor="slug">Identifiant d’URL</label>
      <input
        id="slug"
        value={slug}
        onChange={(event) => setSlug(event.target.value)}
        placeholder="marrakech"
        required
      />

      <label htmlFor="filterValue">
        {kind === 'DESTINATION' ? 'Ville filtrée' : 'Identifiant de catégorie filtrée'}
      </label>
      <input
        id="filterValue"
        value={filterValue}
        onChange={(event) => setFilterValue(event.target.value)}
        required
      />

      <label htmlFor="sortOrder">Ordre d’affichage</label>
      <input
        id="sortOrder"
        type="number"
        min={0}
        max={9999}
        value={sortOrder}
        onChange={(event) => setSortOrder(event.target.value)}
      />

      <label htmlFor="published">
        <input
          id="published"
          type="checkbox"
          checked={published}
          onChange={(event) => setPublished(event.target.checked)}
        />{' '}
        Publiée
      </label>

      {translations.map((entry, index) => (
        <div key={entry.lang} className="panel">
          <h4>{entry.lang.toUpperCase()}</h4>

          <label htmlFor={`title-${entry.lang}`}>Titre</label>
          <input
            id={`title-${entry.lang}`}
            value={entry.title}
            onChange={(event) => update(index, 'title', event.target.value)}
            required
          />

          <label htmlFor={`summary-${entry.lang}`}>Résumé (méta-description)</label>
          <input
            id={`summary-${entry.lang}`}
            value={entry.summary}
            onChange={(event) => update(index, 'summary', event.target.value)}
            required
          />

          <label htmlFor={`body-${entry.lang}`}>Texte de la page</label>
          <textarea
            id={`body-${entry.lang}`}
            rows={10}
            value={entry.body}
            onChange={(event) => update(index, 'body', event.target.value)}
            required
          />

          {entry.lang !== 'fr' ? (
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
          ) : null}
        </div>
      ))}

      {available.length > 0 ? (
        <span className="actions">
          {available.map((lang) => (
            <button
              key={lang}
              type="button"
              className="secondary"
              onClick={() => setTranslations((current) => [...current, { ...EMPTY, lang }])}
            >
              Ajouter {lang.toUpperCase()}
            </button>
          ))}
        </span>
      ) : null}

      <button type="submit" disabled={save.isPending}>
        Enregistrer
      </button>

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
