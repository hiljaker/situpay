import { ConfigService } from '@nestjs/config';
import {
  clearSessionCookieOptions,
  sessionCookieOptions,
} from '../../src/modules/identity/cookies';

describe('Session cookie options', () => {
  it('uses HttpOnly + SameSite=Lax + Secure=false on local defaults', () => {
    const config = new ConfigService({});
    expect(sessionCookieOptions(config)).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  });

  it('uses SameSite=None + Secure=true for cross-domain production deployment', () => {
    const config = new ConfigService({
      COOKIE_SECURE: true,
      COOKIE_SAMESITE: 'none',
      SESSION_TTL_DAYS: 3,
    });
    expect(sessionCookieOptions(config)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
      maxAge: 3 * 24 * 60 * 60 * 1000,
    });
    expect(clearSessionCookieOptions(config)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
    });
  });
});
