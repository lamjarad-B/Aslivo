/**
 * Shown when a page is requested with no connection and nothing cached.
 *
 * Static and self-contained: it must render from the service worker cache with
 * no network and no data of its own.
 */
export const dynamic = 'force-static';

export default function OfflinePage() {
  return (
    <html lang="fr">
      <body>
        <main>
          <h1>Vous êtes hors ligne</h1>
          <p>
            Cette page n’est pas disponible sans connexion. Votre bon d’échange, lui, reste
            consultable dès lors que vous l’avez ouvert une première fois.
          </p>
          <p lang="en">
            This page is unavailable offline. Your voucher remains readable once you have opened it
            at least once.
          </p>
        </main>
      </body>
    </html>
  );
}
