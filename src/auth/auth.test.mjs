import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

const configuration = {
  userPoolId: 'ap-south-1_examplePool',
  clientId: 'exampleClientId',
  domain: 'example.auth.ap-south-1.amazoncognito.com',
  redirectSignIn: 'http://localhost:5173/auth/callback',
  redirectSignOut: 'http://localhost:5173/',
  region: 'ap-south-1',
};

const demoEnvironment = {
  VITE_AUTH_MODE: 'local-demo',
  VITE_DEMO_ADMIN_NAME: 'OpsSentinel Admin',
  VITE_DEMO_ADMIN_EMAIL: 'admin@example.test',
  VITE_DEMO_ADMIN_PASSWORD: 'challenge-demo-password',
};

function createMemoryStorage() {
  const values = new Map();

  return {
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
    removeItem(key) {
      values.delete(key);
    },
  };
}

function createFakeSdk(sessionSequence) {
  let signedOut = false;
  const accessToken = {
    payload: {
      sub: 'user-subject-123',
      exp: Math.floor(Date.now() / 1000) + 900,
      scope: 'opssentinel-api/access',
      'cognito:groups': ['OpsSentinel-Admin'],
    },
    toString() {
      return 'access-only-token';
    },
  };
  const defaultSessions = [
    {
      tokens: {
        accessToken,
        idToken: {
          payload: {
            name: 'Ada Operator',
            email: 'ada@example.test',
            'cognito:groups': ['OpsSentinel-Admin'],
          },
        },
      },
    },
  ];
  const calls = {
    configuration: undefined,
    sessionStorage: false,
    signIn: 0,
    signOut: undefined,
    listener: undefined,
    accessToken,
    fetchAuthSessionOptions: [],
  };
  const sessions = sessionSequence ?? defaultSessions;

  return {
    calls,
    sdk: {
      configure(value) {
        calls.configuration = value;
      },
      useSessionStorage() {
        calls.sessionStorage = true;
      },
      async fetchAuthSession(options) {
        calls.fetchAuthSessionOptions.push(options);
        if (signedOut) {
          return { tokens: undefined };
        }

        const sessionIndex = Math.min(
          calls.fetchAuthSessionOptions.length - 1,
          sessions.length - 1,
        );
        return sessions[sessionIndex];
      },
      async signInWithRedirect() {
        calls.signIn += 1;
      },
      async signOut(value) {
        calls.signOut = value;
        signedOut = true;
      },
      listen(listener) {
        calls.listener = listener;
        return () => {
          calls.listener = undefined;
        };
      },
    },
  };
}

test('demo account authentication works without Cognito or bundled Admin credentials', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createCognitoConfiguration } = await vite.ssrLoadModule(
      '/src/auth/authConfiguration.ts',
    );
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const { resolveDataMode } = await vite.ssrLoadModule('/src/config/dataMode.ts');
    const storage = createMemoryStorage();
    const client = createLocalDemoAuth({}, storage);
    const password = 'Registered-demo-pass-42!';

    assert.throws(
      () => createCognitoConfiguration({ VITE_AUTH_MODE: 'cognito' }),
      /VITE_COGNITO_USER_POOL_ID/,
    );
    assert.throws(
      () => createLocalDemoAuth({ VITE_DEMO_ADMIN_NAME: 'Challenge Admin' }, createMemoryStorage()),
      /VITE_DEMO_ADMIN_NAME, VITE_DEMO_ADMIN_EMAIL, and VITE_DEMO_ADMIN_PASSWORD together/,
    );

    await client.register({
      fullName: 'Registered Demo User',
      email: 'reader@example.test',
      password,
      confirmPassword: password,
    });

    const user = await client.signIn('reader@example.test', password);

    assert.equal(user.displayName, 'Registered Demo User');
    assert.deepEqual(user.roles, []);
    assert.equal(user.hasApiAccessScope, false);
    assert.equal(client.restoreSession()?.subject, user.subject);

    client.signOut();
    assert.equal(client.restoreSession(), null);
    assert.equal(resolveDataMode('demo').mode, 'demo');
    assert.equal(resolveDataMode(undefined).mode, 'demo');
  } finally {
    await vite.close();
  }
});

