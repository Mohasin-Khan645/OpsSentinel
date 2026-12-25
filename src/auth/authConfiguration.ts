import type {
  ApplicationRole,
  AuthEnvironment,
  AuthenticatedUser,
  CognitoConfiguration,
} from './authTypes';

const ROLE_GROUPS: Record<string, ApplicationRole> = {
  'OpsSentinel-Admin': 'ADMIN',
};

const ROLE_ORDER: ApplicationRole[] = ['ADMIN'];

function requiredValue(value: string | undefined, name: string): string {
  const normalizedValue = value?.trim() ?? '';

  if (!normalizedValue) {
    throw new Error(`Set ${name} before using Cognito authentication in AWS mode.`);
  }

  return normalizedValue;
}

function parseHostedDomain(value: string): string {
  const normalizedValue = value.trim();
  const domainUrl = new URL(
    normalizedValue.startsWith('https://') ? normalizedValue : `https://${normalizedValue}`,
  );

  if (
    domainUrl.protocol !== 'https:' ||
    domainUrl.username ||
    domainUrl.password ||
    domainUrl.port ||
    domainUrl.pathname !== '/' ||
    domainUrl.search ||
    domainUrl.hash
  ) {
    throw new Error('VITE_COGNITO_DOMAIN must be an HTTPS Cognito domain without a path.');
  }

  return domainUrl.hostname;
}

function parseRedirectUrl(value: string, name: string): string {
  const redirectUrl = new URL(value);
  const isLocalHttp =
    redirectUrl.protocol === 'http:' &&
    (redirectUrl.hostname === 'localhost' || redirectUrl.hostname === '127.0.0.1');

  if (
    (redirectUrl.protocol !== 'https:' && !isLocalHttp) ||
    redirectUrl.username ||
    redirectUrl.password ||
    redirectUrl.search ||
    redirectUrl.hash
  ) {
    throw new Error(`${name} must be an HTTPS URL, or an HTTP localhost URL for development.`);
  }

  return redirectUrl.toString();
}

export function createCognitoConfiguration(environment: AuthEnvironment): CognitoConfiguration {
  const authMode = environment.VITE_AUTH_MODE?.trim() ?? '';

  if (authMode !== 'cognito') {
    throw new Error(
      'Set VITE_AUTH_MODE=cognito to use AWS mode. Demo mode does not require Cognito.',
    );
  }

  const userPoolId = requiredValue(
    environment.VITE_COGNITO_USER_POOL_ID,
    'VITE_COGNITO_USER_POOL_ID',
  );
  const clientId = requiredValue(environment.VITE_COGNITO_CLIENT_ID, 'VITE_COGNITO_CLIENT_ID');
  const domain = parseHostedDomain(
    requiredValue(environment.VITE_COGNITO_DOMAIN, 'VITE_COGNITO_DOMAIN'),
  );
  const redirectSignIn = parseRedirectUrl(
    requiredValue(environment.VITE_COGNITO_REDIRECT_SIGN_IN, 'VITE_COGNITO_REDIRECT_SIGN_IN'),
    'VITE_COGNITO_REDIRECT_SIGN_IN',
  );
  const redirectSignOut = parseRedirectUrl(
    requiredValue(environment.VITE_COGNITO_REDIRECT_SIGN_OUT, 'VITE_COGNITO_REDIRECT_SIGN_OUT'),
    'VITE_COGNITO_REDIRECT_SIGN_OUT',
  );
  const region = requiredValue(environment.VITE_COGNITO_REGION, 'VITE_COGNITO_REGION');

  if (!userPoolId.startsWith(`${region}_`)) {
    throw new Error('VITE_COGNITO_USER_POOL_ID must belong to VITE_COGNITO_REGION.');
  }

  return {
    userPoolId,
    clientId,
    domain,
    redirectSignIn,
    redirectSignOut,
    region,
  };
}

export function rolesFromCognitoGroups(value: unknown): ApplicationRole[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const mappedRoles = new Set<ApplicationRole>();

  for (const group of value) {
    if (typeof group === 'string' && ROLE_GROUPS[group]) {
      mappedRoles.add(ROLE_GROUPS[group]);
    }
  }

  return ROLE_ORDER.filter((role) => mappedRoles.has(role));
}

function stringClaim(payload: Record<string, unknown>, claimName: string): string | null {
  const value = payload[claimName];

  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function displayNameFromClaims(payload: Record<string, unknown>): string | null {
  const name = stringClaim(payload, 'name');
  if (name) {
    return name;
  }

  const givenName = stringClaim(payload, 'given_name');
  const familyName = stringClaim(payload, 'family_name');
  const fullName = [givenName, familyName].filter(Boolean).join(' ');

  return fullName || stringClaim(payload, 'preferred_username');
}

export function userFromAccessToken(
  payload: Record<string, unknown>,
  nowSeconds = Math.floor(Date.now() / 1000),
  identityPayload: Record<string, unknown> = payload,
): AuthenticatedUser | null {
  const subject = payload.sub;
  const expiresAt = payload.exp;

  if (
    typeof subject !== 'string' ||
    !subject.trim() ||
    typeof expiresAt !== 'number' ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= nowSeconds
  ) {
    return null;
  }

  return {
    subject: subject.trim(),
    displayName: displayNameFromClaims(identityPayload),
    email: stringClaim(identityPayload, 'email'),
    roles: rolesFromCognitoGroups(payload['cognito:groups']),
    expiresAt,
    hasApiAccessScope:
      typeof payload.scope === 'string' &&
      payload.scope.split(/\s+/).includes('opssentinel-api/access'),
  };
}

export function isCognitoCallbackUrl(currentUrl: string, redirectUrl: string): boolean {
  const current = new URL(currentUrl);
  const redirect = new URL(redirectUrl);

  return current.origin === redirect.origin && current.pathname === redirect.pathname;
}
