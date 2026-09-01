import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/**
 * The audit log (EF-299).
 *
 * Append-only at database level — REVOKE plus a trigger, not application
 * discipline — so what this shows is what happened, and nothing here can
 * change it. That is the entire value: a screen that could edit this record
 * would make the record worth nothing.
 *
 * Filterable by entity, because the question is almost always about one thing:
 * why was this operator suspended, who refused this photograph, when did that
 * payout go out.
 */

interface AuditEntry {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  diff: unknown;
  createdAt: string;
}

export function AuditPage() {
  const [entityId, setEntityId] = useState('');
  const [applied, setApplied] = useState('');

  const entries = useQuery({
    queryKey: ['audit', applied],
    queryFn: () =>
      api<AuditEntry[]>(
        applied ? `/admin/audit?entityId=${encodeURIComponent(applied)}` : '/admin/audit',
      ),
  });

  return (
    <section>
      <h2>Journal d’audit</h2>

      <p className="muted">
        Registre inaltérable des actions administratives. Rien ici ne peut être modifié ni supprimé
        — c’est ce qui lui donne sa valeur.
      </p>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          setApplied(entityId.trim());
        }}
      >
        <label htmlFor="entityId">Filtrer par identifiant d’entité</label>
        <input
          id="entityId"
          value={entityId}
          onChange={(event) => setEntityId(event.target.value)}
          placeholder="UUID d’un opérateur, d’une réservation, d’un avis…"
        />
        <button type="submit">Filtrer</button>
        {applied ? (
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setEntityId('');
              setApplied('');
            }}
          >
            Tout afficher
          </button>
        ) : null}
      </form>

      {entries.isPending ? <p role="status">Chargement…</p> : null}
      {entries.data?.length === 0 ? <p>Aucune entrée.</p> : null}

      <ul className="findings">
        {(entries.data ?? []).map((entry) => (
          <li key={entry.id}>
            <strong>{entry.action}</strong>
            <span className="muted">
              {new Date(entry.createdAt).toLocaleString('fr-FR', {
                dateStyle: 'short',
                timeStyle: 'short',
              })}
            </span>
            <span className="muted">
              {entry.entityType}
              {entry.entityId ? ` ${entry.entityId}` : ''}
            </span>
            {/*
              The diff verbatim. Summarising it would mean deciding which part
              of a record somebody consults precisely because they do not yet
              know what they are looking for.
            */}
            <pre>
              <code>{JSON.stringify(entry.diff, null, 2)}</code>
            </pre>
          </li>
        ))}
      </ul>
    </section>
  );
}