test('AWS mode switches to demo only after an explicit choice and can return to AWS', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { clearDemoModeOverride, initializeDemoModeOverride, resolveRuntimeDataMode } =
      await vite.ssrLoadModule('/src/config/dataMode.ts');
    const storage = createMemoryStorage();

    assert.equal(resolveRuntimeDataMode('aws', storage).mode, 'aws');
    assert.equal(initializeDemoModeOverride('aws', '?mode=demo', storage), true);
    assert.equal(resolveRuntimeDataMode('aws', storage).mode, 'demo');

    clearDemoModeOverride(storage);
    assert.equal(resolveRuntimeDataMode('aws', storage).mode, 'aws');
    assert.equal(initializeDemoModeOverride('demo', '?mode=demo', storage), false);
  } finally {
    await vite.close();
  }
});

test('local demo Admin sign-in accepts the configured account', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const client = createLocalDemoAuth(demoEnvironment, createMemoryStorage());
    const user = await client.signIn(
      ' ADMIN@example.test ',
      demoEnvironment.VITE_DEMO_ADMIN_PASSWORD,
      1000,
    );

    assert.equal(user.displayName, 'OpsSentinel Admin');
    assert.equal(user.email, 'admin@example.test');
    assert.deepEqual(user.roles, ['ADMIN']);
    assert.equal(user.hasApiAccessScope, false);
    assert.equal('getAccessToken' in client, false);
  } finally {
    await vite.close();
  }
});

test('registered demo accounts use a salted hash and never receive an application role', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const storage = createMemoryStorage();
    const client = createLocalDemoAuth(demoEnvironment, storage);
    const password = 'Strong-demo-pass-42!';

    await client.register({
      fullName: 'Demo Observer',
      email: 'observer@example.test',
      password,
      confirmPassword: password,
    });

    const storedAccounts = JSON.parse(
      storage.getItem('opssentinel.local-demo-accounts.v1') ?? '[]',
    );

    assert.equal(storedAccounts.length, 1);
    assert.notEqual(storedAccounts[0].passwordHash, password);
    assert.ok(storedAccounts[0].passwordSalt);
    assert.ok(storedAccounts[0].passwordHash);
    assert.equal(JSON.stringify(storedAccounts).includes(password), false);
    assert.equal(client.restoreSession(), null);

    const user = await client.signIn('OBSERVER@example.test', password, 1000);

    assert.equal(user.displayName, 'Demo Observer');
    assert.equal(user.email, 'observer@example.test');
    assert.deepEqual(user.roles, []);
    assert.equal(user.demoAccountType, 'registered');
    assert.equal(user.hasApiAccessScope, false);
  } finally {
    await vite.close();
  }
});

test('demo account registration rejects duplicate emails and invalid registration details', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const client = createLocalDemoAuth(demoEnvironment, createMemoryStorage());
    const validRegistration = {
      fullName: 'Demo Observer',
      email: 'observer@example.test',
      password: 'Strong-demo-pass-42!',
      confirmPassword: 'Strong-demo-pass-42!',
    };

    await assert.rejects(
      () => client.register({ ...validRegistration, email: 'not-an-email' }),
      /valid email address/,
    );
    await assert.rejects(
      () => client.register({ ...validRegistration, confirmPassword: 'Different-pass-42!' }),
      /Passwords do not match/,
    );
    await assert.rejects(
      () =>
        client.register({
          ...validRegistration,
          password: 'weak',
          confirmPassword: 'weak',
        }),
      /at least 12 characters/,
    );

    await client.register(validRegistration);
    await assert.rejects(
      () => client.register({ ...validRegistration, email: 'OBSERVER@example.test' }),
      /account with this email already exists/,
    );
    await assert.rejects(
      () => client.register({ ...validRegistration, email: demoEnvironment.VITE_DEMO_ADMIN_EMAIL }),
      /account with this email already exists/,
    );
  } finally {
    await vite.close();
  }
});

