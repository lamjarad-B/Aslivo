import Link from 'next/link';
import type { TravellerLocale } from '@aslivo/seo';
import type { CatalogCard } from '@/lib/api';
import { formatDuration, formatMoney } from '@/lib/api';
import { messages } from '@/lib/site';
import { CatalogueImage } from '@/components/catalogue-image';

/**
 * One catalogue card.
 *
 * Shared by the home page and the search results so a card is the same object
 * everywhere — two implementations of the same card is how one of them quietly
 * stops showing the price.
 *
 * `sizes` describes the grid this sits in, and it has to: the browser picks its
 * rendition from that attribute *before* any stylesheet is applied. The grid is
 * `minmax(17rem, 1fr)` inside a 74rem container, so it settles at four tracks
 * of roughly 17rem on a wide screen and one full-width track on a phone.
 */
const CARD_SIZES = '(min-width: 76rem) 17rem, (min-width: 48rem) 30vw, calc(100vw - 3rem)';

export function ExperienceCard({
  card,
  locale,
  priority = false,
}: {
  card: CatalogCard;
  locale: TravellerLocale;
  /** True for the first card above the fold, and only that one. */
  priority?: boolean;
}) {
  const copy = messages[locale];
  const href = `/${locale}/experiences/${card.slug}/`;

  return (
    <li className="card">
      <article>
        <Link href={href} className="card-media" tabIndex={-1} aria-hidden="true">
          {card.imageUrl ? (
            <CatalogueImage
              src={card.imageUrl}
              // Empty, deliberately. The whole tile is wrapped in a link that
              // is already labelled by the heading below; describing the
              // photograph here would make a screen reader announce the same
              // listing twice.
              alt=""
              sources={card.imageSources}
              width={640}
              height={400}
              sizes={CARD_SIZES}
              loading={priority ? 'eager' : 'lazy'}
              priority={priority}
            />
          ) : null}
        </Link>

        <div className="card-body">
          <p className="eyebrow">{card.city}</p>

          <h3>
            <Link href={href}>{card.title}</Link>
          </h3>

          <p className="summary">{card.summary}</p>

          <p className="meta">
            {formatDuration(card.durationMinutes, locale)}
            {card.hotelPickup ? ` · ${copy['freeCancel']}` : ''}
          </p>

          <div className="card-foot">
            {card.ratingCount > 0 ? (
              <span className="rating">
                {/* The glyph is decoration; the number and the word carry the
                    meaning, so nothing is lost without it (WCAG 1.4.1). */}
                <span className="star" aria-hidden="true">
                  ★
                </span>
                {card.ratingAverage?.toFixed(1)}
                <span className="muted">
                  ({card.ratingCount} {copy['reviews']})
                </span>
              </span>
            ) : (
              <span className="muted">{copy['noReviews']}</span>
            )}

            <span className="price">
              <span className="from">{copy['from']} </span>
              {/* data-mad: the currency switch annotates these, and reads the
                  figure from the attribute rather than parsing three locales
                  of formatted text back out of the DOM. */}
              <strong data-mad={card.fromPriceCents}>
                {formatMoney(card.fromPriceCents, locale)}
              </strong>
              <span className="from">
                {' '}
                {card.priceBasis === 'PER_GROUP' ? copy['perGroup'] : copy['perPerson']}
              </span>
            </span>
          </div>
        </div>
      </article>
    </li>
  );
}
