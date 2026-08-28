const brandName = process.env['BRAND_NAME'] ?? 'Aslivo';

/**
 * Placeholder home page. Real destination, category and experience pages are
 * built in Phase 7, where SEO becomes an architectural constraint.
 */
export default function HomePage() {
  return (
    <main>
      <h1>{brandName}</h1>
      <p>Socle technique en place. Le site voyageur est construit en phase 7.</p>
    </main>
  );
}
