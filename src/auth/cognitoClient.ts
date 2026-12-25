import 'aws-amplify/auth/enable-oauth-listener';
import { Amplify, type ResourcesConfig } from 'aws-amplify';
import { fetchAuthSession, signInWithRedirect, signOut as amplifySignOut } from 'aws-amplify/auth';
import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito';
import { Hub, sessionStorage } from 'aws-amplify/utils';
import type {
  AuthenticatedUser,
  CognitoAccessToken,
  CognitoClient,
  CognitoConfiguration,
  CognitoSession,
} from './authTypes';
import { createRoleAuthorizationDiagnostic } from './authDiagnostics';
import { userFromAccessToken } from './authConfiguration';

interface CognitoSdk {
  configure(configuration: ResourcesConfig): void;
  useSessionStorage(): void;
  fetchAuthSession(options?: { forceRefresh?: boolean }): Promise<CognitoSession>;
  signInWithRedirect(): Promise<void>;
  signOut(options: { global: boolean; oauth: { redirectUrl: string } }): Promise<void>;
  listen(listener: (event: string, data: unknown) => void): () => void;
}

const amplifySdk: CognitoSdk = {
  configure(configuration) {
    Amplify.configure(configuration);
  },
  useSessionStorage() {
    cognitoUserPoolsTokenProvider.setKeyValueStorage(sessionStorage);
  },
  fetchAuthSession,
  signInWithRedirect,
  signOut(options) {
    return amplifySignOut(options);
  },
  listen(listener) {
    return Hub.listen('auth', ({ payload }) => {
      const data = 'data' in payload ? payload.data : undefined;
      listener(payload.event, data);
    });
  },
};

function waitForRedirectCompletion(sdk: CognitoSdk): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      unsubscribe();
      reject(
        new Error('Cognito sign-in did not complete. Return to the login screen and try again.'),
      );
    }, 20000);

    const unsubscribe = sdk.listen((event) => {
      if (event === 'signInWithRedirect') {
        window.clearTimeout(timeout);
        unsubscribe();
        resolve();
      } else if (event === 'signInWithRedirect_failure') {
        window.clearTimeout(timeout);
        unsubscribe();
        reject(new Error('Cognito could not complete the sign-in redirect.'));
      }
    });
  });
}

function readAccessToken(session: CognitoSession): CognitoAccessToken | undefined {
  return session.tokens?.accessToken;
}

function userFromSession(session: CognitoSession): AuthenticatedUser | null {
  const accessToken = readAccessToken(session);
  const idToken = session.tokens?.idToken;

  if (!accessToken) {
    return null;
  }

  return userFromAccessToken(
    accessToken.payload,
    Math.floor(Date.now() / 1000),
    idToken?.payload ?? accessToken.payload,
  );
}

function logRoleAuthorizationDiagnostic(
  session: CognitoSession,
  user: AuthenticatedUser | null,
): void {
  if (!import.meta.env.DEV || import.meta.env.MODE !== 'staging') {
    return;
  }

  console.info(
    '[OpsSentinel role authorization diagnostics]',
    createRoleAuthorizationDiagnostic(session, user),
  );
}

export function createCognitoClient(
  configuration: CognitoConfiguration,
  callbackPending = false,
  sdk: CognitoSdk = amplifySdk,
): CognitoClient {
  const redirectCompletion = callbackPending ? waitForRedirectCompletion(sdk) : undefined;
  const amplifyConfiguration: ResourcesConfig = {
    Auth: {
      Cognito: {
        userPoolId: configuration.userPoolId,
        userPoolClientId: configuration.clientId,
        loginWith: {
          oauth: {
            domain: configuration.domain,
            scopes: ['openid', 'email', 'profile', 'opssentinel-api/access'],
            redirectSignIn: [configuration.redirectSignIn],
            redirectSignOut: [configuration.redirectSignOut],
            responseType: 'code',
          },
        },
      },
    },
  };

  sdk.configure(amplifyConfiguration);
  sdk.useSessionStorage();

  const readSessionUser = async (refreshIfRoleMissing = false) => {
    const session = await sdk.fetchAuthSession();
    const user = userFromSession(session);
    logRoleAuthorizationDiagnostic(session, user);

    if (!refreshIfRoleMissing || !user || user.roles.length > 0) {
      return user;
    }

    try {
      const refreshedSession = await sdk.fetchAuthSession({ forceRefresh: true });
      const refreshedUser = userFromSession(refreshedSession);
      logRoleAuthorizationDiagnostic(refreshedSession, refreshedUser);
      return refreshedUser ?? user;
    } catch {
      logRoleAuthorizationDiagnostic({ tokens: undefined }, null);
      return user;
    }
  };

  return {
    restoreSession() {
      return readSessionUser(true);
    },

    async completeRedirect() {
      if (redirectCompletion) {
        await redirectCompletion;
      }

      return readSessionUser(true);
    },

    async getAccessToken() {
      const session = await sdk.fetchAuthSession();
      const accessToken = readAccessToken(session);

      if (!accessToken) {
        throw new Error('No current Cognito access token is available.');
      }

      return accessToken.toString();
    },

    signIn() {
      return sdk.signInWithRedirect();
    },

    signOut() {
      return sdk.signOut({
        global: false,
        oauth: {
          redirectUrl: configuration.redirectSignOut,
        },
      });
    },
  };
}
