import type { AuthenticatedUser } from './authTypes';

const DEMO_SESSION_KEY = 'opssentinel.local-demo-session.v1';
const DEMO_ACCOUNTS_KEY = 'opssentinel.local-demo-accounts.v1';
const DEMO_SESSION_VERSION = 1;
const DEMO_SESSION_LIFETIME_SECONDS = 12 * 60 * 60;
const PASSWORD_HASH_ITERATIONS = 600_000;
const PASSWORD_HASH_LENGTH = 256;

export interface LocalDemoAuthEnvironment {
  VITE_DEMO_ADMIN_NAME?: string;
  VITE_DEMO_ADMIN_EMAIL?: string;
  VITE_DEMO_ADMIN_PASSWORD?: string;
}

export interface DemoSessionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DemoRegistrationInput {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
}

interface LocalDemoAuthConfiguration {
  displayName: string;
  email: string;
  password: string;
}

interface StoredDemoSession {
  version: number;
  email: string;
  expiresAt: number;
  accountId?: string;
}

interface StoredDemoAccount {
  id: string;
  displayName: string;
  email: string;
  passwordSalt: string;
  passwordHash: string;
  passwordIterations: number;
  createdAt: number;
}

export interface LocalDemoAuthClient {
  restoreSession(nowSeconds?: number): AuthenticatedUser | null;
  signIn(email: string, password: string, nowSeconds?: number): Promise<AuthenticatedUser>;
  register(input: DemoRegistrationInput): Promise<void>;
  signOut(): void;
}

function requiredValue(value: string | undefined, name: string): string {
  const normalizedValue = value?.trim() ?? '';

  if (!normalizedValue) {
    throw new Error(`Set ${name} in the local challenge environment to enable demo sign-in.`);
  }

  return normalizedValue;
}

function requiredPassword(value: string | undefined): string {
  if (!value?.trim()) {
    throw new Error(
      'Set VITE_DEMO_ADMIN_PASSWORD in the local challenge environment to enable demo sign-in.',
    );
  }

  return value;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function createConfiguration(environment: LocalDemoAuthEnvironment): LocalDemoAuthConfiguration {
  return {
    displayName: requiredValue(environment.VITE_DEMO_ADMIN_NAME, 'VITE_DEMO_ADMIN_NAME'),
    email: normalizeEmail(
      requiredValue(environment.VITE_DEMO_ADMIN_EMAIL, 'VITE_DEMO_ADMIN_EMAIL'),
    ),
    password: requiredPassword(environment.VITE_DEMO_ADMIN_PASSWORD),
  };
}

function createAdminUser(
  configuration: LocalDemoAuthConfiguration,
  expiresAt: number,
): AuthenticatedUser {
  return {
    subject: 'local-demo-admin',
    displayName: configuration.displayName,
    email: configuration.email,
    roles: ['ADMIN'],
    expiresAt,
    hasApiAccessScope: false,
    demoAccountType: 'admin',
  };
}

function createRegisteredUser(account: StoredDemoAccount, expiresAt: number): AuthenticatedUser {
  return {
    subject: account.id,
    displayName: account.displayName,
    email: account.email,
    roles: [],
    expiresAt,
    hasApiAccessScope: false,
    demoAccountType: 'registered',
  };
}

function parseStoredSession(value: string | null): StoredDemoSession | null {
  if (!value) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(value);

    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    const session = parsed as Partial<StoredDemoSession>;

    if (
      session.version !== DEMO_SESSION_VERSION ||
      typeof session.email !== 'string' ||
      typeof session.expiresAt !== 'number' ||
      !Number.isFinite(session.expiresAt) ||
      (session.accountId !== undefined && typeof session.accountId !== 'string')
    ) {
      return null;
    }

    return {
      version: session.version,
      email: normalizeEmail(session.email),
      expiresAt: session.expiresAt,
      accountId: session.accountId,
    };
  } catch {
    return null;
  }
}

function isStoredDemoAccount(value: unknown): value is StoredDemoAccount {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const account = value as Partial<StoredDemoAccount>;

  return (
    typeof account.id === 'string' &&
    typeof account.displayName === 'string' &&
    typeof account.email === 'string' &&
    typeof account.passwordSalt === 'string' &&
    typeof account.passwordHash === 'string' &&
    typeof account.passwordIterations === 'number' &&
    Number.isInteger(account.passwordIterations) &&
    account.passwordIterations > 0 &&
    typeof account.createdAt === 'number' &&
    Number.isFinite(account.createdAt)
  );
}

function readAccounts(storage: DemoSessionStorage): StoredDemoAccount[] {
  const value = storage.getItem(DEMO_ACCOUNTS_KEY);

  if (!value) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(value);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter(isStoredDemoAccount);
  } catch {
    return [];
  }
}

function getWebCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Secure browser password hashing is unavailable in this browser.');
  }

  return globalThis.crypto;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

async function hashPassword(
  password: string,
  salt: Uint8Array,
  iterations = PASSWORD_HASH_ITERATIONS,
): Promise<Uint8Array> {
  const crypto = getWebCrypto();
  const passwordKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations,
    },
    passwordKey,
    PASSWORD_HASH_LENGTH,
  );

  return new Uint8Array(derivedBits);
}

