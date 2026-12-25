import type { AuthenticatedUser, AuthStatus } from '../auth/authTypes';
import type { DataMode } from '../config/dataMode';

interface WorkspaceIdentity {
  mode: DataMode | 'invalid';
  status: AuthStatus;
  user: AuthenticatedUser | null;
}

const RESPONDER_PAGES = new Set(['/infrastructure', '/events', '/recovery']);

export function canAccessWorkspacePage(path: string, identity: WorkspaceIdentity): boolean {
  if (!RESPONDER_PAGES.has(path) && path !== '/remediation' && path !== '/audit') {
    return true;
  }

  if (identity.status !== 'authenticated' || !identity.user) {
    return false;
  }

  const roles = identity.user.roles;
  const isAdmin = roles.includes('ADMIN');
  const isResponder = roles.includes('RESPONDER');
  const isApprover = roles.includes('APPROVER');
  const isRegisteredDemoUser =
    identity.mode === 'demo' && identity.user.demoAccountType === 'registered';

  if (RESPONDER_PAGES.has(path)) {
    return isAdmin || isResponder || isRegisteredDemoUser;
  }

  if (path === '/remediation') {
    return isAdmin || isResponder || isApprover || isRegisteredDemoUser;
  }

  return isAdmin || isRegisteredDemoUser;
}
