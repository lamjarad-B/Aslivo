import { canOperate } from '@/lib/api';
import { Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { day } from '@/lib/format';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

/**
 * Operator verification (EF-290).
 *
 * The decision that gates everything: an unverified operator cannot publish,
 * and this is where that changes. The documents are the checklist — a separate
 * checklist table would be a second place for the same facts, and the copy is
 * always the one that drifts.
 *
 * The file opens under the operator it belongs to, and each piece under its own
 * entry, so the reviewer never decides on one while looking at another. A piece
 * is shown through a short-lived signed link fetched at click time: these
 * objects are private, and a link signed when the screen loaded may have expired
 * by the time somebody reads it.
 */

interface OperatorRow {
  id: string;
  legalName: string;
  contactName: string;
  phone: string;
  email: string;
  city: string;
  status: string;
  createdAt: string;
  documents: number;
  pendingDocuments: number;
}

interface DocumentRow {
  id: string;
  docType: string;
  status: string;
  hashPrefix: string;
  issuedAt: string | null;
  expiresAt: string | null;
  rejectionReason: string | null;
  url: string | null;
}

const DOC_LABEL: Record<string, string> = {
  RC: 'Registre de commerce',
  CIN: 'Carte d’identité nationale',
  GUIDE_LICENSE: 'Agrément de guide',
  RCP_INSURANCE: 'Assurance RC professionnelle',
  AUTO_ENTREPRENEUR: 'Attestation auto-entrepreneur',
  VEHICLE_PERMIT: 'Autorisation de transport',
  RIB: 'Relevé d’identité bancaire',
};

const DOC_STATUS: Record<string, string> = {
  PENDING: 'À vérifier',
  VALID: 'Validée',
  REJECTED: 'Refusée',
  EXPIRED: 'Expirée',
};

/** What every operator must hold before any experience of theirs can be sold. */
const ALWAYS_REQUIRED = ['RC', 'RCP_INSURANCE', 'RIB'];

export function OperatorsPage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('PENDING');
  const [selected, setSelected] = useState<OperatorRow | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [expiries, setExpiries] = useState<Record<string, string>>({});
  const [verdictReason, setVerdictReason] = useState('');
  // The link is held here rather than read from the query: a background refetch
  // signs a new one, and the viewer would reload under the reviewer.
  const [preview, setPreview] = useState<{ id: string; url: string } | null>(null);

  function select(operator: OperatorRow | null) {
    setSelected(operator);
    setPreview(null);
    // A reason typed about one operator must never be sent about another.
    setVerdictReason('');
  }

  const operators = useQuery({
    queryKey: ['operators', status],
    queryFn: () => api<OperatorRow[]>(`/admin/operators?status=${status}`),
  });

  const documents = useQuery({
    queryKey: ['operator-documents', selected?.id],
    queryFn: () => api<DocumentRow[]>(`/admin/operators/${selected!.id}/documents`),
    enabled: canOperate() && selected !== null,
  });

  async function togglePreview(document: DocumentRow) {
    if (preview?.id === document.id) {
      setPreview(null);
      return;
    }

    const fresh = await documents.refetch();
    const url = fresh.data?.find((row) => row.id === document.id)?.url ?? document.url;
    if (url) setPreview({ id: document.id, url });
  }

  const decideDocument = useMutation({
    mutationFn: (input: {
      id: string;
      decision: 'APPROVE' | 'REJECT';
      reason?: string;
      expiresAt?: string;
    }) =>
      api(`/admin/operators/documents/${input.id}/decision`, {
        method: 'POST',
        body: {
          decision: input.decision,
          ...(input.reason ? { reason: input.reason } : {}),
          ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['operator-documents'] });
      void queryClient.invalidateQueries({ queryKey: ['operators'] });
    },
  });

  const decideOperator = useMutation({
    mutationFn: (input: { id: string; decision: 'APPROVE' | 'REJECT'; reason?: string }) =>
      api(`/admin/operators/${input.id}/validation`, {
        method: 'POST',
        body: {
          decision: input.decision,
          ...(input.reason ? { reason: input.reason } : {}),
        },
      }),
    onSuccess: () => {
      select(null);
      void queryClient.invalidateQueries({ queryKey: ['operators'] });
    },
  });

  const held = new Set(
    (documents.data ?? []).filter((doc) => doc.status === 'VALID').map((doc) => doc.docType),
  );
  const missing = ALWAYS_REQUIRED.filter((type) => !held.has(type));

  return (
    <section>
      <PageHead
        title="Opérateurs"
        lead="Un opérateur non vérifié ne peut rien publier. Ses pièces sont la liste de contrôle : ce sont elles qui rendent la conformité opposable."
      />

      <div className="toolbar">
        <div className="field">
          <label htmlFor="operator-status">Statut</label>
          <select
            id="operator-status"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              select(null);
            }}
          >
            <option value="PENDING">En attente</option>
            <option value="VERIFIED">Vérifiés</option>
            <option value="SUSPENDED">Suspendus</option>
          </select>
        </div>
      </div>

      <ListState query={operators} empty="Aucun opérateur dans cet état." />

      {operators.data && operators.data.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Opérateur</th>
                <th scope="col">Contact</th>
                <th scope="col">Inscrit le</th>
                <th scope="col">Pièces</th>
                <th scope="col">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {operators.data.map((operator) => (
                <Fragment key={operator.id}>
                  <tr className={selected?.id === operator.id ? 'selected' : undefined}>
                    <th scope="row">
                      <span className="cell-main">{operator.legalName}</span>
                      <span className="cell-sub">{operator.city}</span>
                    </th>
                    <td>
                      {operator.contactName}
                      <span className="cell-sub">{operator.phone}</span>
                      <span className="cell-sub">{operator.email}</span>
                    </td>
                    <td className="nowrap">{day(operator.createdAt)}</td>
                    <td>
                      {operator.pendingDocuments > 0 ? (
                        <span className="status due">{operator.pendingDocuments} à vérifier</span>
                      ) : null}
                      <span className="cell-sub nowrap">{operator.documents} déposée(s)</span>
                    </td>
                    <td>
                      <div className="actions">
                        {canOperate() && (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => select(selected?.id === operator.id ? null : operator)}
                            aria-expanded={selected?.id === operator.id}
                          >
                            {selected?.id === operator.id
                              ? 'Fermer le dossier'
                              : 'Examiner le dossier'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>

                  {selected?.id === operator.id ? (
                    <tr className="dossier">
                      <td colSpan={5}>
                        <div className="stack">
                          <h2>Dossier de {selected.legalName}</h2>

                          {documents.isPending ? (
                            <p role="status">Chargement des pièces…</p>
                          ) : missing.length > 0 ? (
                            <p className="notice alert">
                              Pièces obligatoires encore non validées :{' '}
                              {missing.map((type) => DOC_LABEL[type] ?? type).join(', ')}
                            </p>
                          ) : (
                            <p className="notice ok">
                              Toutes les pièces obligatoires sont validées.
                            </p>
                          )}

                          <ul className="queue">
                            {(documents.data ?? []).map((document) => (
                              <li key={document.id}>
                                <div className="queue-head">
                                  <div>
                                    <h3>{DOC_LABEL[document.docType] ?? document.docType}</h3>
                                    <p className="cell-sub">
                                      {[
                                        document.issuedAt
                                          ? `délivrée le ${day(document.issuedAt)}`
                                          : null,
                                        document.expiresAt
                                          ? `expire le ${day(document.expiresAt)}`
                                          : null,
                                        `empreinte ${document.hashPrefix}…`,
                                      ]
                                        .filter(Boolean)
                                        .join(', ')}
                                    </p>
                                    {document.rejectionReason ? (
                                      <p className="cell-sub">Motif : {document.rejectionReason}</p>
                                    ) : null}
                                  </div>

                                  <DocumentStatus status={document.status} />

                                  {document.url ? (
                                    <button
                                      type="button"
                                      className="secondary"
                                      aria-expanded={preview?.id === document.id}
                                      onClick={() => void togglePreview(document)}
                                    >
                                      {preview?.id === document.id
                                        ? 'Fermer la pièce'
                                        : 'Ouvrir la pièce'}
                                    </button>
                                  ) : (
                                    <span className="muted">Pièce illisible</span>
                                  )}
                                </div>

                                {preview?.id === document.id ? (
                                  <div className="document-preview">
                                    <iframe
                                      src={preview.url}
                                      title={`${DOC_LABEL[document.docType] ?? document.docType} — ${selected.legalName}`}
                                    />
                                    {/* Phones often refuse to draw a PDF inside a page. */}
                                    <a href={preview.url} target="_blank" rel="noopener noreferrer">
                                      Ouvrir dans un nouvel onglet
                                    </a>
                                  </div>
                                ) : null}

                                {document.status === 'PENDING' ? (
                                  <div className="decide">
                                    <div className="field">
                                      <label htmlFor={`expiry-${document.id}`}>
                                        Date d’expiration relevée sur la pièce
                                      </label>
                                      <input
                                        id={`expiry-${document.id}`}
                                        type="date"
                                        value={expiries[document.id] ?? document.expiresAt ?? ''}
                                        onChange={(event) =>
                                          setExpiries((current) => ({
                                            ...current,
                                            [document.id]: event.target.value,
                                          }))
                                        }
                                      />
                                    </div>

                                    <div className="field">
                                      <label htmlFor={`doc-reason-${document.id}`}>
                                        Motif (obligatoire pour refuser)
                                      </label>
                                      <input
                                        id={`doc-reason-${document.id}`}
                                        value={reasons[document.id] ?? ''}
                                        onChange={(event) =>
                                          setReasons((current) => ({
                                            ...current,
                                            [document.id]: event.target.value,
                                          }))
                                        }
                                      />
                                    </div>

                                    <button
                                      type="button"
                                      disabled={decideDocument.isPending}
                                      onClick={() =>
                                        decideDocument.mutate({
                                          id: document.id,
                                          decision: 'APPROVE',
                                          ...(expiries[document.id]
                                            ? { expiresAt: expiries[document.id] }
                                            : {}),
                                        })
                                      }
                                    >
                                      Valider
                                    </button>
                                    <button
                                      type="button"
                                      className="secondary"
                                      disabled={
                                        decideDocument.isPending ||
                                        (reasons[document.id]?.trim().length ?? 0) === 0
                                      }
                                      onClick={() =>
                                        decideDocument.mutate({
                                          id: document.id,
                                          decision: 'REJECT',
                                          reason: reasons[document.id],
                                        })
                                      }
                                    >
                                      Refuser
                                    </button>
                                  </div>
                                ) : null}
                              </li>
                            ))}
                          </ul>

                          <div className="panel">
                            <h3>Décision sur l’opérateur</h3>
                            <p className="muted">
                              Suspendre met fin à toutes ses sessions, met ses expériences en vente
                              en pause et, s’il vendait déjà, lui envoie le motif par courriel. Les
                              réservations confirmées ne sont pas annulées.
                            </p>

                            <div className="decide">
                              <div className="field">
                                <label htmlFor="verdict-reason">
                                  Motif (obligatoire pour suspendre)
                                </label>
                                <input
                                  id="verdict-reason"
                                  value={verdictReason}
                                  onChange={(event) => setVerdictReason(event.target.value)}
                                />
                              </div>

                              <button
                                type="button"
                                // Disabled while a required piece is unvalidated. The API does not
                                // enforce this — a verified operator with no insurance is a
                                // decision somebody could still take deliberately — but it must
                                // not be one taken by clicking through a screen too fast.
                                disabled={decideOperator.isPending || missing.length > 0}
                                onClick={() =>
                                  decideOperator.mutate({ id: selected.id, decision: 'APPROVE' })
                                }
                              >
                                Vérifier cet opérateur
                              </button>
                              <button
                                type="button"
                                className="danger"
                                disabled={
                                  decideOperator.isPending || verdictReason.trim().length === 0
                                }
                                onClick={() =>
                                  decideOperator.mutate({
                                    id: selected.id,
                                    decision: 'REJECT',
                                    reason: verdictReason,
                                  })
                                }
                              >
                                Suspendre
                              </button>
                            </div>
                          </div>
                        </div>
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

function DocumentStatus({ status }: { status: string }) {
  const tone =
    status === 'VALID' ? 'status on' : status === 'PENDING' ? 'status due' : 'status off';

  return <span className={tone}>{DOC_STATUS[status] ?? status}</span>;
}
