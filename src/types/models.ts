export type Severity = 'Critical' | 'Warning' | 'Info';
export type IncidentStatus = 'Open' | 'Investigating' | 'Mitigated' | 'Resolved' | 'False Positive';
export type RemediationStatus =
  'Pending approval' | 'Approved' | 'Executing' | 'Completed' | 'Rejected' | 'Cancelled' | 'Failed';
export type Health = 'Healthy' | 'Degraded' | 'Unavailable';

export interface TimelineEntry {
  id: string;
  at: string;
  title: string;
  detail: string;
  kind: 'critical' | 'warning' | 'success' | 'info';
}
export interface Incident {
  id: string;
  title: string;
  description: string;
  severity: Severity;
  status: IncidentStatus;
  category: string;
  service: string;
  resourceId: string;
  environment?: string;
  detectedAt: string;
  updatedAt: string;
  assignedTo: string;
  source: string;
  cause: string;
  evidence: string[];
  confidence: number;
  impact: string;
  dependencies: string[];
  timeline: TimelineEntry[];
}
export interface Resource {
  id: string;
  name: string;
  type: string;
  environment: string;
  health: Health;
  cpu: number;
  memory: number;
  latency: number;
  checkedAt: string;
  service: string;
  region: string;
  events: string[];
  incidentIds: string[];
  operations: string[];
}
export interface OpsEvent {
  id: string;
  at: string;
  source: string;
  type: string;
  severity: Severity;
  description: string;
  incidentId?: string;
}
export interface Remediation {
  id: string;
  incidentId: string;
  resourceId: string;
  action: string;
  risk: 'Low' | 'Medium' | 'High';
  status: RemediationStatus;
  requestedBy: string;
  requestedAt: string;
  reason: string;
  expected: string;
  prerequisites: string[];
  rollback: string;
  rejectionReason?: string;
}
export interface Recovery {
  id: string;
  incidentId: string;
  resourceId: string;
  action: string;
  startedAt: string;
  completedAt: string;
  result: 'Simulated success' | 'Failed';
  verification: 'Not verified in demo' | 'Failed';
  timeline: TimelineEntry[];
}
export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  action: string;
  resource: string;
  incidentId?: string;
  result: string;
}
export interface Notification {
  id: string;
  at: string;
  title: string;
  detail: string;
  severity: Severity;
  href: string;
  read: boolean;
}
export interface Settings {
  applicationName: string;
  environment: string;
  timeZone: string;
  dateFormat: 'Regional' | 'ISO';
  email: boolean;
  criticalAlerts: boolean;
  warningAlerts: boolean;
  recoveryNotifications: boolean;
  defaultPriority: Severity;
  approvalRequired: boolean;
  verifyRecovery: boolean;
  collapsedSidebar: boolean;
  compactTables: boolean;
  use24Hour: boolean;
}
export interface DemoState {
  incidents: Incident[];
  resources: Resource[];
  events: OpsEvent[];
  remediations: Remediation[];
  recoveries: Recovery[];
  audit: AuditEntry[];
  notifications: Notification[];
  settings: Settings;
  selectedEnvironment: string;
  recoveryRate: number;
}
export type IncidentInput = Pick<
  Incident,
  'title' | 'description' | 'severity' | 'category' | 'resourceId'
> & { environment: string };

export interface RemediationInput {
  incidentId: string;
  resourceId: string;
  action: string;
  risk: Remediation['risk'];
  reason: string;
  expected: string;
  prerequisites: string[];
  rollback: string;
}
