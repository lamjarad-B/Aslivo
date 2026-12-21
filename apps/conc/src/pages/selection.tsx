import { currentRole } from '@/lib/api';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiRequestError } from '@/lib/api';
import {
  addToSelection,
  fetchSelection,
  removeFromSelection,
  resolveExperienceId,
  searchCatalog,
  type CatalogSearchCard,
} from '@/lib/establishment-api';

/**
 * The house selection (EF-238).
 *
 * What the widget offers is this list and nothing else (`WidgetService.offer`)
 * — falling back to the whole city catalogue would put competitors'
 * experiences on a riad's own booking page, which is not what embedding a
 * widget means. So this screen is where that list is actually built.
 */
export function SelectionPage() {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CatalogSearchCard[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selection = useQuery({ queryKey: ['selection'], queryFn: fetchSelection });

  const search = useMutation({
    mutationFn: (value: string) => searchCatalog(value),
    onSuccess: (page) => setResults(page.items),
  });

  const add = useMutation({
    mutationFn: async (card: CatalogSearchCard) => {
      const { experienceId } = await resolveExperienceId(card.slug);
      const nextOrder = selection.data?.length ?? 0;
      return addToSelection({ experienceId, sortOrder: nextOrder });
    },
    onSuccess: () => {
      setResults([]);
      setQuery('');
      void queryClient.invalidateQueries({ queryKey: ['selection'] });
    },
    onError: (err) =>
      setError(err instanceof ApiRequestError ? err.detail.message : 'Une erreur est survenue.'),
  });

  const remove = useMutation({
    mutationFn: (experienceId: string) => removeFromSelection(experienceId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['selection'] }),
  });

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Sélection maison</h1>
          <p className="lead">
            Ce que votre widget propose à vos clients, et rien d’autre. Recherchez une expérience
            dans le catalogue et ajoutez-la.
          </p>
        </div>
      </header>

      {currentRole() === 'MANAGER' && (
        <form
          className="toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            setSearching(true);
            search.mutate(query, { onSettled: () => setSearching(false) });
          }}
        >
          <div className="field grow">
            <label htmlFor="query">Rechercher</label>
            <input
              id="query"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Nom de l’expérience ou ville"
            />
          </div>
          <button type="submit" disabled={searching || query.trim().length < 2}>
            {searching ? 'Recherche…' : 'Chercher'}
          </button>
        </form>
      )}

      {results.length > 0 ? (
        <ul className="rows">
          {results.map((card) => (
            <li key={card.slug}>
              <div>
                <span className="cell-main">{card.title}</span>
                <span className="cell-sub">{card.city}</span>
              </div>
              <button type="button" onClick={() => add.mutate(card)} disabled={add.isPending}>
                Ajouter
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}

      <h2>Votre sélection</h2>

      {selection.isLoading ? <p role="status">Chargement…</p> : null}

      {selection.data?.length === 0 ? (
        <p className="empty">Aucune expérience sélectionnée pour le moment.</p>
      ) : null}

      {selection.data && selection.data.length > 0 ? (
        <ul className="rows">
          {selection.data.map((row) => (
            <li key={row.experience_id}>
              <div>
                <span className="cell-main">{row.title}</span>
                <span className="cell-sub">{row.city}</span>
              </div>
              <button
                type="button"
                className="secondary"
                onClick={() => remove.mutate(row.experience_id)}
                hidden={currentRole() !== 'MANAGER'}
                disabled={remove.isPending}
              >
                Retirer
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
