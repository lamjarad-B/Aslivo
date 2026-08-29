import type { FastifyReply, FastifyRequest } from 'fastify';
import { REFRESH_TOKEN_TTL_SECONDS } from './token.service';

/**
 * Where the refresh token lives.
 *
 * An httpOnly cookie, never the response body. The distinction is the whole
 * point: a refresh token is valid for thirty days and mints access tokens for
 * an account that moves money, so a single cross-site scripting flaw anywhere
 * in the operator space must not be able to read it. JavaScript cannot see an
 * httpOnly cookie, which is the only property that actually holds under XSS —
 * `localStorage` and an in-memory variable are both readable by any script that
 * runs on the page.
 *
 * The access token stays in the body. It is deliberately short-lived precisely
 * so that it can be handled loosely.
 */

export const REFRESH_COOKIE = 'aslivo_refresh';

/**
 * Scoped to the two routes that consume it.
 *
 * A cookie sent with every API call is a cookie in every access log, every
 * proxy trace and every captured request. These are the only endpoints that
 * need it, so it goes nowhere else.
 */
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export function setRefreshCookie(
  reply: FastifyReply,
  token: string,
  nodeEnv: string | undefined,
): void {
  reply.setCookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    // Only omitted outside production, where the stack runs over plain http
    // and a Secure cookie would simply never be stored — leaving developers to
    // debug an empty cookie jar rather than a session.
    secure: nodeEnv === 'production',
    // No cross-site flow exists: each surface talks to the API behind its own
    // origin. Strict costs nothing here and removes the class entirely.
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_TOKEN_TTL_SECONDS,
  });
}

/**
 * Clears the cookie.
 *
 * Attributes have to match the ones it was set with, path included, or the
 * browser keeps the original and the sign-out silently does nothing.
 */
export function clearRefreshCookie(reply: FastifyReply, nodeEnv: string | undefined): void {
  reply.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: nodeEnv === 'production',
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  });
}

export function readRefreshCookie(request: FastifyRequest): string | null {
  return request.cookies[REFRESH_COOKIE] ?? null;
}