test('registered demo account sessions persist across refresh and logout clears only the session', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const storage = createMemoryStorage();
    const firstClient = createLocalDemoAuth(demoEnvironment, storage);
    const password = 'Strong-demo-pass-42!';

    await firstClient.register({
      fullName: 'Demo Observer',
      email: 'observer@example.test',
      password,
      confirmPassword: password,
    });
    const signedInUser = await firstClient.signIn('observer@example.test', password, 1000);
    const refreshedClient = createLocalDemoAuth(demoEnvironment, storage);
    const restoredUser = refreshedClient.restoreSession(1001);

    assert.equal(restoredUser?.subject, signedInUser.subject);
    assert.equal(restoredUser?.demoAccountType, 'registered');
    assert.deepEqual(restoredUser?.roles, []);

    await assert.rejects(
      () => refreshedClient.signIn('observer@example.test', 'Wrong-password-42!', 2000),
      /email or password is incorrect/,
    );

    refreshedClient.signOut();
    assert.equal(createLocalDemoAuth(demoEnvironment, storage).restoreSession(1002), null);
    assert.equal(storage.getItem('opssentinel.local-demo-accounts.v1') !== null, true);
  } finally {
    await vite.close();
  }
});

test('local demo fallback credentials work in a Cognito-configured staging build', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const stagingEnvironment = {
      ...demoEnvironment,
      VITE_AUTH_MODE: 'cognito',
    };
    const client = createLocalDemoAuth(stagingEnvironment, createMemoryStorage());
    const user = await client.signIn(
      stagingEnvironment.VITE_DEMO_ADMIN_EMAIL,
      stagingEnvironment.VITE_DEMO_ADMIN_PASSWORD,
      1000,
    );

    assert.deepEqual(user.roles, ['ADMIN']);
    assert.equal(user.hasApiAccessScope, false);
  } finally {
    await vite.close();
  }
});

test('local demo Admin sign-in rejects invalid or missing credentials', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const storage = createMemoryStorage();
    const client = createLocalDemoAuth(demoEnvironment, storage);

    await assert.rejects(
      () => client.signIn('admin@example.test', 'incorrect-password', 1000),
      /email or password is incorrect/,
    );
    await assert.rejects(() => client.signIn('', '', 1000), /Enter the demo email and password/);
    assert.equal(client.restoreSession(1000), null);
  } finally {
    await vite.close();
  }
});

test('local demo session restores after refresh and logout clears it', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const storage = createMemoryStorage();
    const firstClient = createLocalDemoAuth(demoEnvironment, storage);
    const signedInUser = await firstClient.signIn(
      demoEnvironment.VITE_DEMO_ADMIN_EMAIL,
      demoEnvironment.VITE_DEMO_ADMIN_PASSWORD,
      1000,
    );
    const refreshedClient = createLocalDemoAuth(demoEnvironment, storage);
    const restoredUser = refreshedClient.restoreSession(1001);

    assert.equal(restoredUser?.subject, signedInUser.subject);
    assert.equal(restoredUser?.email, 'admin@example.test');

    refreshedClient.signOut();
    const afterLogoutClient = createLocalDemoAuth(demoEnvironment, storage);

    assert.equal(afterLogoutClient.restoreSession(1002), null);
  } finally {
    await vite.close();
  }
});

test('Cognito initializes code flow, starts login, completes callback, and signs out', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = {
    setTimeout,
    clearTimeout,
  };

  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createCognitoClient } = await vite.ssrLoadModule('/src/auth/cognitoClient.ts');
    const normalHarness = createFakeSdk();
    const client = createCognitoClient(configuration, false, normalHarness.sdk);

    assert.equal(
      normalHarness.calls.configuration.Auth.Cognito.userPoolId,
      configuration.userPoolId,
    );
    assert.equal(
      normalHarness.calls.configuration.Auth.Cognito.loginWith.oauth.responseType,
      'code',
    );
    assert.deepEqual(normalHarness.calls.configuration.Auth.Cognito.loginWith.oauth.scopes, [
      'openid',
      'email',
      'profile',
      'opssentinel-api/access',
    ]);
    assert.equal(normalHarness.calls.sessionStorage, true);

    await client.signIn();
    assert.equal(normalHarness.calls.signIn, 1);

    const callbackHarness = createFakeSdk();
    const callbackClient = createCognitoClient(configuration, true, callbackHarness.sdk);
    const callbackResult = callbackClient.completeRedirect();

    callbackHarness.calls.listener('signInWithRedirect');
    const user = await callbackResult;
    assert.equal(user.subject, 'user-subject-123');
    assert.equal(user.displayName, 'Ada Operator');
    assert.equal(user.email, 'ada@example.test');
    assert.deepEqual(user.roles, ['ADMIN']);
    assert.equal(user.hasApiAccessScope, true);

    await callbackClient.signOut();
    assert.deepEqual(callbackHarness.calls.signOut, {
      global: false,
      oauth: { redirectUrl: configuration.redirectSignOut },
    });
  } finally {
    await vite.close();
    globalThis.window = originalWindow;
  }
});

