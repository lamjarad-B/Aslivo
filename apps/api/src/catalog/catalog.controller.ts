import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  catalogDeparturesSchema,
  catalogCategoriesQuerySchema,
  catalogNearbySchema,
  catalogDetailQuerySchema,
  catalogSearchSchema,
  mapViewportSchema,
  placeSearchSchema,
  relatedQuerySchema,
  slugSchema,
  type CatalogDepartures,
  type CatalogCategoriesQuery,
  type CatalogDetailQuery,
  type CatalogNearby,
  type CatalogSearch,
  type MapViewport,
  type PlaceSearch,
  type RelatedQuery,
} from '@aslivo/contracts';
import { ApiException, ClientIp } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { RATE_LIMITS, RateLimitService } from '../auth/rate-limit.service';
import {
  CatalogService,
  type CatalogCard,
  type CatalogCategory,
  type CatalogActivity,
  type CatalogCity,
  type DisplayCurrency,
  type CatalogDetail,
  type CatalogPage,
  type Departure,
  type NearbyCard,
} from './catalog.service';
import { GeocodingService, type Place } from './geocoding.service';

/**
 * The public catalogue (EF-140 to EF-147).
 *
 * Anonymous, and therefore rate-limited per address: this is the widest surface
 * in the product and the only one an unauthenticated caller can iterate over.
 * The limit is generous enough that no reader will meet it and tight enough
 * that scraping the whole catalogue costs time.
 *
 * Cache headers matter as much as the queries. A catalogue page that revalidates
 * on every request cannot meet the Core Web Vitals budget in acceptance
 * criterion 4, and search engines re-crawl these URLs constantly.
 */
