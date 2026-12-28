import { envSchema, validateEnv } from '../../src/platform/config/env';

describe('env validation', () => {
  it('applies safe defaults for a development environment', () => {
    const env = validateEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(8080);
    expect(env.WEB_ORIGINS).toEqual(['http://localhost:3000']);
    expect(env.COOKIE_SAMESITE).toBe('lax');
  });

  it('parses csv origins and boolean flags', () => {
    const parsed = envSchema.parse({
      WEB_ORIGINS: 'https://app.situpay.test, https://www.situpay.test',
      COOKIE_SECURE: 'true',
      COOKIE_SAMESITE: 'none',
    });
    expect(parsed.WEB_ORIGINS).toEqual(['https://app.situpay.test', 'https://www.situpay.test']);
    expect(parsed.COOKIE_SECURE).toBe(true);
    expect(parsed.COOKIE_SAMESITE).toBe('none');
  });

  it('fails fast with a readable message on invalid values', () => {
    expect(() => validateEnv({ PORT: '0', COOKIE_SAMESITE: 'invalid' })).toThrow(
      /Konfigurasi environment tidak valid/,
    );
  });
});
