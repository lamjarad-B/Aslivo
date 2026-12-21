import { canOperate } from '@/lib/api';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { day } from '@/lib/format';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

/**
 * Review moderation (EF-301).
 *
 * A review lands here when somebody reported it, which takes it out of the
 * catalogue immediately — hidden while in doubt rather than left up, because a
 * defamatory review has already done its damage by the time anyone looks. That
 * makes this queue urgent in the other direction too: every day a legitimate
 * review sits here is a day an operator is missing it.
 *
 * Refusing requires a reason, and the database refuses the row without one.
 * Deleting somebody's account of their own day out is a real act, and one
 * nobody can explain afterwards should not be taken.
 */

interface PendingReview {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  operator_id: string;
  operator_name: string;
  submitted_at: string;
}

export function ReviewsPage() {
  const queryClient = useQueryClient();
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const pending = useQuery({
    queryKey: ['reviews', 'pending'],
    queryFn: () => api<PendingReview[]>('/admin/reviews/pending'),
  });

  const moderate = useMutation({
    mutationFn: (input: { id: string; action: 'UPHOLD' | 'REJECT'; reason?: string }) =>
      api(`/admin/reviews/${input.id}/moderation`, {
        method: 'POST',
        body: {
          action: input.action,
          ...(input.reason ? { reason: input.reason } : {}),
        },
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['reviews'] }),
  });

  return (
    <section>
      <PageHead
        title="Avis signalés"
        lead="Un avis signalé disparaît du catalogue en attendant la décision. Le maintenir le remet en ligne ; le refuser le retire définitivement et exige un motif."
      />

      <ListState query={pending} empty="Aucun avis en attente de modération." />

      <ul className="queue">
        {(pending.data ?? []).map((review) => (
          <li key={review.id}>
            <div className="queue-head">
              <div>
                <h2>{review.title ?? 'Sans titre'}</h2>
                <p className="cell-sub">
                  Sur {review.operator_name}, déposé le {day(review.submitted_at)}
                </p>
              </div>
              <p>
                <span className="stars" aria-hidden="true">
                  {'★'.repeat(review.rating)}
                  {'☆'.repeat(5 - review.rating)}
                </span>{' '}
                {review.rating}/5
              </p>
            </div>

            {review.body ? <p className="prose">{review.body}</p> : null}

            {canOperate() && (
              <div className="decide">
                <div className="field">
                  <label htmlFor={`reason-${review.id}`}>Motif (obligatoire pour refuser)</label>
                  <input
                    id={`reason-${review.id}`}
                    value={reasons[review.id] ?? ''}
                    onChange={(event) =>
                      setReasons((current) => ({ ...current, [review.id]: event.target.value }))
                    }
                  />
                </div>
                <button
                  type="button"
                  disabled={moderate.isPending}
                  onClick={() => moderate.mutate({ id: review.id, action: 'UPHOLD' })}
                >
                  Maintenir
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={moderate.isPending || (reasons[review.id]?.trim().length ?? 0) === 0}
                  onClick={() =>
                    moderate.mutate({
                      id: review.id,
                      action: 'REJECT',
                      reason: reasons[review.id],
                    })
                  }
                >
                  Refuser
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {moderate.isError ? (
        <p role="alert" className="error">
          La décision n’a pas été enregistrée.
        </p>
      ) : null}
    </section>
  );
}
