import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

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
      <PageHead
        title="Journal d’audit"
        lead="Registre inaltérable des actions administratives. Rien ici ne peut être modifié ni supprimé, et c’est ce qui lui donne sa valeur."
      />

      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          setApplied(entityId.trim());
        }}
      >
        <div className="field grow">
          <label htmlFor="entityId">Filtrer par identifiant d’entité</label>
          <input
            id="entityId"
            value={entityId}
            onChange={(event) => setEntityId(event.target.value)}
            placeholder="UUID d’un opérateur, d’une réservation, d’un avis…"
          />
        </div>
        <button type="submit" className="secondary">
          Filtrer
        </button>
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

      <ListState query={entries} empty="Aucune entrée." />

      {entries.data && entries.data.length > 0 ? (
        <div className="table-wrap">
          <table className="audit">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Action</th>
                <th scope="col">Entité</th>
                <th scope="col">Modification</th>
              </tr>
            </thead>
            <tbody>
              {entries.data.map((entry) => (
                <tr key={entry.id}>
                  <td className="nowrap">{dateTime(entry.createdAt)}</td>
                  <th scope="row" className="strong">
                    {entry.action}
                  </th>
                  <td>
                    {entry.entityType}
                    {entry.entityId ? (
                      <span className="cell-sub nowrap">
                        <code>{entry.entityId}</code>
                      </span>
                    ) : null}
                  </td>
                  <td>
                    {/*
                      The diff verbatim, one click away. Summarising it would
                      mean deciding which part of a record somebody consults
                      precisely because they do not yet know what they are
                      looking for; printed in full under every line, it is what
                      kept the log from being scanned at all.
                    */}
                    <details>
                      <summary>Voir le détail</summary>
                      <pre>
                        <code>{JSON.stringify(entry.diff, null, 2)}</code>
                      </pre>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
