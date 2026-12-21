import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';
import { SubmissionReviewPage } from '@/pages/submission-review';

/**
 * Catalogue review (RG-103, RG-104).
 *
 * Nothing reaches the catalogue without a person deciding. That is not a
 * workflow preference: the regulatory checks — a guide licence for a guided
 * experience, insurance in force — are the platform's actual differentiator,
 * and an automatic path to publication would make them decorative.
 *
 * The same applies to photographs. The charter's mechanical half is enforced at
 * upload; composition and subject need eyes, and **refusing is the point** —
 * the international catalogues look mediocre in Morocco precisely because
 * nobody looks at what gets uploaded.
 *
 * A refusal therefore requires a reason, and the form will not submit without
 * one. An operator told only "rejected" re-uploads the same photograph, and the
 * reviewer sees it again.
 */

interface Submission {
  id: string;
  slug: string;
  city: string;
  title: string | null;
  operatorName: string;
  version: string;
  submittedAt: string;
  pendingPhotos: number;
  upcomingBookings: number;
}

export function CatalogReviewPage() {
  const queryClient = useQueryClient();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);

  const queue = useQuery({
    queryKey: ['catalog', 'queue'],
    queryFn: () => api<Submission[]>('/admin/catalog/queue'),
  });

  const decide = useMutation({
    mutationFn: (input: {
      id: string;
      version: string;
      decision: 'APPROVE' | 'REJECT';
      reason?: string;
    }) =>
      api(`/admin/catalog/experiences/${input.id}/decision`, {
        method: 'POST',
        body: {
          decision: input.decision,
          version: input.version,
          ...(input.reason ? { reason: input.reason } : {}),
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['catalog', 'queue'] }),
  });

  if (open) return <SubmissionReviewPage id={open} onClose={() => setOpen(null)} />;

  return (
    <section>
      <PageHead
        title="Revue du catalogue"
        lead="Rien n’est publié sans décision humaine. Un refus doit être motivé : sans motif, l’opérateur renvoie la même chose."
      />

      <ListState query={queue} empty="Aucune expérience en attente." />

      <ul className="queue">
        {(queue.data ?? []).map((submission) => (
          <li key={submission.id}>
            <div className="queue-head">
              <div>
                <h2>{submission.title ?? submission.slug}</h2>
                <p className="cell-sub">
                  {submission.operatorName}, {submission.city}
                </p>
              </div>
              {submission.pendingPhotos > 0 ? (
                <span className="status due">{submission.pendingPhotos} photo(s) à examiner</span>
              ) : (
                <span className="status on">Photos examinées</span>
              )}
            </div>

            {submission.upcomingBookings > 0 ? (
              <p className="notice">
                {submission.upcomingBookings} réservation(s) à venir : vérifier que les conditions
                vendues restent valables.
              </p>
            ) : null}

            <div className="decide">
              {/*
                The way in. Publishing straight from the queue stays available
                for a listing whose photographs were already decided, but it is
                no longer the only path — approving a set nobody has looked at
                is what made the charter decorative.
              */}
              <button type="button" onClick={() => setOpen(submission.id)}>
                Examiner
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  decide.mutate({
                    id: submission.id,
                    version: submission.version,
                    decision: 'APPROVE',
                  })
                }
                disabled={decide.isPending || submission.pendingPhotos > 0}
              >
                Publier
              </button>
              <div className="field">
                <label htmlFor={`reason-${submission.id}`}>Motif (obligatoire pour refuser)</label>
                <input
                  id={`reason-${submission.id}`}
                  value={reasons[submission.id] ?? ''}
                  onChange={(event) =>
                    setReasons((current) => ({ ...current, [submission.id]: event.target.value }))
                  }
                />
              </div>
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  decide.mutate({
                    id: submission.id,
                    version: submission.version,
                    decision: 'REJECT',
                    reason: reasons[submission.id],
                  })
                }
                // Ten characters, matching what the API requires. Disabling the
                // button rather than failing after the click means the reviewer
                // learns the rule before they have committed to it.
                disabled={decide.isPending || (reasons[submission.id]?.trim().length ?? 0) < 10}
              >
                Renvoyer en correction
              </button>
            </div>
          </li>
        ))}
      </ul>

      {decide.isError ? (
        <p role="alert" className="error">
          La décision n’a pas été enregistrée.
        </p>
      ) : null}
    </section>
  );
}
