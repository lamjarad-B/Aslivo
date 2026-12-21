import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AccessTokenClaims } from '@aslivo/contracts';
import { DATABASE, type Db } from '../database/database.module';

/**
 * Whether the account behind a session may still use it.
 *
 * Asked at every renewal. A refresh token used to be rotated on the strength
 * of the claims stored beside it, so an operator, a desk or a back-office
 * account suspended for cause kept renewing — every fifteen minutes, for as
 * long as it kept using the session — and suspension did not end anything.
 * The access-token denylist only covers the quarter of an hour in between;
 * this is what makes the end permanent.
 */
@Injectable()
export class PrincipalStatusService {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  async isActive(claims: AccessTokenClaims): Promise<boolean> {
    switch (claims.typ) {
      case 'ADMIN': {
        const rows = await this.db.execute<{ role: NonNullable<AccessTokenClaims['role']> }>(sql`
          SELECT role FROM admin_users
          WHERE id = ${claims.sub} AND status = 'ACTIVE' AND deleted_at IS NULL
        `);
        if (!rows[0]) return false;
        claims.role = rows[0].role;
        return true;
      }

      case 'OPERATOR': {
        // PENDING stays allowed: an operator signs in to upload the very
        // documents that get them verified.
        const rows = await this.db.execute<{ ok: boolean }>(sql`
          SELECT true AS ok FROM operators
          WHERE id = ${claims.sub} AND status IN ('PENDING', 'VERIFIED') AND deleted_at IS NULL
        `);
        return rows.length > 0;
      }

      case 'HOTEL_USER': {
        // The person and the establishment both: a suspended hotel's desk is
        // closed whoever is standing at it.
        const rows = await this.db.execute<{
          role: 'MANAGER' | 'RECEPTION';
        }>(sql`SELECT u.role FROM hotel_users u
          JOIN hotels h ON h.id = u.hotel_id
          WHERE u.id = ${claims.sub} AND u.status = 'ACTIVE' AND u.deleted_at IS NULL
            AND h.status = 'ACTIVE' AND h.id=${claims.hotelId ?? null}
        `);
        if (!rows[0]) return false;
        claims.hotelRole = rows[0].role;
        return true;
      }
      default:
        return false;
    }
  }
}