test('AWS auth gate only opens for an Admin with the required API scope', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { resolveAuthGateView } = await vite.ssrLoadModule('/src/auth/authGateState.ts');
    const adminUser = {
      subject: 'user-subject-123',
      displayName: 'Ada Operator',
      email: 'ada@example.test',
      roles: ['ADMIN'],
      expiresAt: Math.floor(Date.now() / 1000) + 900,
      hasApiAccessScope: true,
    };
    const rolelessUser = { ...adminUser, roles: [] };
    const demoAdminUser = { ...adminUser, hasApiAccessScope: false };
    const registeredDemoUser = {
      ...demoAdminUser,
      subject: 'local-demo-account-123',
      roles: [],
      demoAccountType: 'registered',
    };

    assert.equal(resolveAuthGateView('aws', 'unauthenticated', null), 'login');
    assert.equal(resolveAuthGateView('aws', 'authenticated', adminUser), 'content');
    assert.equal(resolveAuthGateView('aws', 'denied', rolelessUser), 'denied');
    assert.equal(resolveAuthGateView('aws', 'authenticated', rolelessUser), 'denied');
    assert.equal(
      resolveAuthGateView('aws', 'authenticated', { ...adminUser, hasApiAccessScope: false }),
      'denied',
    );
    assert.equal(resolveAuthGateView('demo', 'unauthenticated', null), 'login');
    assert.equal(resolveAuthGateView('demo', 'authenticated', demoAdminUser), 'content');
    assert.equal(resolveAuthGateView('demo', 'authenticated', rolelessUser), 'denied');
    assert.equal(resolveAuthGateView('demo', 'authenticated', registeredDemoUser), 'content');
    assert.equal(resolveAuthGateView('aws', 'authenticated', registeredDemoUser), 'denied');
    assert.equal(resolveAuthGateView('aws', 'disabled', null), 'login');
  } finally {
    await vite.close();
  }
});

test('registered demo users can open every original operations and governance page', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { canAccessWorkspacePage } = await vite.ssrLoadModule('/src/app/navigationAccess.ts');
    const recordsPages = await vite.ssrLoadModule('/src/features/Records.tsx');
    const workflowPages = await vite.ssrLoadModule('/src/features/Workflow.tsx');
    const availablePageComponents = [
      recordsPages.InfrastructurePage,
      recordsPages.IncidentsPage,
      recordsPages.EventsPage,
      workflowPages.RemediationPage,
      workflowPages.RecoveryPage,
      workflowPages.AuditPage,
    ];
    const registeredDemoIdentity = {
      mode: 'demo',
      status: 'authenticated',
      user: {
        subject: 'local-demo-account-123',
        displayName: 'Demo Observer',
        email: 'observer@example.test',
        roles: [],
        expiresAt: Math.floor(Date.now() / 1000) + 900,
        hasApiAccessScope: false,
        demoAccountType: 'registered',
      },
    };
    const originalPages = [
      '/infrastructure',
      '/incidents',
      '/events',
      '/remediation',
      '/recovery',
      '/audit',
    ];

    assert.equal(
      availablePageComponents.every((component) => typeof component === 'function'),
      true,
    );
    assert.deepEqual(
      originalPages.map((path) => canAccessWorkspacePage(path, registeredDemoIdentity)),
      [true, true, true, true, true, true],
    );
    const adminDemoIdentity = {
      ...registeredDemoIdentity,
      user: {
        ...registeredDemoIdentity.user,
        subject: 'local-demo-admin',
        displayName: 'OpsSentinel Admin',
        email: 'admin@example.test',
        roles: ['ADMIN'],
        demoAccountType: 'admin',
      },
    };

    assert.deepEqual(
      originalPages.map((path) => canAccessWorkspacePage(path, adminDemoIdentity)),
      [true, true, true, true, true, true],
    );
    const awsAdminIdentity = {
      ...adminDemoIdentity,
      mode: 'aws',
    };

    assert.deepEqual(
      originalPages.map((path) => canAccessWorkspacePage(path, awsAdminIdentity)),
      [true, true, true, true, true, true],
    );
    assert.equal(
      canAccessWorkspacePage('/infrastructure', {
        ...registeredDemoIdentity,
        status: 'unauthenticated',
      }),
      false,
    );
    assert.equal(
      canAccessWorkspacePage('/audit', {
        ...registeredDemoIdentity,
        user: {
          ...registeredDemoIdentity.user,
          demoAccountType: undefined,
        },
      }),
      false,
    );
    assert.equal(
      canAccessWorkspacePage('/audit', {
        ...registeredDemoIdentity,
        mode: 'aws',
      }),
      false,
    );
  } finally {
    await vite.close();
  }
});

