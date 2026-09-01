import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { editorialPageSchema, type EditorialPageInput } from '@aslivo/contracts';
import { ApiException } from '../common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Public } from '../auth/decorators/public.decorator';
import { AllowPrincipals, RequireRoles } from '../auth/decorators/roles.decorator';
import { EditorialService, type EditorialPageDetail } from './editorial.service';

/**
 * Destination and theme pages, read by the traveller site (EF-143).
 *
 * Public and cached at the edge, like the rest of the catalogue: these are the
 * pages the marketing plan puts online in month 4 to rank by month 7, and a
 * page that needs a session to read is a page a crawler never sees.
 */
@ApiTags('catalog')
@Controller('editorial')
export class EditorialController {
  constructor(private readonly editorial: EditorialService) {}

  @Public()
  @Get(':kind')
  // Fifteen minutes at the edge, an hour stale-while-revalidate. Editorial copy
  // changes a few times a month; the freshness nobody would notice is worth the
  // origin traffic it saves.
  @Header('Cache-Control', 'public, max-age=300, s-maxage=900, stale-while-revalidate=3600')
  @ApiOperation({ summary: 'Published destination or theme pages' })
  async index(@Param('kind') kind: string, @Query('lang') lang = 'fr') {
    return this.editorial.published(parseKind(kind), normaliseLang(lang));
  }

  @Public()
  @Get(':kind/:slug')
  @Header('Cache-Control', 'public, max-age=300, s-maxage=900, stale-while-revalidate=3600')
  @ApiOperation({ summary: 'One published editorial page' })
  async page(@Param('kind') kind: string, @Param('slug') slug: string, @Query('lang') lang = 'fr') {
    const page = await this.editorial.bySlug(parseKind(kind), slug, normaliseLang(lang));

    // A draft and a slug that does not exist answer identically. Telling them
    // apart would let anyone enumerate pages the company has not published.
    if (!page) throw ApiException.notFound('Editorial page');

    return page;
  }
}

/**
 * Editorial pages, from the back office (EF-298).
 *
 * Separate controller rather than a role check inside the public one: these
 * routes read drafts and write copy that goes on a public page, and keeping
 * them on their own path means the public routes cannot grow a parameter that
 * exposes one.
 */
@ApiTags('admin')
@ApiBearerAuth()
@AllowPrincipals('ADMIN')
@Controller('admin/editorial')
export class EditorialAdminController {
  constructor(private readonly editorial: EditorialService) {}

  @Get()
  @RequireRoles('ADMIN', 'CONTENT')
  @ApiOperation({ summary: 'Every editorial page, drafts included' })
  async list() {
    return this.editorial.list();
  }

  @Get(':id')
  @RequireRoles('ADMIN', 'CONTENT')
  @ApiOperation({ summary: 'One page and all its translations' })
  async detail(@Param('id') id: string): Promise<EditorialPageDetail> {
    return this.editorial.detail(id);
  }

  @Post()
  @RequireRoles('ADMIN', 'CONTENT')
  @HttpCode(201)
  @ApiOperation({ summary: 'Creates a destination or theme page' })
  async create(@Body(new ZodValidationPipe(editorialPageSchema)) body: EditorialPageInput) {
    return this.editorial.save(body);
  }

  @Post(':id')
  @RequireRoles('ADMIN', 'CONTENT')
  @HttpCode(200)
  @ApiOperation({ summary: 'Replaces a page and its copy' })
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(editorialPageSchema)) body: EditorialPageInput,
  ) {
    return this.editorial.save(body, id);
  }

  @Delete(':id')
  @RequireRoles('ADMIN')
  @HttpCode(200)
  @ApiOperation({ summary: 'Removes a page' })
  async remove(@Param('id') id: string) {
    return this.editorial.remove(id);
  }
}

function parseKind(kind: string): 'DESTINATION' | 'THEME' {
  const map: Record<string, 'DESTINATION' | 'THEME'> = {
    destinations: 'DESTINATION',
    destination: 'DESTINATION',
    themes: 'THEME',
    theme: 'THEME',
  };

  const parsed = map[kind.toLowerCase()];
  if (!parsed) throw ApiException.notFound('Editorial page');

  return parsed;
}

/** Anything unrecognised reads as French, which is the site's own fallback. */
function normaliseLang(lang: string): string {
  return ['fr', 'en', 'es'].includes(lang) ? lang : 'fr';
}
