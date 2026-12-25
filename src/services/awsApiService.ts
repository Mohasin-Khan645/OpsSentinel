import { initialState } from '../data/seed';
import type {
  AuditEntry,
  DemoState,
  Incident,
  IncidentInput,
  IncidentStatus,
  Remediation,
  RemediationInput,
} from '../types/models';
import type { OpsService, RuntimeStatus } from './contracts';
import type { ApplicationRole } from '../auth/authTypes';
import { logIncidentDiagnostic } from './incidentDiagnostics';

interface ApiEnvelope<T> {
  data: T;
}

interface ApiErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
  };
}

export interface AwsApiOptions {
  roles: readonly ApplicationRole[];
  getAccessToken: () => Promise<string>;
  onUnauthorized: () => void;
  createIdempotencyKey?: () => string;
}

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

function emptyState(): DemoState {
  return {
    ...structuredClone(initialState),
    incidents: [],
    resources: [],
    events: [],
    remediations: [],
    recoveries: [],
    audit: [],
    notifications: [],
    recoveryRate: 0,
  };
}

function normalizeApiBaseUrl(value: string | undefined): {
  baseUrl: string;
  error?: string;
} {
  const normalizedValue = value?.trim() ?? '';
  if (!normalizedValue) {
    return {
      baseUrl: '',
      error: 'Set VITE_API_BASE_URL to the deployed OpsSentinel API URL.',
    };
  }

  try {
    const url = new URL(normalizedValue);
    const isLocalHttp =
      url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    const isSecure = url.protocol === 'https:';

    if ((!isSecure && !isLocalHttp) || url.username || url.password || url.search || url.hash) {
      return {
        baseUrl: '',
        error:
          'VITE_API_BASE_URL must use HTTPS, or HTTP on localhost for development, without credentials or query parameters.',
      };
    }

    return {
      baseUrl: url.toString().replace(/\/+$/, ''),
    };
  } catch {
    return {
      baseUrl: '',
      error: 'VITE_API_BASE_URL must be a valid HTTPS API URL.',
    };
  }
}

export class AwsApiService implements OpsService {
  readonly mode = 'aws' as const;

  private state = emptyState();

  private listeners = new Set<() => void>();

  private runtime: RuntimeStatus;

  private baseUrl: string;

  private configurationError?: string;

  private options?: AwsApiOptions;

  private pendingCreateKeys = new Map<string, string>();

  constructor(baseUrl: string | undefined, configurationError?: string, options?: AwsApiOptions) {
    const normalizedApiBaseUrl = normalizeApiBaseUrl(baseUrl);
    this.baseUrl = normalizedApiBaseUrl.baseUrl;
    this.configurationError = configurationError ?? normalizedApiBaseUrl.error;
    this.options = options;
    this.runtime = {
      mode: 'aws',
      state: 'loading',
      apiBaseUrl: this.baseUrl || undefined,
      message: this.configurationError,
    };
    if (this.configurationError) {
      this.runtime.state = 'error';
    }
  }

  getSnapshot = () => this.state;

  getRuntimeStatus = () => this.runtime;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish() {
    this.listeners.forEach((listener) => listener());
  }

  private setRuntime(runtime: RuntimeStatus) {
    this.runtime = runtime;
    this.publish();
  }

  async initialize() {
    await this.refresh();
  }

