import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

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
        body: { decision: input.decision, ...(input.reason ? { reason: input.reason } : {}) },
      }),
    onSuccess: invalidate,
  });

  const decideListing = useMutation({
    mutationFn: (input: { decision: 'APPROVE' | 'REJECT'; reason?: string }) =>
      api(`/admin/catalog/experiences/${id}/decision`, {
        method: 'POST',
        body: { decision: input.decision, ...(input.reason ? { reason: input.reason } : {}) },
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
      <header className="page-head">
        <h2>{data.title ?? data.slug}</h2>
        <button type="button" className="secondary" onClick={onClose}>
          Retour à la file
        </button>
      </header>

      <p className="muted">
        {data.operatorName} · {data.city} · {data.durationMinutes} min · {data.minPax} à{' '}
        {data.maxPax} participants
        {data.minAge === null ? '' : ` · à partir de ${data.minAge} ans`}
        {data.difficulty ? ` · ${data.difficulty}` : ''}
      </p>

      {data.bookedDepartures.length > 0 ? (
        <>
          <h3>Réservations à venir</h3>
          <p className="notice">
            Ces clients ont réservé avant cette revue et ne sont pas prévenus d’un changement. Avant
            de publier, vérifiez que la durée, la taille du groupe et le point de rendez-vous leur
            conviennent toujours.
          </p>
          <ul className="findings">
            {data.bookedDepartures.map((departure) => (
              <li key={departure.startsAt}>
                <strong>
                  {new Date(departure.startsAt).toLocaleString('fr-FR', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </strong>
                <span className="muted">
                  {departure.bookings} réservation(s) · {departure.guests} voyageur(s)
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h3>Le texte</h3>
      <dl className="submission-copy">
        <dt>Résumé</dt>
        <dd>{data.summary ?? '—'}</dd>
        <dt>Description</dt>
        <dd>{data.description ?? '—'}</dd>
        <dt>Point de rendez-vous</dt>
        <dd>{data.meetingInstructions ?? '—'}</dd>
      </dl>

      <h3>Les photos</h3>

      {/*
        Computed on what would be retained if everything still pending were
        approved — the question the reviewer is actually answering, rather than
        the state of the set before they started.
      */}
      {data.charter.sufficient ? (
        <p className="notice ok">La série satisfera la charte une fois vos décisions prises.</p>
      ) : (
        <ul className="findings">
          {data.charter.shortfalls.map((shortfall) => (
            <li key={shortfall}>
              <strong>{SHORTFALL_LABEL[shortfall] ?? shortfall}</strong>
            </li>
          ))}
        </ul>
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

            <p className="muted">
              {STATUS_LABEL[photo.reviewStatus] ?? photo.reviewStatus} · {photo.orientation}
              {photo.width && photo.height ? ` · ${photo.width}×${photo.height}` : ''}
              {photo.credit ? ` · ${photo.credit}` : ''}
            </p>

            {photo.altFr ? null : (
              <p className="muted">Sans texte alternatif : à demander avant publication.</p>
            )}

            {photo.rejectionReason ? (
              <p className="muted">Motif : {photo.rejectionReason}</p>
            ) : null}

            <label htmlFor={`photo-reason-${photo.id}`}>Motif (obligatoire pour refuser)</label>
            <input
              id={`photo-reason-${photo.id}`}
              value={reasons[photo.id] ?? ''}
              onChange={(event) =>
                setReasons((current) => ({ ...current, [photo.id]: event.target.value }))
              }
            />

            <span className="actions">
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
            </span>
          </li>
        ))}
      </ul>

      <h3>La fiche</h3>

      {pending.length > 0 ? (
        <p className="notice">
          {pending.length} photo(s) n’ont pas encore été examinée(s). Décidez-les avant de publier.
        </p>
      ) : null}

      <label htmlFor="listing-reason">Motif de renvoi (obligatoire pour renvoyer)</label>
      <input
        id="listing-reason"
        value={listingReason}
        onChange={(event) => setListingReason(event.target.value)}
      />

      <span className="actions">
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
        <button
          type="button"
          className="secondary"
          disabled={decideListing.isPending || listingReason.trim().length < 10}
          onClick={() => decideListing.mutate({ decision: 'REJECT', reason: listingReason })}
        >
          Renvoyer en correction
        </button>
      </span>

      {decideMedia.isError || decideListing.isError ? (
        <p role="alert" className="error">
          La décision n’a pas été enregistrée.
        </p>
      ) : null}
    </section>
  );
}
