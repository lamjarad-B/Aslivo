import type { ReactNode } from 'react';
import './globals.css';
import './home.css';

/**
 * Root layout.
 *
 * Deliberately minimal: the  attribute belongs to the locale segment,
 * which is the only place that knows which language is being served. Declaring
 * it here would force one language on every page.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
