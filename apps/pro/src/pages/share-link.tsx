import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslate } from '@/lib/i18n';
import { fetchProfile, rotateShareLink } from '@/lib/account-api';
import { listExperiences } from '@/lib/experiences-api';

/**
 * The operator's own share link (EF-206, RG-203).
 *
 * A booking that arrives through it costs this operator no commission on this
 * operator's own experiences. That is the platform's side of a bargain: put
 * Aslivo in your bio, on your flyer, in your WhatsApp broadcast, and keep the
 * whole price of what you sell yourself.
 *
 * Two things this screen has to say plainly, because both are money.
 *
 * The link is meant to be published — it is not a secret, and anybody who books
 * through it pays the zero rate. That is the offer working, not a leak.
 *
 * And it does not turn a concierge booking into a direct one. A receptionist
 * handed this link still produces a concierge booking, at the concierge rate,
 * with the establishment's rebate intact. Without that boundary the link would
 * rebuild the informal cash arrangement the platform exists to replace, and
 * strip the hotel of its share on the way.
 */

const SITE_URL = import.meta.env['VITE_SITE_URL'] ?? 'http://localhost:3100';

export function ShareLinkPage() {
  const t = useTranslate();
  const queryClient = useQueryClient();

  const profile = useQuery({ queryKey: ['profile'], queryFn: fetchProfile });
  const experiences = useQuery({ queryKey: ['experiences'], queryFn: listExperiences });

  const rotate = useMutation({
    mutationFn: rotateShareLink,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['profile'] }),
  });

  const token = profile.data?.shareToken;

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>{t('share.title')}</h1>
          <p className="lead">{t('share.lead')}</p>
        </div>
      </header>

      {profile.isLoading ? <p className="muted">{t('common.loading')}</p> : null}

      {token ? (
        <>
          <h2>{t('share.link')}</h2>
          <CopyableLink label={t('share.link')} url={`${SITE_URL}/fr/experiences/?ref=${token}`} />

          <p className="notice">{t('share.concierge')}</p>

          <h2>{t('share.perExperience')}</h2>
          {/*
            A link per listing, because an operator sharing "my desert night"
            wants the page for that, not the catalogue with a parameter on it.
            Only published listings: a link to a draft is a 404 with an
            operator's name on it.
          */}
          <ul className="rows">
            {(experiences.data ?? [])
              .filter((experience) => experience.status === 'ACTIVE')
              .map((experience) => (
                <li key={experience.id}>
                  <strong>{experience.title ?? experience.slug}</strong>
                  <CopyableLink
                    label={experience.title ?? experience.slug}
                    url={`${SITE_URL}/fr/experiences/${experience.slug}/?ref=${token}`}
                  />
                </li>
              ))}
          </ul>

          <h2>{t('share.rotate')}</h2>
          <p className="muted">{t('share.rotateHint')}</p>
          <button
            type="button"
            className="secondary"
            disabled={rotate.isPending}
            onClick={() => {
              // Confirmed, because it cannot be undone and it breaks every
              // link the operator has already put into the world.
              if (window.confirm(t('share.rotateConfirm'))) rotate.mutate();
            }}
          >
            {t('share.rotate')}
          </button>
        </>
      ) : null}
    </section>
  );
}

function CopyableLink({ label, url }: { label: string; url: string }) {
  const t = useTranslate();
  const [copied, setCopied] = useState(false);

  return (
    <p className="share-link">
      {/*
        Readable and selectable, not only copyable. The clipboard API needs a
        secure context and a permission an embedded browser may refuse, and an
        operator on a shared phone should still be able to select the text.
      */}
      <code>{url}</code>
      <button
        type="button"
        className="secondary"
        aria-label={`${t('share.copy')} — ${label}`}
        onClick={() => {
          void navigator.clipboard
            ?.writeText(url)
            .then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            })
            .catch(() => {
              /* The text is on screen and selectable; nothing else to say. */
            });
        }}
      >
        {copied ? t('share.copied') : t('share.copy')}
      </button>
    </p>
  );
}