@ApiTags('catalog')
@Public()
@Controller('catalog')
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly geocoding: GeocodingService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Get('experiences')
  @ApiOperation({ summary: 'Search the published catalogue (EF-140, EF-141)' })
  // Short shared cache, longer stale window. A listing changing price or going
  // out of stock within the minute is acceptable on a search page; a blank page
  // while the cache refills is not.
  @Header('Cache-Control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=600')
  async search(
    @Query(new ZodValidationPipe(catalogSearchSchema)) query: CatalogSearch,
    @ClientIp() clientIp: string,
  ): Promise<CatalogPage> {
    await this.rateLimit.consume('catalog-search', clientIp, RATE_LIMITS.catalogPublic);

    // Caught here rather than in the schema: Zod validates each bound on its
    // own, and an inverted pair is only wrong as a pair. Left to the query it
    // returns an empty page, which reads as "nothing matches" rather than
    // "you asked for nothing".
    if (
      query.minPriceCents !== undefined &&
      query.maxPriceCents !== undefined &&
      query.minPriceCents > query.maxPriceCents
    ) {
      throw ApiException.validation([
        { path: 'maxPriceCents', message: 'maxPriceCents must be at least minPriceCents' },
      ]);
    }

    return this.catalog.search(query);
  }

  @Get('experiences/:slug')
  @ApiOperation({ summary: 'One experience, in the traveller’s language (EF-142)' })
  @Header('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=3600')
  async detail(
    @Param('slug') slug: string,
    @Query(new ZodValidationPipe(catalogDetailQuerySchema)) query: CatalogDetailQuery,
    @ClientIp() clientIp: string,
  ): Promise<CatalogDetail> {
    await this.rateLimit.consume('catalog-detail', clientIp, RATE_LIMITS.catalogPublic);

    return this.catalog.detail(parseSlug(slug), query.lang);
  }

  @Get('experiences/:slug/related')
  @ApiOperation({ summary: 'What else this traveller might book (EF-145)' })
  // Cached like the fiche it sits on: the ranking moves with ratings and
  // availability, neither of which changes minute to minute.
  @Header('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=3600')
  async related(
    @Param('slug') slug: string,
    @Query(new ZodValidationPipe(relatedQuerySchema)) query: RelatedQuery,
    @ClientIp() clientIp: string,
  ): Promise<CatalogCard[]> {
    await this.rateLimit.consume('catalog-related', clientIp, RATE_LIMITS.catalogPublic);

    return this.catalog.related(parseSlug(slug), query.lang, query.limit);
  }

  @Get('currencies')
  @ApiOperation({ summary: 'Currencies prices may be displayed in (EF-165, RG-164)' })
  // Cached hard, and deliberately: rates are entered by hand and move on the
  // scale of a week, so an hour of staleness costs nothing while a request per
  // page view for four numbers costs every visitor.
  @Header('Cache-Control', 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400')
  async currencies(@ClientIp() clientIp: string): Promise<DisplayCurrency[]> {
    await this.rateLimit.consume('catalog-currencies', clientIp, RATE_LIMITS.catalogPublic);
    return this.catalog.displayCurrencies();
  }

  @Get('categories')
  @ApiOperation({ summary: 'Categories with published experiences, optionally in one city' })
  // An hour. The set of categories changes when the platform adds one, which is
  // a deliberate act a few times a year, not something inventory moves.
  @Header('Cache-Control', 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400')
  async categories(
    @Query(new ZodValidationPipe(catalogCategoriesQuerySchema)) query: CatalogCategoriesQuery,
    @ClientIp() clientIp: string,
  ): Promise<CatalogCategory[]> {
    await this.rateLimit.consume('catalog-categories', clientIp, RATE_LIMITS.catalogPublic);

    return this.catalog.categories(query.lang, query.city);
  }

  @Get('cities')
  @ApiOperation({ summary: 'Departure cities with something bookable in them' })
  // The same hour as the categories beside it: this list moves when a city
  // gains or loses its last listing, not when a seat is sold.
  @Header('Cache-Control', 'public, max-age=600, s-maxage=3600, stale-while-revalidate=86400')
  async cities(@ClientIp() clientIp: string): Promise<CatalogCity[]> {
    await this.rateLimit.consume('catalog-cities', clientIp, RATE_LIMITS.catalogPublic);

    return this.catalog.cities();
  }

  @Get('activity')
  @ApiOperation({ summary: 'Bookings confirmed over the last seven days, as one number' })
  // Fifteen minutes. It is a week-long window: a fresher figure would be the
  // same figure, bought with a query on every home render.
  @Header('Cache-Control', 'public, max-age=300, s-maxage=900, stale-while-revalidate=3600')
  async activity(@ClientIp() clientIp: string): Promise<CatalogActivity> {
    await this.rateLimit.consume('catalog-activity', clientIp, RATE_LIMITS.catalogPublic);

    return this.catalog.activity();
  }

  @Get('map')
  @ApiOperation({ summary: 'Meeting points inside a viewport (EF-146)' })
  // Short: the pins carry a price and an availability condition, and a map
  // showing a departure that filled an hour ago sends someone to an empty
  // calendar.
  @Header('Cache-Control', 'public, max-age=120, s-maxage=300')
  async map(
    @Query(new ZodValidationPipe(mapViewportSchema)) query: MapViewport,
    @ClientIp() clientIp: string,
  ) {
    await this.rateLimit.consume('catalog-map', clientIp, RATE_LIMITS.catalogPublic);

    return this.catalog.mapPins(query);
  }

  @Get('nearby')
  @ApiOperation({ summary: 'What is bookable around one point, nearest first (EF-146)' })
  // The same two minutes as the map beside it, and for the same reason: these
  // carry a price and an availability condition.
  @Header('Cache-Control', 'public, max-age=120, s-maxage=300')
  async nearby(
    @Query(new ZodValidationPipe(catalogNearbySchema)) query: CatalogNearby,
    @ClientIp() clientIp: string,
  ): Promise<NearbyCard[]> {
    await this.rateLimit.consume('catalog-nearby', clientIp, RATE_LIMITS.catalogPublic);

    return this.catalog.nearby(query);
  }

  @Get('places')
  @ApiOperation({ summary: 'Resolve an address to a point (EF-146)' })
  // A day. An address does not move, and this is the one catalogue route whose
  // answer is bought from somebody else — every response a cache can serve is a
  // request that never leaves the platform.
  @Header('Cache-Control', 'public, max-age=3600, s-maxage=86400')
  async places(
    @Query(new ZodValidationPipe(placeSearchSchema)) query: PlaceSearch,
    @ClientIp() clientIp: string,
  ): Promise<Place[]> {
    await this.rateLimit.consume('catalog-places', clientIp, RATE_LIMITS.catalogGeocode);

    return this.geocoding.search(query);
  }

  @Get('experiences/:slug/departures')
  @ApiOperation({ summary: 'Bookable departures, priced for the party (EF-143)' })
  // Never cached publicly. Seat counts move under concurrency, and a CDN
  // handing a stale count to fifty readers at once is how fifty people are
  // shown a departure that has been full for a minute.
  @Header('Cache-Control', 'no-store')
  async departures(
    @Param('slug') slug: string,
    @Query(new ZodValidationPipe(catalogDeparturesSchema)) query: CatalogDepartures,
    @ClientIp() clientIp: string,
  ): Promise<Departure[]> {
    await this.rateLimit.consume('catalog-departures', clientIp, RATE_LIMITS.catalogPublic);

    return this.catalog.departures(parseSlug(slug), query);
  }
}

/**
 * Validated rather than trusted.
 *
 * A path parameter reaches the query as a bound value, so this is not about
 * injection — it is about refusing a 200-character path before it becomes a
 * database round trip, on the one route anybody can call in a loop.
 */
function parseSlug(raw: string): string {
  const parsed = slugSchema.safeParse(raw);
  if (!parsed.success) throw ApiException.notFound('Experience');
  return parsed.data;
}
