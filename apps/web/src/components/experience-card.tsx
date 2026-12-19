import Link from 'next/link';
import { availabilityTokens } from '@aslivo/brand';
import type { TravellerLocale } from '@aslivo/seo';
import { type CatalogCard, formatDepartureTime, formatDuration, formatMoney } from '@/lib/api';
import { messages } from '@/lib/site';
import { homeCopy } from '@/lib/home-copy';
import { CatalogueImage } from './catalogue-image';
import { Icon } from './icon';

export function ExperienceCard({
  card,
  locale,
  priority = false,
  pax = 2,
  date = '',
  compact = false,
}: {
  card: CatalogCard;
  locale: TravellerLocale;
  priority?: boolean;
  pax?: number;
  date?: string;
  compact?: boolean;
}) {
  const copy = homeCopy[locale];
  const ui = messages[locale];
  const filters = new URLSearchParams();
  if (date) filters.set('date', date);
  if (pax !== 2) filters.set('pax', String(pax));
  const href = `/${locale}/experiences/${card.slug}/` + (filters.size ? '?' + filters : '');
  const stock = card.availability;
  const time = card.nextDepartureAt && formatDepartureTime(card.nextDepartureAt, locale);
  return (
    <li className="card">
      <Link href={href}>
        <div className="picture">
          {card.imageUrl ? (
            <CatalogueImage
              src={card.imageUrl}
              alt=""
              sources={card.imageSources}
              width={640}
              height={426}
              sizes="(max-width:580px) 95vw,(max-width:1000px) 45vw,(max-width:1510px) 22vw,312px"
              loading={priority ? 'eager' : 'lazy'}
              priority={priority}
            />
          ) : (
            <Icon name="pin" size={40} />
          )}
          {time && (
            <b>
              <Icon name="watch" size={15} />
              {locale === 'fr' ? time.replace(':', ' h ') : time}
            </b>
          )}
        </div>
        <div className="card-meta">
          {card.city}
          <i />
          {formatDuration(card.durationMinutes, locale)}
        </div>
        <h3>{card.title}</h3>
        {!compact && (
          <div className="card-extra">
            {card.hotelPickup && <span>{ui['pickup']}</span>}
            {card.wheelchairAccess && <span>{ui['accessible']}</span>}
            {card.ratingCount > 0 && (
              <span>
                ★ {card.ratingAverage?.toFixed(1)} ({card.ratingCount} {ui['reviews']})
              </span>
            )}
          </div>
        )}
        <div className="card-price">
          <span>
            {!compact && ui['from']}{' '}
            <strong data-mad={card.fromPriceCents}>
              {formatMoney(card.fromPriceCents, locale)}
            </strong>{' '}
            {card.priceBasis === 'PER_GROUP' ? copy.perGroup : copy.perPerson}
          </span>
          {stock && (
            <span
              className={
                'stock ' + availabilityTokens(stock.seatsRemaining, stock.capacity).className
              }
            >
              {stock.seatsRemaining === 1 ? copy.oneSeat : stock.seatsRemaining + ' ' + copy.seats}
            </span>
          )}
        </div>
      </Link>
    </li>
  );
}
