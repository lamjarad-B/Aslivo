import type { UseQueryResult } from '@tanstack/react-query';
import { ApiRequestError } from '@/lib/api';

/**
 * What a list says when it has no rows to show.
 *
 * Three different silences — still loading, refused, genuinely empty — that all
 * used to look like a heading above nothing. "Nothing to do" and "you may not
 * see this" are opposite answers, so each one is said.
 */
export function ListState({
  query,
  empty,
}: {
  query: UseQueryResult<readonly unknown[]>;
  empty: string;
}) {
  if (query.isPending) {
    return (
      <p role="status" className="empty">
        Chargement…
      </p>
    );
  }

  if (query.isError && !query.data) {
    const refused = query.error instanceof ApiRequestError && query.error.status === 403;

    return (
      <p role="alert" className="notice alert">
        {refused
          ? 'Votre rôle ne donne pas accès à cette section.'
          : 'La liste n’a pas pu être chargée. Réessayez dans un instant.'}
      </p>
    );
  }

  return query.data?.length === 0 ? <p className="empty">{empty}</p> : null;
}
