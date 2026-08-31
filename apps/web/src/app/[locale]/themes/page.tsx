import { notFound } from 'next/navigation';
import Link from 'next/link';
import type { Metadata } from 'next';
import { buildAlternates, buildCanonical, isTravellerLocale } from '@aslivo/seo';
import { site } from '@/lib/site';
import { fetchEditorialIndex } from '@/lib/api';
import { visitorIp } from '@/lib/visitor';
import { EDITORIAL_COPY } from '@/components/editorial-body';

/**
 * The theme index (EF-143).
 *
 * The other half of the editorial structure. A destination page answers "I am
 * in Marrakech, what is there"; a theme page answers "I want to cook, where can
 * I", and the two intents rank on entirely different searches. Publishing only
 * one of them concedes half the traffic the SEO plan is built on.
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
    title: copy['themesTitle'],
    description: copy['themesIntro'],
    alternates: {
      canonical: buildCanonical(site.url, { locale, destination: 'themes' }),
      languages: Object.fromEntries(
        buildAlternates(site.url, { destination: 'themes' }).map((a) => [a.hreflang, a.href]),
      ),
    },
  };
}

export default async function ThemesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isTravellerLocale(locale)) notFound();

  const copy = EDITORIAL_COPY[locale];
  const forFor = await visitorIp();
  const pages = await fetchEditorialIndex('themes', locale, forFor);

  return (
    <main id="contenu" className="wide">
      <div className="section-head">
        <div>
          <h1>{copy['themesTitle']}</h1>
          <p className="muted">{copy['themesIntro']}</p>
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
                <Link href={`/${locale}/themes/${page.slug}/`}>{page.title}</Link>
              </h2>
              <p>{page.summary}</p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