test('the authenticated demo Admin can open Profile with configured read-only details', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { resolveAuthGateView } = await vite.ssrLoadModule('/src/auth/authGateState.ts');
    const { createProfileDetails } = await vite.ssrLoadModule('/src/features/profileDetails.ts');
    const storage = createMemoryStorage();
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const user = await createLocalDemoAuth(demoEnvironment, storage).signIn(
      demoEnvironment.VITE_DEMO_ADMIN_EMAIL,
      demoEnvironment.VITE_DEMO_ADMIN_PASSWORD,
      1000,
    );
    const profile = createProfileDetails(user, 'demo');

    assert.equal(resolveAuthGateView('demo', 'authenticated', user), 'content');
    assert.deepEqual(
      profile.account.slice(0, 4).map((detail) => detail.value),
      ['OpsSentinel Admin', 'admin@example.test', 'ADMIN', 'Local Demo Authentication'],
    );
    assert.equal(profile.access[0].value, 'Local demo data');
    assert.match(profile.access[2].value, /Not available to local demo authentication/);
    assert.match(profile.access[3].value, /Not supported/);
  } finally {
    await vite.close();
  }
});

test('registered demo users can open Profile with local identity and no privileged role', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { resolveAuthGateView } = await vite.ssrLoadModule('/src/auth/authGateState.ts');
    const { createProfileDetails } = await vite.ssrLoadModule('/src/features/profileDetails.ts');
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const client = createLocalDemoAuth(demoEnvironment, createMemoryStorage());
    const password = 'Strong-demo-pass-42!';

    await client.register({
      fullName: 'Demo Observer',
      email: 'observer@example.test',
      password,
      confirmPassword: password,
    });
    const user = await client.signIn('observer@example.test', password);
    const profile = createProfileDetails(user, 'demo');

    assert.equal(resolveAuthGateView('demo', 'authenticated', user), 'content');
    assert.deepEqual(
      profile.account.slice(0, 4).map((detail) => detail.value),
      [
        'Demo Observer',
        'observer@example.test',
        'No privileged role · read-only demo',
        'Local Demo Authentication',
      ],
    );
    assert.equal(profile.access[1].value, 'None · read-only demo');
  } finally {
    await vite.close();
  }
});

test('a local demo Admin session cannot retrieve an AWS access token', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { getAuthorizedAwsAccessToken } = await vite.ssrLoadModule('/src/auth/awsAccessToken.ts');
    const storage = createMemoryStorage();
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const demoUser = await createLocalDemoAuth(demoEnvironment, storage).signIn(
      demoEnvironment.VITE_DEMO_ADMIN_EMAIL,
      demoEnvironment.VITE_DEMO_ADMIN_PASSWORD,
      1000,
    );
    let tokenRequestCount = 0;
    const cognitoClient = {
      async getAccessToken() {
        tokenRequestCount += 1;
        return 'cognito-access-token';
      },
    };

    await assert.rejects(
      getAuthorizedAwsAccessToken('demo', 'authenticated', demoUser, cognitoClient),
      /authorized Cognito session is required/,
    );
    assert.equal(tokenRequestCount, 0);
  } finally {
    await vite.close();
  }
});

