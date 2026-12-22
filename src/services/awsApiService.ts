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

interface ApiEnvelope<T> {
  data: T;
}

interface ApiErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
  };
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

export class AwsApiService implements OpsService {
  readonly mode = 'aws' as const;

  private state = emptyState();

  private listeners = new Set<() => void>();

  private runtime: RuntimeStatus;

  private baseUrl: string;

  private configurationError?: string;

  constructor(baseUrl: string | undefined, configurationError?: string) {
    this.baseUrl = (baseUrl ?? '').trim().replace(/\/+$/, '');
    this.configurationError = configurationError;
    this.runtime = {
      mode: 'aws',
      state: 'loading',
      apiBaseUrl: this.baseUrl || undefined,
      message: configurationError,
    };
    if (configurationError) {
      this.runtime.state = 'error';
    } else if (!this.baseUrl) {
      this.runtime.state = 'error';
      this.runtime.message = 'Set VITE_API_BASE_URL to the deployed OpsSentinel API URL.';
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
      const [health, incidents, resources, events, remediations, recoveries, audit] =
        await Promise.all([
          this.request<{ status: string }>('/health'),
          this.request<Incident[]>('/incidents'),
          this.request<DemoState['resources']>('/resources'),
          this.request<DemoState['events']>('/events'),
          this.request<Remediation[]>('/remediations'),
          this.request<DemoState['recoveries']>('/recovery'),
          this.request<AuditEntry[]>('/audit'),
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
    if (!this.baseUrl) {
      throw new Error('Set VITE_API_BASE_URL to the deployed OpsSentinel API URL.');
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        credentials: 'omit',
        headers: {
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          ...init?.headers,
        },
      });
      let payload: ApiEnvelope<T> & ApiErrorEnvelope;
      try {
        payload = (await response.json()) as ApiEnvelope<T> & ApiErrorEnvelope;
      } catch {
        throw new Error('The OpsSentinel API returned an invalid JSON response.');
      }

      if (!response.ok) {
        const message =
          payload.error?.message ?? `API request failed with status ${response.status}.`;
        throw new Error(message);
      }

      return payload.data;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new Error('The OpsSentinel API request timed out.');
      }
      if (error instanceof TypeError) {
        throw new Error(
          'The OpsSentinel API could not be reached. Check the API URL and CORS origin.',
        );
      }
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  private async refreshAfterWrite<T>(path: string, init?: RequestInit): Promise<T> {
    const result = await this.request<T>(path, init);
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
    return this.refreshAfterWrite<Incident>('/incidents', {
      method: 'POST',
      body: JSON.stringify(input),
    });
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
    return this.refreshAfterWrite<Remediation>('/remediations', {
      method: 'POST',
      body: JSON.stringify(input),
    });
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
