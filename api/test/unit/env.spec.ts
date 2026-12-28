import { envSchema, validateEnv } from '../../src/platform/config/env';

const databaseUrl = 'postgresql://situpay:situpay@localhost:5432/situpay?schema=public';
const sessionSecret = 'test-session-secret-at-least-32-characters';

describe('env validation', () => {
  it('applies safe defaults for a development environment', () => {
    const env = validateEnv({ DATABASE_URL: databaseUrl, SESSION_SECRET: sessionSecret });
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(8080);
    expect(env.WEB_ORIGINS).toEqual(['http://localhost:3000']);
    expect(env.COOKIE_SAMESITE).toBe('lax');
  });

  it('requires DATABASE_URL', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
  });

  it('parses csv origins and boolean flags', () => {
    const parsed = envSchema.parse({
      DATABASE_URL: databaseUrl,
      SESSION_SECRET: sessionSecret,
      WEB_ORIGINS: 'https://app.situpay.test, https://www.situpay.test',
      COOKIE_SECURE: 'true',
      COOKIE_SAMESITE: 'none',
    });
    expect(parsed.WEB_ORIGINS).toEqual(['https://app.situpay.test', 'https://www.situpay.test']);
    expect(parsed.COOKIE_SECURE).toBe(true);
    expect(parsed.COOKIE_SAMESITE).toBe('none');
  });

  it('fails fast with a readable message on invalid values', () => {
    expect(() =>
      validateEnv({
        DATABASE_URL: databaseUrl,
        SESSION_SECRET: sessionSecret,
        PORT: '0',
        COOKIE_SAMESITE: 'invalid',
      }),
    ).toThrow(/Konfigurasi environment tidak valid/);
  });
});
