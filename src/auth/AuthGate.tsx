import { useState, type FormEvent, type ReactNode } from 'react';
import { clearDemoModeOverride, initializeDemoModeOverride } from '../config/dataMode';
import { useAuth } from './AuthProvider';
import { resolveAuthGateView } from './authGateState';

export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const view = resolveAuthGateView(auth.mode, auth.status, auth.user);

  if (view === 'content') {
    return children;
  }

  if (view === 'loading') {
    return (
      <AuthMessage
        eyebrow={auth.mode === 'demo' ? 'LOCAL DEMO AUTHENTICATION' : 'COGNITO AUTHENTICATION'}
        title={
          auth.mode === 'demo'
            ? 'Restoring demo session'
            : auth.callbackPending
              ? 'Completing sign-in'
              : 'Restoring session'
        }
        detail={
          auth.mode === 'demo'
            ? 'Checking for a valid local demo session.'
            : auth.callbackPending
              ? 'Verifying the Cognito response and loading your application role.'
              : 'Checking the current Cognito session before opening the AWS workspace.'
        }
        loading
      />
    );
  }

  if (view === 'denied') {
    return (
      <AuthMessage
        eyebrow="ACCESS DENIED"
        title="OpsSentinel access is unavailable"
        detail={
          auth.message ??
          'This signed-in account is not authorized for the current OpsSentinel workspace.'
        }
        action={
          <div className="auth-action-options">
            <button
              className="auth-button auth-button-secondary"
              onClick={() => void auth.logout()}
            >
              Sign out
            </button>
            {import.meta.env.VITE_DATA_MODE?.trim() === 'aws' && (
              <button className="auth-button" onClick={enterDemoMode}>
                Use the local demo
              </button>
            )}
          </div>
        }
      />
    );
  }

  if (view === 'error') {
    return (
      <AuthMessage
        eyebrow="AUTHENTICATION UNAVAILABLE"
        title={
          auth.mode === 'demo' ? 'Demo sign-in is not configured' : 'AWS workspace is not ready'
        }
        detail={auth.message ?? 'Authentication could not be initialized.'}
        action={
          <div className="auth-action-options">
            <button
              className="auth-button auth-button-secondary"
              onClick={() => window.location.reload()}
            >
              Retry configuration
            </button>
            {import.meta.env.VITE_DATA_MODE?.trim() === 'aws' && (
              <button className="auth-button" onClick={enterDemoMode}>
                Use the local demo
              </button>
            )}
          </div>
        }
      />
    );
  }

  return (
    <AuthMessage
      eyebrow={auth.mode === 'demo' ? 'OPS SENTINEL / DEMO ACCESS' : 'OPS SENTINEL / SECURE ACCESS'}
      title={
        auth.mode === 'demo' ? 'Sign in to the demo workspace' : 'Sign in to the AWS workspace'
      }
      detail={
        auth.mode === 'demo'
          ? 'Use the configured challenge Admin account or create a browser-local demo account.'
          : 'Use your Cognito account to continue to the protected API workspace.'
      }
      action={auth.mode === 'demo' ? <DemoLoginForm /> : <CognitoLoginActions />}
    />
  );
}