test('a registered demo account cannot retrieve an AWS access token', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { getAuthorizedAwsAccessToken } = await vite.ssrLoadModule('/src/auth/awsAccessToken.ts');
    const storage = createMemoryStorage();
    const { createLocalDemoAuth } = await vite.ssrLoadModule('/src/auth/localDemoAuth.ts');
    const client = createLocalDemoAuth(demoEnvironment, storage);
    const password = 'Strong-demo-pass-42!';

    await client.register({
      fullName: 'Demo Observer',
      email: 'observer@example.test',
      password,
      confirmPassword: password,
    });
    const user = await client.signIn('observer@example.test', password);
    let tokenRequestCount = 0;
    const cognitoClient = {
      async getAccessToken() {
        tokenRequestCount += 1;
        return 'cognito-access-token';
      },
    };

    await assert.rejects(
      () => getAuthorizedAwsAccessToken('aws', 'authenticated', user, cognitoClient),
      /authorized Cognito session is required/,
    );
    assert.equal(tokenRequestCount, 0);
  } finally {
    await vite.close();
  }
});

test('logout removes the local session before a later session restoration', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = {
    setTimeout,
    clearTimeout,
  };

  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createCognitoClient } = await vite.ssrLoadModule('/src/auth/cognitoClient.ts');
    const harness = createFakeSdk();
    const client = createCognitoClient(configuration, false, harness.sdk);

    await client.signOut();
    const restoredUser = await client.restoreSession();

    assert.equal(restoredUser, null);
    assert.deepEqual(harness.calls.signOut, {
      global: false,
      oauth: { redirectUrl: configuration.redirectSignOut },
    });
  } finally {
    await vite.close();
    globalThis.window = originalWindow;
  }
});

test('session restoration refreshes when the ID token has a role absent from the access token', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createCognitoClient } = await vite.ssrLoadModule('/src/auth/cognitoClient.ts');
    const expiresAt = Math.floor(Date.now() / 1000) + 900;
    const staleAccessToken = {
      payload: {
        sub: 'user-subject-123',
        exp: expiresAt,
        scope: 'opssentinel-api/access',
        'cognito:groups': [],
      },
      toString() {
        return 'stale-access-token';
      },
    };
    const refreshedAccessToken = {
      payload: {
        sub: 'user-subject-123',
        exp: expiresAt,
        scope: 'opssentinel-api/access',
        'cognito:groups': ['OpsSentinel-Admin'],
      },
      toString() {
        return 'refreshed-access-token';
      },
    };
    const harness = createFakeSdk([
      {
        tokens: {
          accessToken: staleAccessToken,
          idToken: { payload: { 'cognito:groups': ['OpsSentinel-Admin'] } },
        },
      },
      {
        tokens: {
          accessToken: refreshedAccessToken,
          idToken: { payload: { 'cognito:groups': ['OpsSentinel-Admin'] } },
        },
      },
    ]);
    const client = createCognitoClient(configuration, false, harness.sdk);

    const user = await client.restoreSession();

    assert.equal(user.subject, 'user-subject-123');
    assert.deepEqual(user.roles, ['ADMIN']);
    assert.equal(user.hasApiAccessScope, true);
    assert.deepEqual(harness.calls.fetchAuthSessionOptions, [undefined, { forceRefresh: true }]);
  } finally {
    await vite.close();
  }
});

test('an ID-token group cannot grant an application role when the access token omits it', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createCognitoClient } = await vite.ssrLoadModule('/src/auth/cognitoClient.ts');
    const accessToken = {
      payload: {
        sub: 'user-subject-123',
        exp: Math.floor(Date.now() / 1000) + 900,
        scope: 'opssentinel-api/access',
      },
      toString() {
        return 'access-token-without-groups';
      },
    };
    const harness = createFakeSdk([
      {
        tokens: {
          accessToken,
          idToken: {
            payload: {
              'cognito:groups': ['OpsSentinel-Admin'],
            },
          },
        },
      },
      {
        tokens: {
          accessToken,
          idToken: {
            payload: {
              'cognito:groups': ['OpsSentinel-Admin'],
            },
          },
        },
      },
    ]);
    const client = createCognitoClient(configuration, false, harness.sdk);

    const user = await client.restoreSession();

    assert.deepEqual(user.roles, []);
    assert.equal(user.hasApiAccessScope, true);
    assert.deepEqual(harness.calls.fetchAuthSessionOptions, [undefined, { forceRefresh: true }]);
  } finally {
    await vite.close();
  }
});

