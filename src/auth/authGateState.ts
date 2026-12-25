import type { AuthenticatedUser, AuthStatus } from './authTypes';
import type { DataMode } from '../config/dataMode';

export type AuthGateView = 'content' | 'loading' | 'denied' | 'error' | 'login';

export function resolveAuthGateView(
  mode: DataMode | 'invalid',
  status: AuthStatus,
  user: AuthenticatedUser | null,
): AuthGateView {
  if (mode === 'invalid' || status === 'error') {
    return 'error';
  }

  if (status === 'loading') {
    return 'loading';
  }

  if (status === 'denied') {
    return 'denied';
  }

  if (status === 'authenticated') {
    const hasAdminRole = user?.roles.includes('ADMIN') ?? false;
    const isRegisteredDemoAccount =
      mode === 'demo' && user?.demoAccountType === 'registered' && user.roles.length === 0;
    const hasApiAccessScope = mode === 'demo' || (user?.hasApiAccessScope ?? false);

    return (hasAdminRole || isRegisteredDemoAccount) && hasApiAccessScope ? 'content' : 'denied';
  }

  return 'login';
}
