import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import { site } from '@/lib/site';
import { fetchEditorialIndex } from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { EDITORIAL_COPY } from '@/components/editorial-body';

/**
 * The destination index (EF-143).
 *
 * Published from the back office two months before the booking funnel opens —
 * the marketing plan's argument being that a page put online in month 4 starts
 * earning traffic in month 7. So this page has to render, rank and be followed
 * with nothing behind it but editorial copy, long before there is inventory in
 * every city on it.
 *
 * Which is why it lists the pages that exist rather than the cities that do. A
 * city with no page written yet is not a link to a blank article.
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) return {};

  const copy = EDITORIAL_COPY[locale];

  return {
    title: copy['destinationsTitle'],
    description: copy['destinationsIntro'],
    alternates: {
      canonical: buildCanonical(site.url, { locale, destination: 'destinations' }),
      languages: Object.fromEntries(
        buildAlternates(site.url, { destination: 'destinations' }).map((a) => [a.hreflang, a.href]),
      ),
    },
  };
}

export default async function DestinationsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const copy = EDITORIAL_COPY[locale];
  const forFor = await visitorIp();
  const pages = await fetchEditorialIndex('destinations', locale, forFor);

  return (
    <main id="contenu" className="wide">
      <div className="section-head">
        <div>
          <h1>{copy['destinationsTitle']}</h1>
          <p className="muted">{copy['destinationsIntro']}</p>
        </div>
      </div>

      {pages.length === 0 ? (
        <div className="notice">
          <p>{copy['empty']}</p>
          <p>
            <Link href={`/${locale}/experiences/`} className="btn btn-secondary">
              {copy['seeAll']}
            </Link>
          </p>
        </div>
      ) : (
        <ul className="editorial-index">
          {pages.map((page) => (
            <li key={page.slug}>
              <h2>
                <Link href={`/${locale}/destinations/${page.slug}/`}>{page.title}</Link>
              </h2>
              <p>{page.summary}</p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
