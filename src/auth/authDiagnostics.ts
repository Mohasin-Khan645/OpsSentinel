import type { AuthenticatedUser, CognitoConfiguration, CognitoSession } from './authTypes';

interface GroupClaimDiagnostic {
  present: boolean;
  format: string;
  names: string[];
}

export interface AuthSessionDiagnostic {
  phase: 'initial-session' | 'forced-refresh-session' | 'forced-refresh-failed';
  accessTokenExists: boolean;
  idTokenExists: boolean;
  accessTokenContainsCognitoGroups: boolean;
  idTokenContainsCognitoGroups: boolean;
  accessGroupClaim: GroupClaimDiagnostic;
  idGroupClaim: GroupClaimDiagnostic;
  adminGroupDetected: boolean;
  requiredApiScopeDetected: boolean;
  accessIssuerMatchesConfiguredPool: boolean;
  idIssuerMatchesConfiguredPool: boolean;
  accessClientIdMatchesConfiguration: boolean;
  idClientIdMatchesConfiguration: boolean;
  configuredUserPoolId: string;
  configuredClientId: string;
  configuredUserPoolIdMatchesStaging: boolean;
  configuredClientIdMatchesStaging: boolean;
  roleMappingReturnsAdmin: boolean;
}

export type RoleAuthorizationRejectCheck =
  | 'access_token_missing'
  | 'session_claim_validation'
  | 'cognito_groups_missing'
  | 'supported_group_missing'
  | 'required_api_scope_missing'
  | 'none';

export interface RoleAuthorizationDiagnostic {
  accessTokenExists: boolean;
  cognitoGroupsClaimExists: boolean;
  groupNames: string[];
  requiredApiScopeExists: boolean;
  rejectedCheck: RoleAuthorizationRejectCheck;
}

export interface StagingAuthDiagnosticConfiguration {
  mode: string;
  userPoolId?: string;
  clientId?: string;
}

export type AuthInitializationPhase =
  | 'configuration'
  | 'callback-detection'
  | 'client-import'
  | 'client-setup'
  | 'oauth-callback'
  | 'session-restoration';

export interface AuthInitializationDiagnostic {
  phase: AuthInitializationPhase;
  errorName: string;
  errorCode?: string;
}

export function createRoleAuthorizationDiagnostic(
  session: CognitoSession,
  user: AuthenticatedUser | null,
): RoleAuthorizationDiagnostic {
  const accessToken = session.tokens?.accessToken;
  const payload = accessToken?.payload;
  const cognitoGroupsClaimExists =
    payload !== undefined && Object.prototype.hasOwnProperty.call(payload, 'cognito:groups');
  const groups = payload?.['cognito:groups'];
  const groupNames = Array.isArray(groups)
    ? groups.filter((group): group is string => typeof group === 'string')
    : [];
  const requiredApiScopeExists =
    typeof payload?.scope === 'string' &&
    payload.scope.split(/\s+/).includes('opssentinel-api/access');

  let rejectedCheck: RoleAuthorizationRejectCheck = 'none';

  if (!accessToken) {
    rejectedCheck = 'access_token_missing';
  } else if (!user) {
    rejectedCheck = 'session_claim_validation';
  } else if (!cognitoGroupsClaimExists) {
    rejectedCheck = 'cognito_groups_missing';
  } else if (user.roles.length === 0) {
    rejectedCheck = 'supported_group_missing';
  } else if (!requiredApiScopeExists) {
    rejectedCheck = 'required_api_scope_missing';
  }

  return {
    accessTokenExists: Boolean(accessToken),
    cognitoGroupsClaimExists,
    groupNames,
    requiredApiScopeExists,
    rejectedCheck,
  };
}

function safeErrorIdentifier(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(value)) {
    return undefined;
  }

  return value;
}

export function createAuthInitializationDiagnostic(
  phase: AuthInitializationPhase,
  error: unknown,
): AuthInitializationDiagnostic {
  const errorDetails =
    typeof error === 'object' && error !== null
      ? (error as { name?: unknown; code?: unknown })
      : undefined;
  const errorName = safeErrorIdentifier(errorDetails?.name) ?? 'UnknownError';
  const errorCode = safeErrorIdentifier(errorDetails?.code);

  return {
    phase,
    errorName,
    ...(errorCode ? { errorCode } : {}),
  };
}

function describeGroupClaim(payload?: Record<string, unknown>): GroupClaimDiagnostic {
  if (!payload || !Object.prototype.hasOwnProperty.call(payload, 'cognito:groups')) {
    return {
      present: false,
      format: 'missing',
      names: [],
    };
  }

  const groupClaim = payload['cognito:groups'];

  if (Array.isArray(groupClaim)) {
    const names = groupClaim.filter((group): group is string => typeof group === 'string');

    return {
      present: true,
      format: names.length === groupClaim.length ? 'string[]' : 'mixed array',
      names,
    };
  }

  return {
    present: true,
    format: groupClaim === null ? 'null' : typeof groupClaim,
    names: [],
  };
}

function claimMatchesClientId(value: unknown, clientId: string): boolean {
  return value === clientId || (Array.isArray(value) && value.includes(clientId));
}

export function createAuthSessionDiagnostic(
  phase: AuthSessionDiagnostic['phase'],
  session: CognitoSession,
  configuration: CognitoConfiguration,
  user: AuthenticatedUser | null,
  stagingConfiguration: StagingAuthDiagnosticConfiguration,
): AuthSessionDiagnostic {
  const accessToken = session.tokens?.accessToken;
  const idToken = session.tokens?.idToken;
  const accessGroups = describeGroupClaim(accessToken?.payload);
  const idGroups = describeGroupClaim(idToken?.payload);
  const expectedIssuer = `https://cognito-idp.${configuration.region}.amazonaws.com/${configuration.userPoolId}`;
  const accessGroupNames = new Set(accessGroups.names);
  const idGroupNames = new Set(idGroups.names);

  return {
    phase,
    accessTokenExists: Boolean(accessToken),
    idTokenExists: Boolean(idToken),
    accessTokenContainsCognitoGroups: accessGroups.present,
    idTokenContainsCognitoGroups: idGroups.present,
    accessGroupClaim: accessGroups,
    idGroupClaim: idGroups,
    adminGroupDetected:
      accessGroupNames.has('OpsSentinel-Admin') || idGroupNames.has('OpsSentinel-Admin'),
    requiredApiScopeDetected:
      typeof accessToken?.payload.scope === 'string' &&
      accessToken.payload.scope.split(/\s+/).includes('opssentinel-api/access'),
    accessIssuerMatchesConfiguredPool: accessToken?.payload.iss === expectedIssuer,
    idIssuerMatchesConfiguredPool: idToken?.payload.iss === expectedIssuer,
    accessClientIdMatchesConfiguration: accessToken?.payload.client_id === configuration.clientId,
    idClientIdMatchesConfiguration: claimMatchesClientId(
      idToken?.payload.aud,
      configuration.clientId,
    ),
    configuredUserPoolId: configuration.userPoolId,
    configuredClientId: configuration.clientId,
    configuredUserPoolIdMatchesStaging:
      stagingConfiguration.mode === 'staging' &&
      stagingConfiguration.userPoolId === configuration.userPoolId,
    configuredClientIdMatchesStaging:
      stagingConfiguration.mode === 'staging' &&
      stagingConfiguration.clientId === configuration.clientId,
    roleMappingReturnsAdmin: user?.roles.includes('ADMIN') ?? false,
  };
}
