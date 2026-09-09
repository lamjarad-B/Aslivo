import { MARK } from '@aslivo/brand';

/**
 * The Aslivo sign: a horseshoe arch reduced to its silhouette.
 *
 * Marocaine by its structure rather than by its ornament, which is what keeps
 * it clear of the imagery the marketing plan proscribes — no zellige, no
 * lantern, no dune. It also says what Aslivo sells: not an activity, but the
 * entry into an experience.
 *
 * The path comes from @aslivo/brand so the header, the favicon and the printed
 * voucher are the same drawing rather than three copies of it. Only `height` is
 * set, in CSS; the width follows, because the charter forbids restretching the
 * proportion and fixing one dimension is how that rule is kept.
 *
 * A solid shape with no outline, gradient or interior detail — it has to stay
 * legible at 13 pixels at the top of a voucher and on a bad photocopy alike.
 */
export function AslivoMark({ title }: { title?: string }) {
  return (
    <svg
      viewBox={MARK.viewBox}
      role={title ? 'img' : undefined}
      // Decoration beside the logotype, which already names the brand: without
      // this a screen reader announces the company twice.
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      <path d={MARK.path} />
    </svg>
  );
}
