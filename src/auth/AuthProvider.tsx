import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { resolveRuntimeDataMode, type DataMode } from '../config/dataMode';
import { getAuthorizedAwsAccessToken } from './awsAccessToken';
import { createCognitoConfiguration, isCognitoCallbackUrl } from './authConfiguration';
import {
  createAuthInitializationDiagnostic,
  type AuthInitializationPhase,
} from './authDiagnostics';
import {
  createLocalDemoAuth,
  type DemoRegistrationInput,
  type LocalDemoAuthClient,
} from './localDemoAuth';
import type { ApplicationRole, AuthenticatedUser, AuthStatus, CognitoClient } from './authTypes';

interface AuthState {
  status: AuthStatus;
  user: AuthenticatedUser | null;
  message?: string;
  callbackPending: boolean;
}

interface AuthContextValue extends AuthState {
  mode: DataMode | 'invalid';
  hasAnyRole: (...roles: ApplicationRole[]) => boolean;
  clearMessage: () => void;
  login: (email?: string, password?: string) => Promise<void>;
  register: (input: DemoRegistrationInput) => Promise<void>;
  logout: () => Promise<void>;
  getAccessToken: () => Promise<string>;
  handleUnauthorized: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const SESSION_EXPIRED_MESSAGE = 'Your session expired or was rejected. Sign in again to continue.';

function initialAuthState(mode: 'demo' | 'aws' | 'invalid', error?: string): AuthState {
  if (mode === 'demo') {
    return {
      status: 'loading',
      user: null,
      callbackPending: false,
    };
  }

  if (mode === 'invalid') {
    return {
      status: 'error',
      user: null,
      message: error,
      callbackPending: false,
    };
  }

  return {
    status: 'loading',
    user: null,
    callbackPending: false,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const dataMode = resolveRuntimeDataMode(import.meta.env.VITE_DATA_MODE, window.localStorage);
  const mode = dataMode.mode;
  const clientRef = useRef<CognitoClient | null>(null);
  const localDemoClientRef = useRef<LocalDemoAuthClient | null>(null);
  const expiredSessionRef = useRef(false);
  const [state, setState] = useState<AuthState>(() =>
    initialAuthState(mode, dataMode.mode === 'invalid' ? dataMode.error : undefined),
  );

  useEffect(() => {
    if (mode === 'demo') {
      let mounted = true;

      const restoreDemoSession = () => {
        try {
          const client = createLocalDemoAuth(import.meta.env);
          localDemoClientRef.current = client;
          const user = client.restoreSession();

          if (!mounted) {
            return;
          }

          setState({
            status: user ? 'authenticated' : 'unauthenticated',
            user,
            callbackPending: false,
          });
        } catch (error) {
          console.error('[OpsSentinel Cognito initialization failed]', error);

          if (!mounted) {
            return;
          }

          setState({
            status: 'error',
            user: null,
            callbackPending: false,
            message:
              error instanceof Error
                ? error.message
                : 'Local demo authentication could not be initialized.',
          });
        }
      };

      restoreDemoSession();

      return () => {
        mounted = false;
      };
    }

    if (mode !== 'aws') {
      return;
    }

    let mounted = true;

    const restoreAuthenticatedUser = async () => {
      let phase: AuthInitializationPhase = 'configuration';

      try {
        const configuration = createCognitoConfiguration(import.meta.env);
        phase = 'callback-detection';
        const callbackPending = isCognitoCallbackUrl(
          window.location.href,
          configuration.redirectSignIn,
        );

        if (mounted) {
          setState({
            status: 'loading',
            user: null,
            callbackPending,
          });
        }

        phase = 'client-import';
        const { createCognitoClient } = await import('./cognitoClient');
        phase = 'client-setup';
        const client = createCognitoClient(configuration, callbackPending);
        clientRef.current = client;
        phase = callbackPending ? 'oauth-callback' : 'session-restoration';
        const user = callbackPending
          ? await client.completeRedirect()
          : await client.restoreSession();

        if (!mounted) {
          return;
        }

        if (!user) {
          setState({
            status: 'unauthenticated',
            user: null,
            callbackPending: false,
          });
          return;
        }

        setState({
          status: user.roles.length > 0 && user.hasApiAccessScope ? 'authenticated' : 'denied',
          user,
          callbackPending: false,
          message:
            user.roles.length > 0 && user.hasApiAccessScope
              ? undefined
              : user.roles.length === 0
                ? 'This account does not have an OpsSentinel application role.'
                : 'This Cognito session does not include the required OpsSentinel API scope.',
        });
      } catch (error) {
        if (import.meta.env.DEV && import.meta.env.MODE === 'staging') {
          console.error(
            '[OpsSentinel Cognito initialization diagnostics]',
            createAuthInitializationDiagnostic(phase, error),
          );
        }

        if (!mounted) {
          return;
        }

        setState({
          status: 'error',
          user: null,
          callbackPending: false,
          message:
            'Cognito sign-in could not be initialized or restored. Check the public Cognito configuration and try again.',
        });
      }
    };

    void restoreAuthenticatedUser();

    return () => {
      mounted = false;
    };
  }, [mode]);

  const updateUserFromSession = useCallback(async () => {
    const client = clientRef.current;

    if (!client) {
      throw new Error('Cognito authentication is not initialized.');
    }

    const user = await client.restoreSession();

    if (!user) {
      expiredSessionRef.current = true;
      setState({
        status: 'unauthenticated',
        user: null,
        callbackPending: false,
        message: SESSION_EXPIRED_MESSAGE,
      });
      return;
    }

    expiredSessionRef.current = false;
    setState({
      status: user.roles.length > 0 && user.hasApiAccessScope ? 'authenticated' : 'denied',
      user,
      callbackPending: false,
      message:
        user.roles.length > 0 && user.hasApiAccessScope
          ? undefined
          : user.roles.length === 0
            ? 'This account does not have an OpsSentinel application role.'
            : 'This Cognito session does not include the required OpsSentinel API scope.',
    });
  }, []);

  useEffect(() => {
    if (state.status !== 'authenticated' || !state.user || mode !== 'aws') {
      return;
    }

    const millisecondsUntilExpiry = state.user.expiresAt * 1000 - Date.now();
    const refreshDelay = Math.max(millisecondsUntilExpiry + 1000, 1000);
    const refreshTimer = window.setTimeout(() => {
      void updateUserFromSession().catch(() => {
        expiredSessionRef.current = true;
        setState({
          status: 'unauthenticated',
          user: null,
          callbackPending: false,
          message: SESSION_EXPIRED_MESSAGE,
        });
      });
    }, refreshDelay);

    return () => window.clearTimeout(refreshTimer);
  }, [mode, state.status, state.user, updateUserFromSession]);

  const login = useCallback(
    async (email = '', password = '') => {
      if (mode === 'demo') {
        const client = localDemoClientRef.current;

        if (!client) {
          setState({
            status: 'error',
            user: null,
            callbackPending: false,
            message: 'Local demo authentication is not configured for this build.',
          });
          return;
        }

        setState({ status: 'loading', user: null, callbackPending: false });

        try {
          const user = await client.signIn(email, password);
          setState({
            status: 'authenticated',
            user,
            callbackPending: false,
          });
        } catch (error) {
          setState({
            status: 'unauthenticated',
            user: null,
            callbackPending: false,
            message:
              error instanceof Error ? error.message : 'Admin demo sign-in could not be completed.',
          });
        }

        return;
      }

      const client = clientRef.current;

      if (!client) {
        setState({
          status: 'error',
          user: null,
          callbackPending: false,
          message: 'Cognito is not configured. Complete the AWS authentication settings first.',
        });
        return;
      }

      try {
        setState({ status: 'loading', user: null, callbackPending: false });
        await client.signIn();
      } catch {
        setState({
          status: 'error',
          user: null,
          callbackPending: false,
          message:
            'Cognito could not start the sign-in flow. Check the hosted UI settings and retry.',
        });
      }
    },
    [mode],
  );

  const register = useCallback(
    async (input: DemoRegistrationInput) => {
      if (mode !== 'demo') {
        throw new Error('Local demo registration is only available in demo mode.');
      }

      const client = localDemoClientRef.current;

      if (!client) {
        throw new Error('Local demo registration is not configured for this build.');
      }

      await client.register(input);
    },
    [mode],
  );

  const clearMessage = useCallback(() => {
    setState((currentState) => ({
      ...currentState,
      message: undefined,
    }));
  }, []);

  const logout = useCallback(async () => {
    if (mode === 'demo') {
      try {
        localDemoClientRef.current?.signOut();
        setState({ status: 'unauthenticated', user: null, callbackPending: false });
      } catch {
        setState({
          status: 'error',
          user: null,
          callbackPending: false,
          message: 'The local demo session could not be cleared. Reload the page and try again.',
        });
      }

      return;
    }

    const client = clientRef.current;

    if (!client) {
      setState({ status: 'unauthenticated', user: null, callbackPending: false });
      return;
    }

    try {
      setState({ status: 'loading', user: null, callbackPending: false });
      await client.signOut();
      setState({ status: 'unauthenticated', user: null, callbackPending: false });
    } catch {
      setState({
        status: 'error',
        user: null,
        callbackPending: false,
        message: 'Cognito sign-out could not be completed. Reload the page and try again.',
      });
    }
  }, [mode]);

  const getAccessToken = useCallback(async () => {
    const client = clientRef.current;

    try {
      return await getAuthorizedAwsAccessToken(mode, state.status, state.user, client);
    } catch (error) {
      if (!expiredSessionRef.current) {
        expiredSessionRef.current = true;
        setState({
          status: 'unauthenticated',
          user: null,
          callbackPending: false,
          message: SESSION_EXPIRED_MESSAGE,
        });
      }

      throw error;
    }
  }, [mode, state.status]);

  const handleUnauthorized = useCallback(() => {
    if (expiredSessionRef.current) {
      return;
    }

    expiredSessionRef.current = true;
    setState({
      status: 'unauthenticated',
      user: null,
      callbackPending: false,
      message: SESSION_EXPIRED_MESSAGE,
    });
  }, []);

  const roles = state.user?.roles ?? [];
  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      mode,
      hasAnyRole: (...requiredRoles) => requiredRoles.some((role) => roles.includes(role)),
      clearMessage,
      login,
      register,
      logout,
      getAccessToken,
      handleUnauthorized,
    }),
    [clearMessage, getAccessToken, handleUnauthorized, login, logout, mode, register, roles, state],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);

  if (!value) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }

  return value;
}
