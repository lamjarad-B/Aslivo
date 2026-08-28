import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { AccessTokenClaims } from '@aslivo/contracts';
import { Principal } from './decorators/principal.decorator';

/**
 * Session introspection.
 *
 * The sign-in flows themselves land with the surfaces that use them — the
 * back-office in Phase 13, the operator space in Phase 11, the concierge module
 * in Phase 12. Building the endpoints now would mean shipping login routes with
 * no interface behind them and no way to exercise them end to end.
 *
 * This route exists because every client needs it from its first screen: after
 * a refresh, the application must learn who it is talking to without decoding a
 * token client-side.
 */
@ApiBearerAuth()
@Controller('auth')
export class AuthController {
  @Get('me')
  @ApiOperation({ summary: 'Returns the authenticated principal' })
  me(@Principal() principal: AccessTokenClaims): {
    id: string;
    type: AccessTokenClaims['typ'];
    role?: AccessTokenClaims['role'];
    hotelId?: string;
  } {
    // Only identity is returned. The token version and any future internal
    // claim stay server-side: a client has no use for them, and echoing
    // internals back is how they end up in logs and bug reports.
    return {
      id: principal.sub,
      type: principal.typ,
      ...(principal.role ? { role: principal.role } : {}),
      ...(principal.hotelId ? { hotelId: principal.hotelId } : {}),
    };
  }
}
