import { describe, expect, it } from 'vitest';
import { authenticatedHomeLabel, authenticatedHomePath } from './session';

describe('session helpers', () => {
  it('maps active organization type to the right default page', () => {
    expect(authenticatedHomePath(null)).toBeNull();
    expect(authenticatedHomePath(undefined)).toBeNull();
    expect(authenticatedHomePath({ type: 'CONTRACTOR' })).toBe('/dashboard');
    expect(authenticatedHomePath({ type: 'OWNER' })).toBe('/portal');
    expect(authenticatedHomePath({ type: null })).toBe('/dashboard');
  });

  it('returns action labels for authenticated pages', () => {
    expect(authenticatedHomeLabel('/dashboard')).toBe('Buka dasbor');
    expect(authenticatedHomeLabel('/portal')).toBe('Buka portal owner');
  });
});
