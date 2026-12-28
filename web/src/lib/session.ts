export interface SessionOrganization {
  type?: string | null;
}

export type AuthenticatedHomePath = '/dashboard' | '/portal';

export function authenticatedHomePath(
  activeOrganization: SessionOrganization | null | undefined,
): AuthenticatedHomePath | null {
  if (!activeOrganization) {
    return null;
  }
  return activeOrganization.type === 'OWNER' ? '/portal' : '/dashboard';
}

export function authenticatedHomeLabel(path: AuthenticatedHomePath): string {
  return path === '/portal' ? 'Buka portal owner' : 'Buka dasbor';
}