function passwordsMatch(first: Uint8Array, second: Uint8Array): boolean {
  if (first.length !== second.length) {
    return false;
  }

  let difference = 0;

  for (let index = 0; index < first.length; index += 1) {
    difference |= first[index] ^ second[index];
  }

  return difference === 0;
}

function validateRegistration(input: DemoRegistrationInput): DemoRegistrationInput {
  const fullName = input.fullName.trim();
  const email = normalizeEmail(input.email);

  if (!fullName || !email || !input.password || !input.confirmPassword) {
    throw new Error('Complete all fields to create a demo account.');
  }

  if (fullName.length < 2 || fullName.length > 80) {
    throw new Error('Enter a name between 2 and 80 characters.');
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address.');
  }

  const password = input.password;
  const hasRequiredLength = password.length >= 12;
  const hasLowercase = /[a-z]/.test(password);
  const hasUppercase = /[A-Z]/.test(password);
  const hasNumber = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);

  if (!hasRequiredLength || !hasLowercase || !hasUppercase || !hasNumber || !hasSymbol) {
    throw new Error(
      'Use at least 12 characters with an uppercase letter, lowercase letter, number, and symbol.',
    );
  }

  if (input.password !== input.confirmPassword) {
    throw new Error('Passwords do not match.');
  }

  return {
    fullName,
    email,
    password: input.password,
    confirmPassword: input.confirmPassword,
  };
}

export function createLocalDemoAuth(
  environment: LocalDemoAuthEnvironment,
  storage: DemoSessionStorage = window.localStorage,
): LocalDemoAuthClient {
  const configuration = createConfiguration(environment);

  return {
    restoreSession(nowSeconds = Math.floor(Date.now() / 1000)) {
      const session = parseStoredSession(storage.getItem(DEMO_SESSION_KEY));

      if (!session || session.expiresAt <= nowSeconds) {
        storage.removeItem(DEMO_SESSION_KEY);
        return null;
      }

      if (session.accountId) {
        const account = readAccounts(storage).find(
          (candidate) => candidate.id === session.accountId && candidate.email === session.email,
        );

        if (!account) {
          storage.removeItem(DEMO_SESSION_KEY);
          return null;
        }

        return createRegisteredUser(account, session.expiresAt);
      }

      if (session.email !== configuration.email) {
        storage.removeItem(DEMO_SESSION_KEY);
        return null;
      }

      return createAdminUser(configuration, session.expiresAt);
    },

    async signIn(email, password, nowSeconds = Math.floor(Date.now() / 1000)) {
      const normalizedEmail = normalizeEmail(email);

      if (!normalizedEmail || !password) {
        throw new Error('Enter the demo email and password to continue.');
      }

      const expiresAt = nowSeconds + DEMO_SESSION_LIFETIME_SECONDS;

      if (normalizedEmail === configuration.email) {
        if (password !== configuration.password) {
          throw new Error('The email or password is incorrect.');
        }

        const session: StoredDemoSession = {
          version: DEMO_SESSION_VERSION,
          email: configuration.email,
          expiresAt,
        };

        storage.setItem(DEMO_SESSION_KEY, JSON.stringify(session));
        return createAdminUser(configuration, expiresAt);
      }

      const account = readAccounts(storage).find(
        (candidate) => candidate.email === normalizedEmail,
      );

      if (!account) {
        throw new Error('The email or password is incorrect.');
      }

      const expectedHash = base64ToBytes(account.passwordHash);
      const actualHash = await hashPassword(
        password,
        base64ToBytes(account.passwordSalt),
        account.passwordIterations,
      );

      if (!passwordsMatch(actualHash, expectedHash)) {
        throw new Error('The email or password is incorrect.');
      }

      const session: StoredDemoSession = {
        version: DEMO_SESSION_VERSION,
        email: account.email,
        accountId: account.id,
        expiresAt,
      };

      storage.setItem(DEMO_SESSION_KEY, JSON.stringify(session));
      return createRegisteredUser(account, expiresAt);
    },

    async register(input) {
      const registration = validateRegistration(input);

      if (registration.email === configuration.email) {
        throw new Error('An account with this email already exists.');
      }

      const accounts = readAccounts(storage);

      if (accounts.some((account) => account.email === registration.email)) {
        throw new Error('An account with this email already exists.');
      }

      const crypto = getWebCrypto();
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const passwordHash = await hashPassword(registration.password, salt);
      const account: StoredDemoAccount = {
        id: crypto.randomUUID(),
        displayName: registration.fullName,
        email: registration.email,
        passwordSalt: bytesToBase64(salt),
        passwordHash: bytesToBase64(passwordHash),
        passwordIterations: PASSWORD_HASH_ITERATIONS,
        createdAt: Math.floor(Date.now() / 1000),
      };

      storage.setItem(DEMO_ACCOUNTS_KEY, JSON.stringify([...accounts, account]));
    },

    signOut() {
      storage.removeItem(DEMO_SESSION_KEY);
    },
  };
}