  async refresh() {
    if (this.configurationError || !this.baseUrl) {
      this.publish();
      return;
    }

    this.setRuntime({ ...this.runtime, state: 'loading', message: undefined });

    try {
      const canRespond = this.hasAnyRole('ADMIN', 'RESPONDER');
      const isAdmin = this.hasAnyRole('ADMIN');
      const [health, incidents, resources, events, remediations, recoveries, audit] =
        await Promise.all([
          this.request<{ status: string }>('/health'),
          this.request<Incident[]>('/incidents'),
          canRespond ? this.request<DemoState['resources']>('/resources') : Promise.resolve([]),
          canRespond ? this.request<DemoState['events']>('/events') : Promise.resolve([]),
          this.request<Remediation[]>('/remediations'),
          canRespond ? this.request<DemoState['recoveries']>('/recovery') : Promise.resolve([]),
          isAdmin ? this.request<AuditEntry[]>('/audit') : Promise.resolve([]),
        ]);

      this.state = {
        ...this.state,
        incidents,
        resources,
        events,
        remediations,
        recoveries,
        audit,
        recoveryRate: 0,
      };
      this.setRuntime({
        mode: 'aws',
        state: 'connected',
        apiBaseUrl: this.baseUrl,
        message:
          health.status === 'ok'
            ? undefined
            : 'The API health check returned an unexpected status.',
      });
    } catch (error) {
      this.state = {
        ...this.state,
        incidents: [],
        resources: [],
        events: [],
        remediations: [],
        recoveries: [],
        audit: [],
        recoveryRate: 0,
      };
      this.setRuntime({
        mode: 'aws',
        state: 'error',
        apiBaseUrl: this.baseUrl,
        message:
          error instanceof Error ? error.message : 'The OpsSentinel API could not be reached.',
      });
    }
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const method = (init?.method ?? 'GET').toUpperCase();
    const isIncidentCreate = method === 'POST' && path === '/incidents';
    const diagnostic = (
      phase: Parameters<typeof logIncidentDiagnostic>[0],
      details: Parameters<typeof logIncidentDiagnostic>[1] = {},
    ) => {
      if (isIncidentCreate) {
        logIncidentDiagnostic(phase, {
          method: 'POST',
          path: '/incidents',
          apiBaseUrl: this.baseUrl || undefined,
          ...details,
        });
      }
    };

    if (!this.baseUrl) {
      diagnostic('request_blocked', { reason: 'api_base_url_missing' });
      throw new Error('Set VITE_API_BASE_URL to the deployed OpsSentinel API URL.');
    }

    if (!this.options) {
      diagnostic('request_blocked', {
        reason: 'authentication_unavailable',
        accessTokenAvailable: false,
      });
      throw new Error('AWS API requests require an authenticated Cognito session.');
    }

    let accessToken: string;
    try {
      accessToken = await this.options.getAccessToken();
    } catch {
      diagnostic('request_blocked', {
        reason: 'access_token_unavailable',
        accessTokenAvailable: false,
      });
      throw new Error('A Cognito access token is not available. Sign in again and retry.');
    }

    const accessTokenAvailable = typeof accessToken === 'string' && accessToken.length > 0;
    diagnostic('access_token_available', { accessTokenAvailable });
    if (!accessTokenAvailable) {
      diagnostic('request_blocked', {
        reason: 'access_token_unavailable',
        accessTokenAvailable: false,
      });
      throw new Error('A Cognito access token is not available. Sign in again and retry.');
    }

    const headers = new Headers(init?.headers);

    if (init?.body) {
      headers.set('Content-Type', 'application/json');
    }

    headers.set('Authorization', `Bearer ${accessToken}`);
    diagnostic('fetch_started', {
      accessTokenAvailable: true,
      authorizationHeaderPresent: Boolean(headers.get('authorization')),
      contentType: headers.get('content-type'),
      bodyPresent: Boolean(init?.body),
    });

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        credentials: 'omit',
        headers,
      });
      diagnostic('http_response_received', { httpStatus: response.status });
      let payload: ApiEnvelope<T> & ApiErrorEnvelope;
      try {
        payload = (await response.json()) as ApiEnvelope<T> & ApiErrorEnvelope;
      } catch {
        diagnostic('request_failed', { reason: 'invalid_json_response' });
        throw new Error('The OpsSentinel API returned an invalid JSON response.');
      }

      if (!response.ok) {
        const message =
          payload.error?.message ?? `API request failed with status ${response.status}.`;

        if (response.status === 401) {
          this.options.onUnauthorized();
        }

        throw new ApiRequestError(message, response.status, payload.error?.code);
      }

      return payload.data;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        diagnostic('request_failed', { reason: 'request_timeout' });
        throw new Error('The OpsSentinel API request timed out.');
      }
      if (error instanceof TypeError) {
        diagnostic('request_failed', { reason: 'network_or_cors' });
        throw new Error(
          'The OpsSentinel API could not be reached. Check the API URL and CORS origin.',
        );
      }
      if (error instanceof ApiRequestError) {
        diagnostic('request_failed', {
          reason: 'http_error',
          httpStatus: error.status,
        });
      }
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  private hasAnyRole(...roles: ApplicationRole[]): boolean {
    return roles.some((role) => this.options?.roles.includes(role));
  }

  private async refreshAfterWrite<T>(path: string, init?: RequestInit): Promise<T> {
    const result = await this.request<T>(path, init);
    await this.refresh();
    return result;
  }

  private async createWithIdempotency<T>(path: string, input: unknown): Promise<T> {
    const body = JSON.stringify(input);
    const requestFingerprint = `${path}\n${body}`;
    let idempotencyKey = this.pendingCreateKeys.get(requestFingerprint);

    if (!idempotencyKey) {
      idempotencyKey = this.options?.createIdempotencyKey?.() ?? globalThis.crypto?.randomUUID();
      if (!idempotencyKey) {
        if (path === '/incidents') {
          logIncidentDiagnostic('request_blocked', {
            method: 'POST',
            path: '/incidents',
            apiBaseUrl: this.baseUrl || undefined,
            reason: 'idempotency_key_unavailable',
            accessTokenAvailable: false,
          });
        }
        throw new Error('Secure idempotency key generation is unavailable.');
      }
      this.pendingCreateKeys.set(requestFingerprint, idempotencyKey);
    }

    const result = await this.request<T>(path, {
      method: 'POST',
      body,
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
    });
    this.pendingCreateKeys.delete(requestFingerprint);
    await this.refresh();
    return result;
  }

  async getIncidents() {
    return [...this.state.incidents];
  }

  async getIncidentById(id: string) {
    const cached = this.state.incidents.find((incident) => incident.id === id);
    if (cached) return cached;
    return this.request<Incident>(`/incidents/${encodeURIComponent(id)}`);
  }

  async createIncident(input: IncidentInput) {
    return this.createWithIdempotency<Incident>('/incidents', input);
  }

  async updateIncidentStatus(id: string, status: IncidentStatus) {
    return this.refreshAfterWrite<Incident>(`/incidents/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  }

  async getResources() {
    return [...this.state.resources];
  }

  async getResourceById(id: string) {
    return this.state.resources.find((resource) => resource.id === id);
  }

  async getEvents() {
    return [...this.state.events];
  }

  async getRemediations() {
    return [...this.state.remediations];
  }

  async createRemediation(input: RemediationInput) {
    return this.createWithIdempotency<Remediation>('/remediations', input);
  }

  async approveRemediation(id: string) {
    await this.refreshAfterWrite<Remediation>(`/remediations/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
    });
  }

  async rejectRemediation(id: string, reason: string) {
    await this.refreshAfterWrite<Remediation>(`/remediations/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  async cancelRemediation(id: string) {
    await this.refreshAfterWrite<Remediation>(`/remediations/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    });
  }

  async getAuditLogs() {
    return [...this.state.audit];
  }

  async createAuditEntry(_entry: Omit<AuditEntry, 'id' | 'at'>) {
    throw new Error('Audit entries are written by the API from server-validated operations.');
  }

  async exportAuditLogs(records = this.state.audit) {
    return [
      'timestamp,actor,action,resource,incident_id,result',
      ...records.map((row) =>
        [row.at, row.actor, row.action, row.resource, row.incidentId ?? '', row.result]
          .map((cell) => `"${cell.replaceAll('"', '""')}"`)
          .join(','),
      ),
    ].join('\r\n');
  }

  reset() {
    throw new Error('Reset is unavailable in AWS mode.');
  }

  async setEnvironment(environment: string) {
    this.state = { ...this.state, selectedEnvironment: environment };
    this.publish();
  }

  async updateSettings(patch: Partial<DemoState['settings']>) {
    this.state = {
      ...this.state,
      settings: { ...this.state.settings, ...patch },
    };
    this.publish();
  }

  async markNotificationRead(id: string) {
    this.state = {
      ...this.state,
      notifications: this.state.notifications.map((item) =>
        item.id === id ? { ...item, read: true } : item,
      ),
    };
    this.publish();
  }

  async markAllNotificationsRead() {
    this.state = {
      ...this.state,
      notifications: this.state.notifications.map((item) => ({ ...item, read: true })),
    };
    this.publish();
  }
}
