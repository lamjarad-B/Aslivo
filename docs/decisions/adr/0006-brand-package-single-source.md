# ADR-0006 — The charte graphique lives in one package

- **Status**: Accepted
- **Date**: Phase 21 (post-V1 hardening)
- **Deciders**: Technical lead

## Context

The charte graphique (version 1.0, August 2026) arrived after five front-ends — the traveller
site, the operator space, the concierge desk, the back-office, the embeddable widget — and one PDF
renderer had each grown their own palette. They did not agree with each other: the concierge desk
had a blue for actions, the operator space had "no colour at all", the widget shipped a
terracotta, and none of them measured a contrast ratio anywhere.

The charter is explicit about what it is: "une direction, pas un livrable final". It derives the
whole system from one test — a voucher printed in black on ordinary paper and scanned in full
sun — and reserves the definitive drawing of the mark to a typographer. It also contradicts itself
in three places, which a stylesheet cannot leave unresolved.

## Decision

`@aslivo/brand` is the **only** definition of the identity in code. It holds the tokens as CSS
(`tokens.css`), the same values as TypeScript constants (`palette.ts`), the mark drawn from its
construction rules rather than pasted as a literal path (`mark.ts`), the availability gauge with its
thresholds and text/dot colour split (`availability.ts`), the two type families self-hosted through
`@fontsource` (`fonts.css`), and the shared chrome — reset, focus ring, lock-ups, gauge classes
(`base.css`). The SVG assets under `assets/` are build output of `mark.ts`, never hand-edited.

Every application imports it. Anything that can read a stylesheet imports `tokens.css`; anything
that cannot — the voucher renderer, the widget's shadow root, a favicon written to disk — imports the
constants. `brand.spec.ts` checks the CSS and the TypeScript against each other, and recomputes
every contrast ratio the comments claim, so the two cannot drift into two brands and a ratio cannot
quietly stop being true.

The three contradictions are settled here, each by a measurement:

| Contradiction                                                                                                                                                                                                                                                      | Resolution                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **The amber `#BA7517` fails AA as text** (3.57:1 on paper) while the charter's own rule — the seat count is always written beside the colour — puts amber text on the page.                                                                                        | Two fields, not one. `--aslivo-tension` keeps the charter's value for dots and fills (WCAG 1.4.11 asks 3:1). `--aslivo-tension-texte: #9A6313` is the same hue darkened until it clears 4.5:1 as running text (4.83:1 on paper, 4.52:1 on cream). |
| **The arch's construction rules cannot all hold.** Uprights at 0.9 r with a 1.4 r shaft give a proportion of 1.575, not the "1,43 exactement" the table fixes; and the charter's own sample path puts the uprights at 1.0 r, tangent to the circle — a round arch. | Rule 3 wins: it is the only figure the charter marks "exactement", and the one a viewer can see broken. The shaft is derived from it (1.14 r). Uprights and ratio are parameters in `mark.ts`, so the typographer changes a number, not a path.   |
| **Gris clair `#9B958B` measures 2.85:1 on paper**, and the charter sets its own meta line in it.                                                                                                                                                                   | Kept because the charter names it; restricted to what it can carry — disabled marks, decorative rules, never text. `--aslivo-gris: #6B665E` (5.46:1) is the lightest colour text may take.                                                        |

One more rule falls out of measurement rather than the document: the **focus ring is ink, not
sienne**. Actions are sienne, and a ring in a near-identical hue is invisible on exactly the element
that most needs it.

## Alternatives rejected

| Alternative                                                | Why rejected                                                                                                                                                                                                                           |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Paste the charter's `:root` block into each stylesheet** | Six copies that were already diverging before the charter existed. The first hotfix to one of them makes six brands again.                                                                                                             |
| **Google Fonts, as the charter's own HTML does**           | The traveller site serves `font-src 'self' data:`. A remote face is not slower, it is refused — silently, with a fallback to a system serif and nothing in any log. Self-hosting through `@fontsource` satisfies the policy unchanged. |
| **Paste the charter's sample SVG path for the mark**       | The sample path draws a round arch, not the overhung one the identity claim rests on. Drawing from the rules puts the disagreement somewhere a reader can see it, and leaves the typographer a parameter rather than a path to redraw. |
| **Resolve the amber by lightening the grounds**            | Moves the problem: a lighter cream changes every other ratio in the table, and the charter's grounds are what the print test was run on.                                                                                               |
| **A dark palette in the package**                          | The charter has none. The operator space needs one — a guide reads it after sunset — and builds it in the charter's terms locally, with its own measured ratios. It stays an application decision until the charter says otherwise.    |

## Consequences

- The source document is versioned at `docs/reference/source/ASLIVO-Charte-graphique.html`,
  transcribed rather than pasted because the supplied copy was UTF-8 read as Windows-1252.
- Green, amber and red are **reserved to the state of the seats**, in every application. A green
  commission figure, a green "saved" message or a green navigation highlight spends the one signal
  a receptionist has to read without reading a word. Where an application needs a positive tone
  outside the gauge, it takes the mark colour or ink.
- One radius, 2 px, on everything; no shadow token, and none is coming. The traveller site's
  `--shadow` and `--radius-lg` resolve to `none` and `2px` and survive as names only.
- The voucher renders in Helvetica, not Spectral and Archivo: `@react-pdf` embeds TrueType and
  `@fontsource` publishes woff2 only. Adding licensed `.ttf` files is a decision with a licence
  attached and is left open rather than slipped in.
- Nothing here is a definitive drawing. The name is not yet registered (OMPIC, classes 35, 39, 41,
  42), and the letterforms of the logotype belong to a typographer. What this package gives them is
  every number that was decided, and why.