test('development auth diagnostics report claims and configuration without token values', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createAuthSessionDiagnostic } = await vite.ssrLoadModule(
      '/src/auth/authDiagnostics.ts',
    );
    const user = {
      subject: 'user-subject-123',
      displayName: 'Ada Operator',
      email: 'ada@example.test',
      roles: ['ADMIN'],
      expiresAt: Math.floor(Date.now() / 1000) + 900,
      hasApiAccessScope: true,
    };
    const session = {
      tokens: {
        accessToken: {
          payload: {
            sub: 'user-subject-123',
            scope: 'opssentinel-api/access',
            iss: `https://cognito-idp.${configuration.region}.amazonaws.com/${configuration.userPoolId}`,
            client_id: configuration.clientId,
            'cognito:groups': ['OpsSentinel-Admin'],
          },
          toString() {
            return 'access-token-must-not-appear-in-diagnostics';
          },
        },
        idToken: {
          payload: {
            iss: `https://cognito-idp.${configuration.region}.amazonaws.com/${configuration.userPoolId}`,
            aud: configuration.clientId,
            'cognito:groups': ['OpsSentinel-Admin'],
          },
          toString() {
            return 'id-token-must-not-appear-in-diagnostics';
          },
        },
      },
    };

    const diagnostic = createAuthSessionDiagnostic(
      'initial-session',
      session,
      configuration,
      user,
      {
        mode: 'staging',
        userPoolId: configuration.userPoolId,
        clientId: configuration.clientId,
      },
    );

    assert.equal(diagnostic.accessTokenExists, true);
    assert.equal(diagnostic.idTokenExists, true);
    assert.equal(diagnostic.accessTokenContainsCognitoGroups, true);
    assert.equal(diagnostic.idTokenContainsCognitoGroups, true);
    assert.deepEqual(diagnostic.accessGroupClaim, {
      present: true,
      format: 'string[]',
      names: ['OpsSentinel-Admin'],
    });
    assert.deepEqual(diagnostic.idGroupClaim.names, ['OpsSentinel-Admin']);
    assert.equal(diagnostic.adminGroupDetected, true);
    assert.equal(diagnostic.requiredApiScopeDetected, true);
    assert.equal(diagnostic.accessIssuerMatchesConfiguredPool, true);
    assert.equal(diagnostic.idIssuerMatchesConfiguredPool, true);
    assert.equal(diagnostic.accessClientIdMatchesConfiguration, true);
    assert.equal(diagnostic.idClientIdMatchesConfiguration, true);
    assert.equal(diagnostic.configuredUserPoolIdMatchesStaging, true);
    assert.equal(diagnostic.configuredClientIdMatchesStaging, true);
    assert.equal(diagnostic.roleMappingReturnsAdmin, true);
    assert.equal(JSON.stringify(diagnostic).includes('must-not-appear'), false);
  } finally {
    await vite.close();
  }
});

test('role diagnostics report only the access-token group and required scope check', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createRoleAuthorizationDiagnostic } = await vite.ssrLoadModule(
      '/src/auth/authDiagnostics.ts',
    );
    const diagnostic = createRoleAuthorizationDiagnostic(
      {
        tokens: {
          accessToken: {
            payload: {
              scope: 'opssentinel-api/access',
            },
            toString() {
              return 'access-token-must-not-be-logged';
            },
          },
          idToken: {
            payload: {
              'cognito:groups': ['OpsSentinel-Admin'],
            },
          },
        },
      },
      {
        subject: 'user-subject-123',
        displayName: null,
        email: null,
        roles: [],
        expiresAt: Math.floor(Date.now() / 1000) + 900,
        hasApiAccessScope: true,
      },
    );

    assert.deepEqual(diagnostic, {
      accessTokenExists: true,
      cognitoGroupsClaimExists: false,
      groupNames: [],
      requiredApiScopeExists: true,
      rejectedCheck: 'cognito_groups_missing',
    });
    assert.equal(JSON.stringify(diagnostic).includes('access-token-must-not-be-logged'), false);
    assert.deepEqual(Object.keys(diagnostic).sort(), [
      'accessTokenExists',
      'cognitoGroupsClaimExists',
      'groupNames',
      'rejectedCheck',
      'requiredApiScopeExists',
    ]);
  } finally {
    await vite.close();
  }
});

