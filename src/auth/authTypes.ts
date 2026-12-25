export type ApplicationRole = 'ADMIN' | 'RESPONDER' | 'APPROVER';

export type AuthStatus =
  'disabled' | 'loading' | 'unauthenticated' | 'authenticated' | 'denied' | 'error';

export interface CognitoConfiguration {
  userPoolId: string;
  clientId: string;
  domain: string;
  redirectSignIn: string;
  redirectSignOut: string;
  region: string;
}

export interface AuthEnvironment {
  VITE_AUTH_MODE?: string;
  VITE_DEMO_ADMIN_NAME?: string;
  VITE_DEMO_ADMIN_EMAIL?: string;
  VITE_DEMO_ADMIN_PASSWORD?: string;
  VITE_COGNITO_USER_POOL_ID?: string;
  VITE_COGNITO_CLIENT_ID?: string;
  VITE_COGNITO_DOMAIN?: string;
  VITE_COGNITO_REDIRECT_SIGN_IN?: string;
  VITE_COGNITO_REDIRECT_SIGN_OUT?: string;
  VITE_COGNITO_REGION?: string;
}

export interface AuthenticatedUser {
  subject: string;
  displayName: string | null;
  email: string | null;
  roles: ApplicationRole[];
  expiresAt: number;
  hasApiAccessScope: boolean;
  demoAccountType?: 'admin' | 'registered';
}

export interface CognitoAccessToken {
  payload: Record<string, unknown>;
  toString(): string;
}

export interface CognitoSession {
  tokens?: {
    accessToken?: CognitoAccessToken;
    idToken?: CognitoAccessToken;
  };
}

export interface CognitoClient {
  restoreSession(): Promise<AuthenticatedUser | null>;
  completeRedirect(): Promise<AuthenticatedUser | null>;
  getAccessToken(): Promise<string>;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
}
