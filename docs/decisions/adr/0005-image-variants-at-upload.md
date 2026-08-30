# ADR-0005 — Responsive image renditions are generated at upload, not per request

- **Status**: Accepted
- **Date**: Phase 20 (post-V1 hardening)
- **Deciders**: Technical lead

## Context

The photographic charter (RG-103) enforces a **minimum** of 1600 px on the long edge, because an
image too small to crop is unusable across the layouts a listing appears in.

The traveller site lays those files out much smaller. `main` is capped at 42 rem with 1.5 rem of
padding, so the content column never exceeds 624 px. Catalogue cards sit in a
`minmax(16rem, 1fr)` grid — two tracks of roughly 300 CSS px on desktop; the fiche gallery uses
`minmax(12rem, 1fr)` — three tracks of about 197 px. A fiche carries at least five photographs.

Until now the pages served the original file at every one of those sizes. Measured on an image with
a photograph's entropy, a 2400×1600 JPEG weighs about 428 KiB and the catalogue card renders it at
640 device pixels, where 46 KiB suffices. A five-photograph fiche shipped roughly 2.1 MiB to display
about 45 KiB worth of pixels.

This is acceptance criterion 4 — Core Web Vitals green on mobile — and specifically the Largest
Contentful Paint. It is also the one metric the API's measured p95 of 42 ms cannot improve: ENF-04
measures what the server answers, LCP measures what the phone paints, and between them sit the
Moroccan mobile network and the size of the file.

## Decision

Renditions are generated **once, in the BullMQ worker, when a photograph is registered**, and stored
beside the original in object storage. Five widths (320, 480, 640, 960, 1280) in two delivery
formats (AVIF, WebP), never upscaling beyond the original.

The pages render a `<picture>` whose `<img>` still points at the original, so a photograph is
displayable the instant it is approved and gets lighter when the encoder catches up.

`sharp` performs the encoding, loaded lazily so only the worker process pays for libvips.

## Rationale

Encoding is paid once per photograph rather than once per visitor, and the objects stay static —
cacheable by any CDN placed in front of the bucket, with no application involvement.

The fallback ordering matters as much as the sizes. Treating "no renditions yet" as "serve the
original" rather than "serve nothing" is what keeps the catalogue correct during the seconds
between approval and encoding, and during any queue outage: the dispatcher deliberately swallows
enqueue failures, so an unreachable Redis costs a heavier photograph, never a refused upload.

## Alternatives rejected

| Alternative                              | Why rejected                                                                                                                                                                                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`next/image`**                         | Routes every catalogue photograph through the Next server to resize it, putting the whole catalogue's image traffic on the application. The photographs already sit on object storage reachable directly; adding a hop to make them smaller is a poor trade. |
| **On-the-fly resizing in the API**       | Same cost, on the process that must answer inside ENF-04's budget, and it makes response time depend on image dimensions. Also unbounded: the width comes from the caller.                                                                                   |
| **A third-party image CDN**              | Solves it well, and remains the right answer at scale. Rejected for now as a paid external dependency for a platform with no revenue yet, and one that would have to be configured per environment before criterion 4 could be measured at all.              |
| **Resizing in the browser**              | The download has already happened by then. It is the transfer that costs the LCP, not the decode.                                                                                                                                                            |
| **Lowering the charter's 1600 px floor** | Trades a fixable delivery problem for an unfixable source one. A small original cannot be enlarged, and the floor exists so a photograph survives every layout it appears in.                                                                                |

## Consequences

- `experience_media` gains `storage_key`, `variants` and `variants_generated_at` (migration 0015).
  The key is **stored** rather than derived from the public URL, because deriving it breaks the day
  the public origin changes — which is exactly what moving to a CDN would do.
- The API image carries libvips. The dynamic import keeps it out of the API process's memory, but
  not out of the image; the worker and the API share one image by ADR-0002.
- `pnpm prune --prod --no-optional` had to lose `--no-optional`: sharp ships its libvips binaries as
  optional dependencies, one per platform, and pruning them yields an image that throws
  `Could not load the sharp module` at runtime from a build that looked green.
- The bucket's `experiences/` prefix must allow anonymous reads — and the `vouchers/` prefix must
  not. See the production runbook; a bucket-wide policy would expose vouchers whose references come
  from a sequence.
- **The AVIF-before-WebP ordering is now settled by measurement**, on the demonstration set of real
  Wikimedia photographs rather than the synthetic image that first suggested otherwise. AVIF wins at
  every width — 14.0 KiB against 15.2 at 320px, 49.0 against 52.6 at 640, 182.7 against 200.8 at 1280. The synthetic image was blurred noise, which is close to the worst case for AVIF's intra
  prediction and nothing like a photograph. Measured reduction against the originals served before:
  **94 %** at the width a catalogue card actually renders.
- Criterion 4 is still not proven. This removes the defect that would have guaranteed its failure;
  it does not substitute for measuring on a real device with real content.
