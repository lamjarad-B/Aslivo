import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { PasswordService } from './password.service';
import { TotpService } from './totp.service';
import { OtpService } from './otp.service';
import { TokenService } from './token.service';
import { SessionRevocationService } from './session-revocation.service';
import { RateLimitService } from './rate-limit.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { FakeOtpSender, OTP_SENDER } from './messaging/otp-sender';
import { AuthController } from './auth.controller';

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => {
        const secret = process.env['JWT_SECRET'];

        // Refuse to start rather than fall back to a default. A predictable
        // signing key means anyone can mint an admin token.
        if (!secret || secret.length < 32) {
          throw new Error('JWT_SECRET is required and must be at least 32 characters.');
        }

        return {
          secret,
          signOptions: { issuer: 'aslivo', algorithm: 'HS256' as const },
          verifyOptions: {
            issuer: 'aslivo',
            // Pinned: without this, a token forged with `alg: none` would be
            // accepted by a permissive verifier.
            algorithms: ['HS256' as const],
          },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    PasswordService,
    TotpService,
    RateLimitService,
    OtpService,
    TokenService,
    SessionRevocationService,
    {
      provide: OTP_SENDER,
      // No real provider exists yet: the WhatsApp Business account needs a
      // verified business and approved templates, on their own timeline.
      useFactory: () => new FakeOtpSender(process.env['NODE_ENV'] ?? 'development'),
    },

    // Registered globally: every route is authenticated unless explicitly
    // marked @Public(). Opt-in protection fails silently — a new endpoint
    // added without the decorator would simply be open, and nothing would say so.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
  exports: [
    PasswordService,
    TotpService,
    OtpService,
    TokenService,
    SessionRevocationService,
    RateLimitService,
    // Exported so each surface owns its own sign-in routes — the operator space
    // in Phase 11, the concierge module in Phase 12 — while the adapter stays
    // configured in one place.
    OTP_SENDER,
  ],
})
export class AuthModule {}
