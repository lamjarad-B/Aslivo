import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'auth:isPublic';

/**
 * Opts a route out of authentication.
 *
 * Authentication is global by default, so this decorator is the only way a
 * route becomes public — which makes every public surface greppable and
 * reviewable in one command.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
