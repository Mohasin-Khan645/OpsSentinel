import type { ApplicationRole } from '../auth/authTypes';
import type { Remediation } from '../types/models';

export function canApproveRemediation(roles: readonly ApplicationRole[]): boolean {
  return roles.includes('ADMIN') || roles.includes('APPROVER');
}

export function canManageOperationalSettings(roles: readonly ApplicationRole[]): boolean {
  return roles.includes('ADMIN');
}

export function canShowCancelAction(
  roles: readonly ApplicationRole[],
  authenticatedSubject: string | undefined,
  proposal: Pick<Remediation, 'requestedBy' | 'status'>,
): boolean {
  if (proposal.status !== 'Pending approval') {
    return false;
  }

  if (roles.includes('ADMIN')) {
    return true;
  }

  return (
    roles.includes('RESPONDER') &&
    Boolean(authenticatedSubject) &&
    proposal.requestedBy === authenticatedSubject
  );
}