test('initialization diagnostics expose only a safe phase and error identifiers', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createAuthInitializationDiagnostic } = await vite.ssrLoadModule(
      '/src/auth/authDiagnostics.ts',
    );
    const error = Object.assign(new Error('sensitive-message-must-not-be-logged'), {
      name: 'OAuthCallbackException',
      code: 'invalid_grant',
    });
    const diagnostic = createAuthInitializationDiagnostic('oauth-callback', error);

    assert.deepEqual(diagnostic, {
      phase: 'oauth-callback',
      errorName: 'OAuthCallbackException',
      errorCode: 'invalid_grant',
    });
    assert.equal(JSON.stringify(diagnostic).includes(error.message), false);

    const unsafeDiagnostic = createAuthInitializationDiagnostic('session-restoration', {
      name: 'Error containing sensitive details',
      code: 'token value must not be logged',
    });

    assert.deepEqual(unsafeDiagnostic, {
      phase: 'session-restoration',
      errorName: 'UnknownError',
    });
  } finally {
    await vite.close();
  }
});

test('auth diagnostics reveal when an Admin ID claim is ignored by access-token role mapping', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { createAuthSessionDiagnostic } = await vite.ssrLoadModule(
      '/src/auth/authDiagnostics.ts',
    );
    const { userFromAccessToken } = await vite.ssrLoadModule('/src/auth/authConfiguration.ts');
    const accessPayload = {
      sub: 'user-subject-123',
      exp: Math.floor(Date.now() / 1000) + 900,
      scope: 'opssentinel-api/access',
      iss: `https://cognito-idp.${configuration.region}.amazonaws.com/${configuration.userPoolId}`,
      client_id: configuration.clientId,
      'cognito:groups': [],
    };
    const identityPayload = {
      iss: `https://cognito-idp.${configuration.region}.amazonaws.com/${configuration.userPoolId}`,
      aud: configuration.clientId,
      'cognito:groups': ['OpsSentinel-Admin'],
    };
    const user = userFromAccessToken(
      {
        ...accessPayload,
        'cognito:groups': accessPayload['cognito:groups'] ?? identityPayload['cognito:groups'],
      },
      Math.floor(Date.now() / 1000),
      identityPayload,
    );
    const diagnostic = createAuthSessionDiagnostic(
      'initial-session',
      {
        tokens: {
          accessToken: { payload: accessPayload, toString: () => 'not-logged' },
          idToken: { payload: identityPayload, toString: () => 'not-logged' },
        },
      },
      configuration,
      user,
      {
        mode: 'staging',
        userPoolId: configuration.userPoolId,
        clientId: configuration.clientId,
      },
    );

    assert.equal(diagnostic.adminGroupDetected, true);
    assert.equal(diagnostic.roleMappingReturnsAdmin, false);
    assert.deepEqual(diagnostic.accessGroupClaim.names, []);
    assert.deepEqual(diagnostic.idGroupClaim.names, ['OpsSentinel-Admin']);
  } finally {
    await vite.close();
  }
});

test('access-token groups map to the union of supported application roles', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { rolesFromCognitoGroups, userFromAccessToken } = await vite.ssrLoadModule(
      '/src/auth/authConfiguration.ts',
    );
    const roles = rolesFromCognitoGroups([
      'OpsSentinel-Approver',
      'unknown-group',
      'OpsSentinel-Admin',
      'OpsSentinel-Responder',
    ]);

    assert.deepEqual(roles, ['ADMIN']);
    assert.deepEqual(rolesFromCognitoGroups(['unrecognized']), []);
    assert.equal(
      userFromAccessToken({
        sub: 'user-subject-123',
        exp: 2000000000,
        scope: 'opssentinel-api/access',
      }).roles.length,
      0,
    );
  } finally {
    await vite.close();
  }
});

test('expired and malformed access tokens do not create an authenticated user', async () => {
  const vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });

  try {
    const { userFromAccessToken } = await vite.ssrLoadModule('/src/auth/authConfiguration.ts');

    assert.equal(userFromAccessToken({ sub: 'user-subject-123', exp: 999 }, 1000), null);
    assert.equal(userFromAccessToken({ sub: 'user-subject-123', exp: Number.NaN }, 1000), null);
  } finally {
    await vite.close();
  }
});