function DemoLoginForm() {
  const auth = useAuth();
  const [screen, setScreen] = useState<'sign-in' | 'create-account'>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [registrationComplete, setRegistrationComplete] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);

    if (screen === 'sign-in') {
      await auth.login(email, password);
      setSubmitting(false);
      return;
    }

    setFormError('');

    try {
      await auth.register({ fullName, email, password, confirmPassword });
      setPassword('');
      setConfirmPassword('');
      auth.clearMessage();
      setScreen('sign-in');
      setRegistrationComplete(true);
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : 'The local demo account could not be created.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const switchScreen = (nextScreen: 'sign-in' | 'create-account') => {
    auth.clearMessage();
    setScreen(nextScreen);
    setFormError('');
    setRegistrationComplete(false);
    setPassword('');
    setConfirmPassword('');
  };

  return (
    <form className="auth-form" onSubmit={(event) => void submit(event)}>
      {screen === 'create-account' && (
        <label className="auth-field">
          <span>Full name</span>
          <input
            autoComplete="name"
            className="auth-input"
            maxLength={80}
            name="fullName"
            onChange={(event) => setFullName(event.target.value)}
            required
            value={fullName}
          />
        </label>
      )}
      <label className="auth-field">
        <span>Email</span>
        <input
          autoComplete="email"
          autoCapitalize="none"
          className="auth-input"
          name="email"
          onChange={(event) => setEmail(event.target.value)}
          required
          type="email"
          value={email}
        />
      </label>
      <label className="auth-field">
        <span>Password</span>
        <span className="auth-password-wrap">
          <input
            autoComplete={screen === 'sign-in' ? 'current-password' : 'new-password'}
            className="auth-input"
            name="password"
            onChange={(event) => setPassword(event.target.value)}
            required
            minLength={screen === 'create-account' ? 12 : undefined}
            type={passwordVisible ? 'text' : 'password'}
            value={password}
          />
          <button
            aria-label={passwordVisible ? 'Hide password' : 'Show password'}
            aria-pressed={passwordVisible}
            className="auth-password-toggle"
            onClick={() => setPasswordVisible((visible) => !visible)}
            type="button"
          >
            {passwordVisible ? 'Hide' : 'Show'}
          </button>
        </span>
      </label>
      {screen === 'create-account' && (
        <label className="auth-field">
          <span>Confirm password</span>
          <span className="auth-password-wrap">
            <input
              autoComplete="new-password"
              className="auth-input"
              name="confirmPassword"
              onChange={(event) => setConfirmPassword(event.target.value)}
              required
              type={passwordVisible ? 'text' : 'password'}
              value={confirmPassword}
            />
            <button
              aria-label={passwordVisible ? 'Hide password' : 'Show password'}
              aria-pressed={passwordVisible}
              className="auth-password-toggle"
              onClick={() => setPasswordVisible((visible) => !visible)}
              type="button"
            >
              {passwordVisible ? 'Hide' : 'Show'}
            </button>
          </span>
        </label>
      )}
      {screen === 'sign-in' && auth.message && (
        <p className="auth-error" role="alert">
          {auth.message}
        </p>
      )}
      {formError && (
        <p className="auth-error" role="alert">
          {formError}
        </p>
      )}
      {registrationComplete && (
        <p className="auth-success" role="status">
          Account created. Sign in with your new credentials.
        </p>
      )}
      <button className="auth-button" disabled={submitting} type="submit">
        {submitting
          ? screen === 'sign-in'
            ? 'Signing in'
            : 'Creating account'
          : screen === 'sign-in'
            ? 'Sign in'
            : 'Create account'}
      </button>
      <p className="auth-form-note">
        {screen === 'sign-in'
          ? 'Local demo only. This sign-in does not secure AWS resources.'
          : 'Local demo accounts stay in this browser and do not sync across devices. They are not production identities.'}
      </p>
      <button
        className="auth-mode-link"
        onClick={() => switchScreen(screen === 'sign-in' ? 'create-account' : 'sign-in')}
        type="button"
      >
        {screen === 'sign-in' ? 'Create a demo account' : 'Already have an account? Sign in'}
      </button>
      {import.meta.env.VITE_DATA_MODE?.trim() === 'aws' && (
        <button className="auth-mode-link" onClick={returnToAwsSignIn} type="button">
          Return to AWS sign-in
        </button>
      )}
    </form>
  );
}

function CognitoLoginActions() {
  const auth = useAuth();

  return (
    <div className="auth-action-options">
      <button className="auth-button" onClick={() => void auth.login()}>
        Continue with Cognito
      </button>
      {import.meta.env.VITE_DATA_MODE?.trim() === 'aws' && (
        <button className="auth-button auth-button-secondary" onClick={enterDemoMode}>
          Use the local demo
        </button>
      )}
      {auth.message && (
        <button className="auth-button auth-button-secondary" onClick={() => void auth.logout()}>
          Sign out of Cognito
        </button>
      )}
    </div>
  );
}

function enterDemoMode() {
  initializeDemoModeOverride('aws', '?mode=demo', window.localStorage);
  window.location.assign('/?mode=demo');
}

function returnToAwsSignIn() {
  clearDemoModeOverride(window.localStorage);
  window.location.assign('/');
}

function AuthMessage({
  eyebrow,
  title,
  detail,
  action,
  loading = false,
}: {
  eyebrow: string;
  title: string;
  detail: string;
  action?: ReactNode;
  loading?: boolean;
}) {
  return (
    <main className="auth-screen">
      <section className="auth-card" aria-live="polite">
        <div className="auth-brand-mark" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{detail}</p>
        {loading && <span className="auth-loading-mark" aria-hidden="true" />}
        {action && <div className="auth-actions">{action}</div>}
      </section>
    </main>
  );
}
