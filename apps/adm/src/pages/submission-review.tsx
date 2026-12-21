import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { PageHead } from '@/components/page-head';

/**
 * One submission, photograph by photograph (EF-291, RG-103).
 *
 * The queue said "4 photo(s) à examiner" and gave nobody a way to examine them,
 * so publishing a listing meant approving its photographs sight unseen. That
 * makes the charter a form somebody fills in rather than a standard anybody
 * upholds — and the charter is the differentiator, because the international
 * catalogues look mediocre in Morocco precisely because nobody looks at what
 * gets uploaded.
 *
 * Two decisions, deliberately separate. A photograph is approved or refused on
 * its own, with its own reason; the listing is published only once the set
 * satisfies the charter. A reviewer who could publish past a shortfall would,
 * on the afternoon the queue is long.
 *
 * A refusal needs a reason, and the button will not submit without one. An
 * operator told only "rejected" re-uploads the same photograph, and the
 * reviewer sees it again — which is worse for both of them than a sentence.
 */

const SHORTFALL_LABEL: Record<string, string> = {
  NOT_ENOUGH_PHOTOS: 'Moins de cinq photos retenues',
  NO_PORTRAIT_PHOTO: 'Aucune photo verticale (la fiche mobile serait recadrée au centre)',
  NOT_ENOUGH_LANDSCAPE_PHOTOS: 'Moins de deux photos horizontales',
};

const STATUS_LABEL: Record<string, string> = {
  PENDING: 'À examiner',
  APPROVED: 'Retenue',
  REJECTED: 'Refusée',
};

const ORIENTATION_LABEL = {
  PORTRAIT: 'Verticale',
  LANDSCAPE: 'Horizontale',
  SQUARE: 'Carrée',
} as const;

interface Media {
  id: string;
  url: string;
  reviewStatus: string;
  rejectionReason: string | null;
  width: number | null;
  height: number | null;
  orientation: 'PORTRAIT' | 'LANDSCAPE' | 'SQUARE';
  credit: string | null;
  altFr: string | null;
}

interface Submission {
  id: string;
  slug: string;
  city: string;
  version: string;
  status: string;
  durationMinutes: number;
  minPax: number;
  maxPax: number;
  minAge: number | null;
  difficulty: string | null;
  operatorName: string;
  title: string | null;
  summary: string | null;
  description: string | null;
  meetingInstructions: string | null;
  media: Media[];
  charter: { sufficient: boolean; shortfalls: string[] };
  bookedDepartures: { startsAt: string; bookings: number; guests: number }[];
}

