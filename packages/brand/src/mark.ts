/**
 * The Aslivo sign: a horseshoe arch reduced to its silhouette.
 *
 * Drawn from the charter's construction rules rather than pasted as a literal
 * path, because those rules do not agree with one another and the disagreement
 * has to live somewhere a reader can see it.
 *
 * The charter states three things about the geometry:
 *
 *   1. the uprights stand 0.9 r either side of the centre and meet the circle
 *      *below* its diameter — the overhang, which is the whole identity claim
 *      ("marocaine par sa structure et non par son ornement");
 *   2. the shaft measures 1.4 r below the springing point;
 *   3. the height/width proportion is "1,43 exactement, jamais réétirée".
 *
 * They are mutually inconsistent: 0.9 r uprights with a 1.4 r shaft produce a
 * proportion of 1.575, not 1.43. (The charter's own sample path is inconsistent
 * a second way — its uprights sit at 1.0 r, tangent to the circle, which draws
 * a plain round arch with no overhang at all.)
 *
 * Rule 3 wins here and the shaft is derived from it, for two reasons: it is the
 * only one the charter marks "exactement", and it is the one a viewer can
 * actually see being broken. The shaft that falls out is 1.14 r. Both other
 * rules are parameters below, so a typographer settling the definitive drawing
 * changes a number rather than a path — which is what the charter reserves to
 * them.
 */

/** Half-width of the uprights, as a share of the circle's radius. Below 1 to overhang. */
export const UPRIGHT_RATIO = 0.9;

/** Height ÷ width. The charter's one exact figure. */
export const ASPECT_RATIO = 1.43;

/** Clear space on all four sides, as a share of the radius. */
export const PROTECTION_RATIO = 0.5;

/** Smallest legible sizes, from the charter's rules table. */
export const MIN_HEIGHT_PRINT_MM = 6;
export const MIN_HEIGHT_SCREEN_PX = 16;

/** The arch inside a circular avatar, as a share of the disc's diameter. */
export const AVATAR_RATIO = 0.62;

export interface MarkGeometry {
  /** Bounding-box width in view units. */
  width: number;
  /** Bounding-box height in view units — always `width * ASPECT_RATIO`. */
  height: number;
  /** Circle radius. */
  radius: number;
  /** Circle centre. */
  centre: { x: number; y: number };
  /** Where the uprights meet the circle. Below the centre: that is the overhang. */
  springingY: number;
  /** Upright length below the springing point, in view units. */
  shaft: number;
  /** `shaft / radius` — the charter's rule 2, as actually drawn. */
  shaftRatio: number;
  viewBox: string;
  path: string;
}

const round = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * Build the sign at a chosen view width.
 *
 * The default of 100 makes the viewBox read "0 0 100 143", so the proportion
 * the charter fixes is legible in the markup instead of hiding in a decimal.
 */
export function markGeometry(width = 100): MarkGeometry {
  const radius = width / (2 * UPRIGHT_RATIO);
  const height = width * ASPECT_RATIO;
  const centre = { x: width / 2, y: radius };

  // Where an upright at 0.9 r crosses the circle, measured down from the centre.
  const overhang = radius * Math.sqrt(1 - UPRIGHT_RATIO ** 2);
  const springingY = radius + overhang;
  const shaft = height - springingY;

  // Bottom-left, up the left upright, over the top, down the right upright.
  // The large-arc flag is 1 because an overhung arch sweeps more than 180°;
  // that flag is the difference between this sign and a plain round arch.
  const path =
    `M0 ${round(height)} L0 ${round(springingY)} ` +
    `A${round(radius)} ${round(radius)} 0 1 1 ${round(width)} ${round(springingY)} ` +
    `L${round(width)} ${round(height)} Z`;

  return {
    width: round(width),
    height: round(height),
    radius: round(radius),
    centre: { x: round(centre.x), y: round(centre.y) },
    springingY: round(springingY),
    shaft: round(shaft),
    shaftRatio: round(shaft / radius),
    viewBox: `0 0 ${round(width)} ${round(height)}`,
    path,
  };
}

/** The canonical geometry. Import this rather than recomputing per call site. */
export const MARK = markGeometry();

/**
 * The sign as standalone SVG markup.
 *
 * For the surfaces that cannot import a component — the embeddable widget's
 * shadow root, an email, a favicon written to disk. React callers build their
 * own element from `MARK.path`.
 *
 * A solid shape with no outline and no interior detail: it survives 13 pixels
 * wide at the top of a voucher and a bad photocopy alike, which is the test the
 * charter derives everything else from.
 */
export function markSvg(fill: string, options: { height?: number; title?: string } = {}): string {
  const { height, title } = options;
  const width = height === undefined ? undefined : (height / MARK.height) * MARK.width;

  const size =
    height === undefined ? '' : ` width="${round(width as number)}" height="${round(height)}"`;
  const label = title
    ? `><title>${title}</title><path d="${MARK.path}" fill="${fill}"/></svg>`
    : ` aria-hidden="true"><path d="${MARK.path}" fill="${fill}"/></svg>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK.viewBox}"${size}${label}`;
}
