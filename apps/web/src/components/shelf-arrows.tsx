'use client';

/**
 * The two round buttons at the end of a shelf heading (direction D).
 *
 * The only client component on the home page, and it is an addition rather
 * than the mechanism: the track is a plain overflow region that already scrolls
 * with a finger, a wheel, a trackpad and — because it takes focus — the arrow
 * keys. These buttons do the same thing with a pointer, on a screen with no
 * touch and no visible scrollbar, which is where a shelf otherwise looks like
 * it ends at the fourth card.
 *
 * They are rendered only where the browser can drive them, so nothing appears
 * that cannot act: without JavaScript the heading simply has no arrows, and the
 * shelf below it works exactly as before.
 */
export function ShelfArrows({
  targetId,
  previousLabel,
  nextLabel,
}: {
  /** The id of the `ul.shelf-track` these two buttons scroll. */
  targetId: string;
  previousLabel: string;
  nextLabel: string;
}) {
  // One card plus its gap, so a press moves the shelf by a whole tile and the
  // scroll snap lands on the next one rather than between two.
  const step = (direction: -1 | 1) => () => {
    const track = document.getElementById(targetId);
    if (!track) return;

    const card = track.querySelector('li');
    const width = card ? card.getBoundingClientRect().width + 14 : track.clientWidth;
    track.scrollBy({ left: direction * width, behavior: 'smooth' });
  };

  return (
    <span className="arrows">
      {/*
        The glyphs are decoration — each button's accessible name comes from
        aria-label, which says which shelf it moves rather than "previous"
        alone (WCAG 2.4.4).
      */}
      <button type="button" onClick={step(-1)} aria-label={previousLabel}>
        <span aria-hidden="true">←</span>
      </button>
      <button type="button" onClick={step(1)} aria-label={nextLabel}>
        <span aria-hidden="true">→</span>
      </button>
    </span>
  );
}
