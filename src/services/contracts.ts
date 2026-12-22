import type {
  AuditEntry,
  DemoState,
  Incident,
  IncidentInput,
  IncidentStatus,
  Remediation,
  RemediationInput,
} from '../types/models';

export type DataMode = 'demo' | 'aws';
export type RuntimeState = 'loading' | 'connected' | 'degraded' | 'error';

export interface RuntimeStatus {
  mode: DataMode;
  state: RuntimeState;
  message?: string;
  apiBaseUrl?: string;
}

export interface IncidentService {
  getIncidents(): Promise<Incident[]>;
  getIncidentById(id: string): Promise<Incident | undefined>;
  createIncident(input: IncidentInput): Promise<Incident>;
  updateIncidentStatus(id: string, status: IncidentStatus): Promise<Incident>;
}
export interface ResourceService {
  getResources(): Promise<DemoState['resources']>;
  getResourceById(id: string): Promise<DemoState['resources'][number] | undefined>;
}
export interface EventService {
  getEvents(): Promise<DemoState['events']>;
}
export interface RemediationService {
  getRemediations(): Promise<Remediation[]>;
  createRemediation(input: RemediationInput): Promise<Remediation>;
  approveRemediation(id: string): Promise<void>;
  rejectRemediation(id: string, reason: string): Promise<void>;
  cancelRemediation(id: string): Promise<void>;
}
export interface AuditService {
  getAuditLogs(): Promise<AuditEntry[]>;
  createAuditEntry(entry: Omit<AuditEntry, 'id' | 'at'>): Promise<void>;
  exportAuditLogs(records?: AuditEntry[]): Promise<string>;
}
export interface OpsService
  extends IncidentService, ResourceService, EventService, RemediationService, AuditService {
  readonly mode: DataMode;
  initialize(): Promise<void>;
  refresh(): Promise<void>;
  getSnapshot(): DemoState;
  getRuntimeStatus(): RuntimeStatus;
  subscribe(listener: () => void): () => void;
  reset(): void;
  setEnvironment(environment: string): Promise<void>;
  updateSettings(patch: Partial<DemoState['settings']>): Promise<void>;
  markNotificationRead(id: string): Promise<void>;
  markAllNotificationsRead(): Promise<void>;
}
