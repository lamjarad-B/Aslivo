import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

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
    enabled: selected !== null,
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
      <h2>Opérateurs</h2>

      <p className="muted">
        Un opérateur non vérifié ne peut rien publier. Les pièces ci-dessous sont la liste de
        contrôle : ce sont elles qui rendent la conformité opposable.
      </p>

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

      {operators.isPending ? <p role="status">Chargement…</p> : null}
      {operators.data?.length === 0 ? <p>Aucun opérateur dans cet état.</p> : null}

      <ul className="findings">
        {(operators.data ?? []).map((operator) => (
          <li key={operator.id}>
            <strong>{operator.legalName}</strong>
            <span className="muted">
              {operator.documents} pièce(s), dont {operator.pendingDocuments} à vérifier
            </span>
            <span className="muted">
              {operator.contactName} · {operator.city} · {operator.phone} · {operator.email} ·
              inscrit le {operator.createdAt.slice(0, 10)}
            </span>
            <span className="actions">
              <button
                type="button"
                className="secondary"
                onClick={() => select(selected?.id === operator.id ? null : operator)}
                aria-expanded={selected?.id === operator.id}
              >
                {selected?.id === operator.id ? 'Fermer le dossier' : 'Examiner le dossier'}
              </button>
            </span>

            {selected?.id === operator.id ? (
              <div className="panel">
                <h3>{selected.legalName}</h3>

                {missing.length > 0 ? (
                  <p className="verdict error">
                    Pièces obligatoires encore non validées :{' '}
                    {missing.map((type) => DOC_LABEL[type] ?? type).join(', ')}
                  </p>
                ) : (
                  <p className="verdict ok">Toutes les pièces obligatoires sont validées.</p>
                )}

                {documents.isPending ? <p role="status">Chargement des pièces…</p> : null}

                <ul className="findings">
                  {(documents.data ?? []).map((document) => (
                    <li key={document.id}>
                      <strong>{DOC_LABEL[document.docType] ?? document.docType}</strong>
                      <span className="muted">
                        {DOC_STATUS[document.status] ?? document.status}
                      </span>
                      <span className="muted">
                        empreinte {document.hashPrefix}…
                        {document.issuedAt ? ` · délivrée le ${document.issuedAt}` : ''}
                        {document.expiresAt ? ` · expire le ${document.expiresAt}` : ''}
                        {document.rejectionReason ? ` · ${document.rejectionReason}` : ''}
                      </span>

                      {document.status === 'PENDING' ? (
                        <>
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
                        </>
                      ) : null}

                      <span className="actions">
                        {document.url ? (
                          <button
                            type="button"
                            className="secondary"
                            aria-expanded={preview?.id === document.id}
                            onClick={() => void togglePreview(document)}
                          >
                            {preview?.id === document.id ? 'Fermer la pièce' : 'Ouvrir la pièce'}
                          </button>
                        ) : (
                          <span className="muted">Pièce illisible</span>
                        )}

                        {document.status === 'PENDING' ? (
                          <>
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
                          </>
                        ) : null}
                      </span>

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
                    </li>
                  ))}
                </ul>

                <p className="muted">
                  Suspendre met fin à toutes ses sessions, met ses expériences en vente en pause et,
                  s’il vendait déjà, lui envoie le motif par courriel. Les réservations confirmées
                  ne sont pas annulées.
                </p>

                <label htmlFor="verdict-reason">Motif (obligatoire pour refuser l’opérateur)</label>
                <input
                  id="verdict-reason"
                  value={verdictReason}
                  onChange={(event) => setVerdictReason(event.target.value)}
                />

                <span className="actions">
                  <button
                    type="button"
                    // Disabled while a required piece is unvalidated. The API does not
                    // enforce this — a verified operator with no insurance is a
                    // decision somebody could still take deliberately — but it must
                    // not be one taken by clicking through a screen too fast.
                    disabled={decideOperator.isPending || missing.length > 0}
                    onClick={() => decideOperator.mutate({ id: selected.id, decision: 'APPROVE' })}
                  >
                    Vérifier cet opérateur
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={decideOperator.isPending || verdictReason.trim().length === 0}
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
                </span>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
