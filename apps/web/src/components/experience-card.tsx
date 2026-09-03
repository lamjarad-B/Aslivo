import Link from 'next/link';
import type { TravellerLocale } from '@aslivo/seo';
import type { CatalogCard } from '@/lib/api';
import { formatDepartureTime, formatDuration, formatMoney } from '@/lib/api';
import { messages } from '@/lib/site';
import { CatalogueImage } from '@/components/catalogue-image';

/**
 * One catalogue card, in direction D's order.
 *
 * Shared by the home page and the search results so a card is the same object
 * everywhere — two implementations of the same card is how one of them quietly
 * stops showing the price.
 *
 * Photograph, city, title, the departure and the duration, the tags, then the
 * rating against the price. Two things D's card carries are missing here, and
 * neither is an oversight: the operator's name and a saved-for-later heart.
 * `CatalogCard` does not return an operator, and there is no favourites feature
 * to put behind the heart — a button that pretends to save is worse than no
 * button.
 *
 * `sizes` describes the grid this sits in, and it has to: the browser picks its
 * rendition from that attribute *before* any stylesheet is applied. The grid is
 * four tracks inside a 1200px column, so a wide screen settles at about 287px,
 * a shelf holds 228px cards, and a phone gets one full-width track.
 */
const CARD_SIZES = '(min-width: 78rem) 287px, (min-width: 48rem) 30vw, calc(100vw - 3rem)';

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
        <div className="card-shot">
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

          {/*
            D stamps a seat count on the photograph. `CatalogCard` carries no
            seat count — the gauge is read per departure, on the fiche — so the
            badge is left off rather than filled with something else. The
            departure hour, which D puts in the facts line below, stays in the
            facts line below.
          */}
        </div>

        <div className="card-body">
          <p className="eyebrow">{card.city}</p>

          <h3>
            <Link href={href}>{card.title}</Link>
          </h3>

          <p className="card-facts">
            {card.nextDepartureAt ? (
              <>
                {copy['departsAt']} {formatDepartureTime(card.nextDepartureAt, locale)}
                <i>·</i>
              </>
            ) : null}
            {formatDuration(card.durationMinutes, locale)}
          </p>

          {card.hotelPickup || card.wheelchairAccess ? (
            <ul className="card-tags">
              {card.hotelPickup ? <li className="tag">{copy['pickup']}</li> : null}
              {card.wheelchairAccess ? <li className="tag">{copy['accessible']}</li> : null}
            </ul>
          ) : null}

          <div className="card-foot">
            {card.ratingCount > 0 ? (
              <span className="rating">
                {/* The glyph is decoration; the number and the count carry the
                    meaning, so nothing is lost without it (WCAG 1.4.1). */}
                <span className="star" aria-hidden="true">
                  ★
                </span>
                <b>{card.ratingAverage?.toFixed(1)}</b>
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
            </span>
          </div>
        </div>
      </article>
    </li>
  );
}