export function SubmissionReviewPage({ id, onClose }: { id: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [listingReason, setListingReason] = useState('');

  const submission = useQuery({
    queryKey: ['catalog', 'submission', id],
    queryFn: () => api<Submission>(`/admin/catalog/experiences/${id}`),
  });

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['catalog'] });
  };

  const decideMedia = useMutation({
    mutationFn: (input: { mediaId: string; decision: 'APPROVE' | 'REJECT'; reason?: string }) =>
      api(`/admin/catalog/media/${input.mediaId}/decision`, {
        method: 'POST',
        body: {
          version: submission.data?.version,
          decision: input.decision,
          ...(input.reason ? { reason: input.reason } : {}),
        },
      }),
    onSuccess: invalidate,
  });

  const decideListing = useMutation({
    mutationFn: (input: { decision: 'APPROVE' | 'REJECT'; reason?: string }) =>
      api(`/admin/catalog/experiences/${id}/decision`, {
        method: 'POST',
        body: {
          version: submission.data?.version,
          decision: input.decision,
          ...(input.reason ? { reason: input.reason } : {}),
        },
      }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
  });

  if (submission.isPending) return <p role="status">Chargement…</p>;
  if (!submission.data) return <p className="error">Fiche introuvable.</p>;

  const data = submission.data;
  const pending = data.media.filter((photo) => photo.reviewStatus === 'PENDING');

  return (
    <section>
      <PageHead title={data.title ?? data.slug} lead={`${data.operatorName}, ${data.city}`}>
        <button type="button" className="secondary" onClick={onClose}>
          Retour à la file
        </button>
      </PageHead>

      <dl className="stats">
        <div>
          <dt>Durée</dt>
          <dd>{data.durationMinutes} min</dd>
        </div>
        <div>
          <dt>Participants</dt>
          <dd>
            {data.minPax} à {data.maxPax}
          </dd>
        </div>
        <div>
          <dt>Âge minimum</dt>
          <dd>{data.minAge === null ? 'Aucun' : `${data.minAge} ans`}</dd>
        </div>
        {data.difficulty ? (
          <div>
            <dt>Difficulté</dt>
            <dd>{data.difficulty}</dd>
          </div>
        ) : null}
      </dl>

      {data.bookedDepartures.length > 0 ? (
        <>
          <h2>Réservations à venir</h2>
          <p className="notice">
            Ces clients ont réservé avant cette revue et ne sont pas prévenus d’un changement. Avant
            de publier, vérifiez que la durée, la taille du groupe et le point de rendez-vous leur
            conviennent toujours.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Départ</th>
                  <th scope="col" className="amount">
                    Réservations
                  </th>
                  <th scope="col" className="amount">
                    Voyageurs
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.bookedDepartures.map((departure) => (
                  <tr key={departure.startsAt}>
                    <th scope="row">{dateTime(departure.startsAt)}</th>
                    <td className="amount">{departure.bookings}</td>
                    <td className="amount">{departure.guests}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      <h2>Le texte</h2>
      <dl className="panel record submission-copy">
        <dt>Résumé</dt>
        <dd>{data.summary ?? '—'}</dd>
        <dt>Description</dt>
        <dd>{data.description ?? '—'}</dd>
        <dt>Rendez-vous</dt>
        <dd>{data.meetingInstructions ?? '—'}</dd>
      </dl>

      <h2>Les photos</h2>

      {/*
        Computed on what would be retained if everything still pending were
        approved — the question the reviewer is actually answering, rather than
        the state of the set before they started.
      */}
      {data.charter.sufficient ? (
        <p className="notice ok">La série satisfera la charte une fois vos décisions prises.</p>
      ) : (
        <div className="notice alert">
          <ul className="shortfalls">
            {data.charter.shortfalls.map((shortfall) => (
              <li key={shortfall}>{SHORTFALL_LABEL[shortfall] ?? shortfall}</li>
            ))}
          </ul>
        </div>
      )}

      <ul className="photo-review">
        {data.media.map((photo) => (
          <li key={photo.id}>
            {/*
              The original, not a rendition. A reviewer judging composition and
              subject needs what the operator actually uploaded; the renditions
              are what a traveller gets, and they hide exactly the softness a
              refusal would be about.
            */}
            <img src={photo.url} alt={photo.altFr ?? ''} loading="lazy" />

            <div className="queue-head">
              <span
                className={
                  photo.reviewStatus === 'PENDING'
                    ? 'status due'
                    : photo.reviewStatus === 'APPROVED'
                      ? 'status on'
                      : 'status off'
                }
              >
                {STATUS_LABEL[photo.reviewStatus] ?? photo.reviewStatus}
              </span>
              <span className="cell-sub">
                {ORIENTATION_LABEL[photo.orientation]}
                {photo.width && photo.height ? `, ${photo.width}×${photo.height}` : ''}
              </span>
            </div>

            {photo.credit ? <p className="cell-sub">© {photo.credit}</p> : null}

            {photo.altFr ? null : (
              <p className="cell-sub">Sans texte alternatif : à demander avant publication.</p>
            )}

            {photo.rejectionReason ? (
              <p className="cell-sub">Motif : {photo.rejectionReason}</p>
            ) : null}

            <div>
              <label htmlFor={`photo-reason-${photo.id}`}>Motif (obligatoire pour refuser)</label>
              <input
                id={`photo-reason-${photo.id}`}
                value={reasons[photo.id] ?? ''}
                onChange={(event) =>
                  setReasons((current) => ({ ...current, [photo.id]: event.target.value }))
                }
              />
            </div>

            <div className="actions">
              <button
                type="button"
                disabled={decideMedia.isPending || photo.reviewStatus === 'APPROVED'}
                onClick={() => decideMedia.mutate({ mediaId: photo.id, decision: 'APPROVE' })}
              >
                Retenir
              </button>
              <button
                type="button"
                className="secondary"
                // Ten characters, matching what the API requires. Disabling
                // rather than failing after the click means the reviewer learns
                // the rule before committing to it.
                disabled={decideMedia.isPending || (reasons[photo.id]?.trim().length ?? 0) < 10}
                onClick={() =>
                  decideMedia.mutate({
                    mediaId: photo.id,
                    decision: 'REJECT',
                    reason: reasons[photo.id],
                  })
                }
              >
                Refuser
              </button>
            </div>
          </li>
        ))}
      </ul>

      <h2>La fiche</h2>

      <div className="panel">
        {pending.length > 0 ? (
          <p className="notice">
            {pending.length} photo(s) n’ont pas encore été examinée(s). Décidez-les avant de
            publier.
          </p>
        ) : null}

        <div className="decide">
          <button
            type="button"
            // Publication is refused while a photograph is unexamined or the set
            // falls short. A reviewer who could publish past a shortfall would,
            // on the afternoon the queue is long — and RG-103 would become a
            // number in a document.
            disabled={decideListing.isPending || pending.length > 0 || !data.charter.sufficient}
            onClick={() => decideListing.mutate({ decision: 'APPROVE' })}
          >
            Publier la fiche
          </button>
          <div className="field">
            <label htmlFor="listing-reason">Motif de renvoi (obligatoire pour renvoyer)</label>
            <input
              id="listing-reason"
              value={listingReason}
              onChange={(event) => setListingReason(event.target.value)}
            />
          </div>
          <button
            type="button"
            className="secondary"
            disabled={decideListing.isPending || listingReason.trim().length < 10}
            onClick={() => decideListing.mutate({ decision: 'REJECT', reason: listingReason })}
          >
            Renvoyer en correction
          </button>
        </div>
      </div>

      {decideMedia.isError || decideListing.isError ? (
        <p role="alert" className="error">
          La décision n’a pas été enregistrée.
        </p>
      ) : null}
    </section>
  );
}
