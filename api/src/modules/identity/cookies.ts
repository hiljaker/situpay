import type { ConfigService } from '@nestjs/config';
import type { CookieOptions } from 'express';

export const SESSION_COOKIE = 'situpay_session';

export function sessionCookieOptions(config: ConfigService): CookieOptions {
  const ttlDays = config.get<number>('SESSION_TTL_DAYS', 7);
  return {
    httpOnly: true,
    secure: config.get<boolean>('COOKIE_SECURE', false),
    sameSite: config.get<'lax' | 'strict' | 'none'>('COOKIE_SAMESITE', 'lax'),
    path: '/',
    maxAge: ttlDays * 24 * 60 * 60 * 1000,
  };
}

export function clearSessionCookieOptions(config: ConfigService): CookieOptions {
  const options = sessionCookieOptions(config);
  return {
    httpOnly: options.httpOnly,
    secure: options.secure,
    sameSite: options.sameSite,
    path: options.path,
  };
}
