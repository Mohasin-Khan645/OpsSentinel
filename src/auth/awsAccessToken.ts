import type { AuthenticatedUser, AuthStatus, CognitoClient } from './authTypes';
import type { DataMode } from '../config/dataMode';

export async function getAuthorizedAwsAccessToken(
  mode: DataMode | 'invalid',
  status: AuthStatus,
  user: AuthenticatedUser | null,
  client: CognitoClient | null,
): Promise<string> {
  const hasAdminRole = user?.roles.includes('ADMIN') ?? false;
  const hasRequiredScope = user?.hasApiAccessScope ?? false;

  if (mode !== 'aws' || status !== 'authenticated' || !hasAdminRole || !hasRequiredScope) {
    throw new Error('An authorized Cognito session is required for AWS API access.');
  }

  if (!client) {
    throw new Error('Cognito authentication is not initialized.');
  }

  return client.getAccessToken();
}
