import type { AuthenticatedUser } from '../auth/authTypes';
import type { DataMode } from '../config/dataMode';

export interface ProfileDetail {
  label: string;
  value: string;
  monospace?: boolean;
}

export interface ProfileDetails {
  account: ProfileDetail[];
  access: ProfileDetail[];
}

export function createProfileDetails(user: AuthenticatedUser, mode: DataMode): ProfileDetails {
  const isDemo = mode === 'demo';
  const isRegisteredDemoAccount = isDemo && user.demoAccountType === 'registered';

  return {
    account: [
      {
        label: 'Display name',
        value: user.displayName ?? (isDemo ? 'Not configured' : 'Not provided by Cognito'),
      },
      {
        label: 'Email',
        value: user.email ?? (isDemo ? 'Not configured' : 'Not provided by Cognito'),
      },
      {
        label: 'Account role',
        value: user.roles.includes('ADMIN')
          ? 'ADMIN'
          : isRegisteredDemoAccount
            ? 'No privileged role · read-only demo'
            : 'No application role',
      },
      {
        label: 'Authentication',
        value: isDemo ? 'Local Demo Authentication' : 'Amazon Cognito',
      },
      {
        label: 'User ID',
        value: user.subject,
        monospace: true,
      },
    ],
    access: [
      {
        label: 'Data mode',
        value: isDemo ? 'Local demo data' : 'AWS API',
      },
      {
        label: 'Application role',
        value: user.roles.includes('ADMIN') ? 'OpsSentinel-Admin' : 'None · read-only demo',
      },
      {
        label: 'API scope',
        value: isDemo
          ? 'Not available to local demo authentication'
          : user.hasApiAccessScope
            ? 'opssentinel-api/access'
            : 'Not granted',
      },
      {
        label: 'Profile editing',
        value: 'Not supported by the current API',
      },
    ],
  };
}
