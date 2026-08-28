import type { Metadata } from 'next';
import type { ReactNode } from 'react';

const brandName = process.env['BRAND_NAME'] ?? 'Aslivo';

export const metadata: Metadata = {
  title: {
    default: brandName,
    template: `%s · ${brandName}`,
  },
  description:
    'Réservez des expériences et activités touristiques vérifiées au Maroc, à prix affiché.',
};

/**
 * Root layout. The `lang` attribute is set per-locale segment from Phase 7
 * onwards; until localised routing exists it stays French, the primary market
 * language, rather than being left unset.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
