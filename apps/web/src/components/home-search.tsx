'use client';
import { useState } from 'react';
import type { TravellerLocale } from '@aslivo/seo';
import { homeCopy } from '@/lib/home-copy';
import { Icon } from './icon';

interface SearchProps {
  locale: TravellerLocale;
  cities: string[];
  city: string;
  date: string;
  pax: number;
  today: string;
  tomorrow: string;
}

export function HomeSearch({ locale, cities, city, date, pax, today, tomorrow }: SearchProps) {
  const copy = homeCopy[locale];
  const [day, setDay] = useState(date);
  const label =
    day === today
      ? copy.today
      : day === tomorrow
        ? copy.tomorrow
        : day &&
          new Intl.DateTimeFormat(locale, {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            timeZone: 'UTC',
          }).format(new Date(day));
  return (
    <form id="search" className="searchbar" method="get" action={`/${locale}/#results`}>
      <label className="where">
        <Icon name="pin" size={23} />
        <span>
          <small>{copy.where}</small>
          <select name="city" defaultValue={city}>
            <option value="">{copy.all}</option>
            {cities.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </span>
        <Icon name="down" size={15} />
      </label>
      <label className="when">
        <Icon name="calendar" size={22} />
        <span>
          <small>{copy.when}</small>
          <strong aria-hidden="true">{label}</strong>
          <input
            type="date"
            name="date"
            min={today}
            value={day}
            required
            onChange={(event) => setDay(event.currentTarget.value)}
            onClick={(event) => {
              try {
                event.currentTarget.showPicker?.();
              } catch {
                /* Native picker is already active. */
              }
            }}
          />
        </span>
      </label>
      <label className="who">
        <Icon name="people" size={24} />
        <span>
          <small>{copy.travellers}</small>
          <select name="pax" defaultValue={pax}>
            {Array.from({ length: 12 }, (_, i) => (
              <option value={i + 1} key={i}>
                {i + 1} {i === 0 ? copy.person : copy.people}
              </option>
            ))}
          </select>
        </span>
        <Icon name="down" size={15} />
      </label>
      <button className="primary" type="submit">
        <Icon name="search" size={21} />
        {copy.search}
      </button>
    </form>
  );
}
