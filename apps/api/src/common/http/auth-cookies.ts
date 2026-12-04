import type { CookieOptions, Request, Response } from 'express';

/**
 * Browser sessions keep their tokens in httpOnly cookies, which page scripts
 * (and so any injected script) cannot read. Non-browser clients (tests, the
 * Tally connector, Swagger) keep using `Authorization: Bearer`.
 *
 * Config:
 *   AUTH_COOKIE_DOMAIN    optional, e.g. ".billsnbooks.in" when web and API are
 *                         on sibling subdomains
 *   AUTH_COOKIE_SAMESITE  strict | lax | none (default lax). Use "none" only
 *                         when web and API are on different registrable domains.
 */
export const ACCESS_COOKIE = 'bb_at';
export const REFRESH_COOKIE = 'bb_rt';

/** Header the web client sends to ask for cookie mode on login/register/invite. */
export const AUTH_MODE_HEADER = 'x-auth-mode';

/**
 * Custom header required on state-changing requests authenticated by cookie.
 * A cross-site page cannot add a custom header without a CORS preflight, and
 * the CORS allowlist rejects that preflight, so this blocks CSRF.
 */
export const CSRF_HEADER = 'x-requested-with';

const ACCESS_TTL_MS = 15 * 60 * 1000;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function baseOptions(): CookieOptions {
  const raw = (process.env.AUTH_COOKIE_SAMESITE || 'lax').toLowerCase();
  const sameSite: CookieOptions['sameSite'] =
    raw === 'strict' ? 'strict' : raw === 'none' ? 'none' : 'lax';
  return {
    httpOnly: true,
    // SameSite=None requires Secure; otherwise Secure in production only, so
    // local http://localhost development keeps working.
    secure: sameSite === 'none' || process.env.NODE_ENV === 'production',
    sameSite,
    domain: process.env.AUTH_COOKIE_DOMAIN || undefined,
  };
}

export function wantsCookieMode(req: Request): boolean {
  return String(req.headers[AUTH_MODE_HEADER] || '').toLowerCase() === 'cookie';
}

export function setAuthCookies(
  res: Response,
  tokens: { accessToken: string; refreshToken: string },
): void {
  const base = baseOptions();
  res.cookie(ACCESS_COOKIE, tokens.accessToken, { ...base, path: '/', maxAge: ACCESS_TTL_MS });
  // The refresh token is only ever sent to the auth endpoints.
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...base,
    path: '/v1/auth',
    maxAge: REFRESH_TTL_MS,
  });
}

export function clearAuthCookies(res: Response): void {
  const base = baseOptions();
  res.clearCookie(ACCESS_COOKIE, { ...base, path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...base, path: '/v1/auth' });
}

export function readCookie(req: Request, name: string): string | undefined {
  const value = (req as any).cookies?.[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
