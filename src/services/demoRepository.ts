import { initialState } from '../data/seed';
import type {
  AuditEntry,
  DemoState,
  Incident,
  IncidentInput,
  IncidentStatus,
  Remediation,
  RemediationInput,
  TimelineEntry,
} from '../types/models';
import type { OpsService, RuntimeStatus } from './contracts';

const STORAGE_KEY = 'opssentinel.demo.v1';
const stamp = () => new Date().toISOString();
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const makeId = (prefix: string, count: number) => `${prefix}-${String(count).padStart(3, '0')}`;
function loadState(): DemoState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && 'incidents' in parsed && 'settings' in parsed) {
        const candidate = parsed as Partial<DemoState>;
        const arrayKeys: Array<
          keyof Pick<
            DemoState,
            | 'incidents'
            | 'resources'
            | 'events'
            | 'remediations'
            | 'recoveries'
            | 'audit'
            | 'notifications'
          >
        > = [
          'incidents',
          'resources',
          'events',
          'remediations',
          'recoveries',
          'audit',
          'notifications',
        ];
        const arraysValid = arrayKeys.every((key) => Array.isArray(candidate[key]));
        if (
          arraysValid &&
          candidate.settings &&
          typeof candidate.settings === 'object' &&
          typeof candidate.selectedEnvironment === 'string' &&
          typeof candidate.recoveryRate === 'number'
        )
          return { ...copy(initialState), ...candidate };
      }
    }
  } catch {
    /* Invalid or unavailable storage falls back to the deterministic seed. */
  }
  return copy(initialState);
}

class DemoRepository implements OpsService {
  readonly mode = 'demo' as const;

  private runtime: RuntimeStatus = {
    mode: 'demo',
    state: 'connected',
    message: 'Data is stored in this browser as deterministic demonstration records.',
  };

  private data = loadState();

  private listeners = new Set<() => void>();

  getSnapshot = () => this.data;

  getRuntimeStatus = () => this.runtime;

  async initialize() {}

  async refresh() {
    this.listeners.forEach((listener) => listener());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private commit() {
    this.data = { ...this.data };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      /* The current session remains usable when storage is unavailable. */
    }
    this.listeners.forEach((listener) => listener());
  }
  private audit(
    action: string,
    resource: string,
    incidentId: string | undefined,
    result: string,
    actor = 'Operations Engineer',
  ) {
    const entry: AuditEntry = {
      id: makeId('AUD-2026', this.data.audit.length + 42),
      at: stamp(),
      actor,
      action,
      resource,
      incidentId,
      result,
    };
    this.data.audit = [entry, ...this.data.audit];
  }
  private timeline(incident: Incident, title: string, detail: string, kind: TimelineEntry['kind']) {
    incident.timeline = [
      ...incident.timeline,
      { id: `TL-${Date.now()}`, at: stamp(), title, detail, kind },
    ];
    incident.updatedAt = stamp();
  }
  async getIncidents() {
    return copy(this.data.incidents);
  }
  async getIncidentById(id: string) {
    const found = this.data.incidents.find((item) => item.id === id);
    return found ? copy(found) : undefined;
  }
  async getResources() {
    return copy(this.data.resources);
  }
  async getResourceById(id: string) {
    const found = this.data.resources.find((item) => item.id === id);
    return found ? copy(found) : undefined;
  }
  async getEvents() {
    return copy(this.data.events);
  }
  async getRemediations() {
    return copy(this.data.remediations);
  }
  async getAuditLogs() {
    return copy(this.data.audit);
  }

  async createRemediation(input: RemediationInput) {
    const incident = this.data.incidents.find((item) => item.id === input.incidentId);
    if (!incident) throw new Error('The related incident was not found.');

    let sequence = this.data.remediations.length + 1;
    let identifier = makeId('REM-2026', sequence);
    while (this.data.remediations.some((item) => item.id === identifier)) {
      sequence += 1;
      identifier = makeId('REM-2026', sequence);
    }

    const remediation: Remediation = {
      id: identifier,
      ...input,
      status: 'Pending approval',
      requestedBy: 'Operations Engineer',
      requestedAt: stamp(),
    };
    this.data.remediations = [remediation, ...this.data.remediations];
    this.timeline(
      incident,
      'Remediation requested',
      `${input.action} was submitted for engineer review.`,
      'info',
    );
    this.audit(
      'Remediation requested',
      remediation.resourceId,
      remediation.incidentId,
      'Pending approval',
    );
    this.commit();
    return copy(remediation);
  }
  async createAuditEntry(entry: Omit<AuditEntry, 'id' | 'at'>) {
    this.audit(entry.action, entry.resource, entry.incidentId, entry.result, entry.actor);
    this.commit();
  }
  async exportAuditLogs(records = this.data.audit) {
    return [
      'timestamp,actor,action,resource,incident_id,result',
      ...records.map((row) =>
        [row.at, row.actor, row.action, row.resource, row.incidentId ?? '', row.result]
          .map((cell) => `"${cell.replaceAll('"', '""')}"`)
          .join(','),
      ),
    ].join('\r\n');
  }
  async createIncident(input: IncidentInput) {
    const resource = this.data.resources.find((item) => item.id === input.resourceId);
    const id = `INC-2026-${String(this.data.incidents.length + 1).padStart(3, '0')}`;
    const incident: Incident = {
      id,
      title: input.title,
      description: input.description,
      severity: input.severity,
      status: 'Open',
      category: input.category,
      service: resource?.service ?? 'Application Worker',
      resourceId: input.resourceId,
      environment: input.environment,
      detectedAt: stamp(),
      updatedAt: stamp(),
      assignedTo: 'Unassigned',
      source: 'Engineer reported',
      cause: 'Investigation is pending. This demonstration provides no machine-learning diagnosis.',
      evidence: ['Incident created manually by an engineer'],
      confidence: 0,
      impact: 'Impact assessment is pending engineer review.',
      dependencies: [],
      timeline: [
        {
          id: `TL-${Date.now()}`,
          at: stamp(),
          title: 'Incident created',
          detail: 'Incident was entered in the local demonstration workspace.',
          kind: 'info',
        },
      ],
    };
    this.data.incidents = [incident, ...this.data.incidents];
    this.data.events = [
      {
        id: `EVT-${98150 + this.data.events.length}`,
        at: stamp(),
        source: resource?.name ?? input.resourceId,
        type: 'Engineer report',
        severity: input.severity,
        description: input.title,
        incidentId: id,
      },
      ...this.data.events,
    ];
    const shouldNotify =
      incident.severity === 'Critical'
        ? this.data.settings.criticalAlerts
        : incident.severity === 'Warning'
          ? this.data.settings.warningAlerts
          : true;
    if (shouldNotify)
      this.data.notifications = [
        {
          id: `NTF-${Date.now()}`,
          at: stamp(),
          title: 'Incident created',
          detail: `${incident.id} · ${incident.title}`,
          severity: incident.severity,
          href: `/incidents/${id}`,
          read: false,
        },
        ...this.data.notifications,
      ];
    this.audit('Incident created', incident.resourceId, id, 'Open');
    this.commit();
    return copy(incident);
  }
  async updateIncidentStatus(id: string, status: IncidentStatus) {
    const incident = this.data.incidents.find((item) => item.id === id);
    if (!incident) throw new Error('Incident was not found.');
    const previous = incident.status;
    incident.status = status;
    this.timeline(
      incident,
      `Status changed to ${status}`,
      `Status changed from ${previous} to ${status} by Operations Engineer.`,
      status === 'Resolved' ? 'success' : status === 'False Positive' ? 'warning' : 'info',
    );
    this.audit('Incident status changed', incident.resourceId, id, `${previous} → ${status}`);
    this.commit();
    return copy(incident);
  }
  async approveRemediation(id: string) {
    const remediation = this.requireRemediation(id);
    if (remediation.status !== 'Pending approval')
      throw new Error('This request is no longer awaiting approval.');
    const incident = this.data.incidents.find((item) => item.id === remediation.incidentId);
    this.audit(
      'Remediation approved',
      remediation.resourceId,
      remediation.incidentId,
      remediation.action,
    );
    if (incident)
      this.timeline(
        incident,
        'Remediation approved',
        `${remediation.action} was approved in demo mode.`,
        'info',
      );
    remediation.status = 'Approved';
    this.commit();
    remediation.status = 'Executing';
    const startedAt = stamp();
    if (incident)
      this.timeline(
        incident,
        'Demo execution started',
        'Local workflow simulation began after engineer approval.',
        'info',
      );
    this.commit();
    await new Promise((resolve) => window.setTimeout(resolve, 550));
    remediation.status = 'Completed';
    const completedAt = stamp();
    const recovery = {
      id: makeId('RCV-2026', this.data.recoveries.length + 9),
      incidentId: remediation.incidentId,
      resourceId: remediation.resourceId,
      action: remediation.action,
      startedAt,
      completedAt,
      result: 'Simulated success' as const,
      verification: 'Not verified in demo' as const,
      timeline: [
        {
          id: `TL-${Date.now()}-a`,
          at: startedAt,
          title: 'Demo execution started',
          detail: 'Local workflow simulation began after approval.',
          kind: 'info' as const,
        },
        {
          id: `TL-${Date.now()}-b`,
          at: completedAt,
          title: 'Demo action completed',
          detail: 'The simulated operation returned success; no real resource was changed.',
          kind: 'success' as const,
        },
        {
          id: `TL-${Date.now()}-c`,
          at: completedAt,
          title: 'Health remains unverified',
          detail: 'Demo mode cannot verify actual infrastructure health.',
          kind: 'warning' as const,
        },
      ],
    };
    this.data.recoveries = [recovery, ...this.data.recoveries];
    this.audit(
      'Demo recovery completed',
      remediation.resourceId,
      remediation.incidentId,
      'Simulated success; health not verified',
    );
    if (incident)
      this.timeline(
        incident,
        'Demo recovery completed',
        'Simulated action completed. Actual resource health was not verified.',
        'warning',
      );
    if (this.data.settings.recoveryNotifications)
      this.data.notifications = [
        {
          id: `NTF-${Date.now()}`,
          at: completedAt,
          title: 'Demo recovery completed',
          detail: `${remediation.action} · actual health not verified`,
          severity: 'Info',
          href: '/recovery',
          read: false,
        },
        ...this.data.notifications,
      ];
    this.commit();
  }
  async rejectRemediation(id: string, reason: string) {
    const remediation = this.requireRemediation(id);
    if (remediation.status !== 'Pending approval')
      throw new Error('This request is no longer awaiting approval.');
    remediation.status = 'Rejected';
    remediation.rejectionReason = reason.trim();
    this.audit(
      'Remediation rejected',
      remediation.resourceId,
      remediation.incidentId,
      reason.trim(),
    );
    const incident = this.data.incidents.find((item) => item.id === remediation.incidentId);
    if (incident) this.timeline(incident, 'Remediation rejected', reason.trim(), 'warning');
    this.commit();
  }
  async cancelRemediation(id: string) {
    const remediation = this.requireRemediation(id);
    if (remediation.status !== 'Pending approval')
      throw new Error('Only pending requests can be cancelled.');
    remediation.status = 'Cancelled';
    this.audit(
      'Remediation cancelled',
      remediation.resourceId,
      remediation.incidentId,
      remediation.action,
    );
    const incident = this.data.incidents.find((item) => item.id === remediation.incidentId);
    if (incident)
      this.timeline(
        incident,
        'Remediation cancelled',
        'The pending request was cancelled by Operations Engineer.',
        'info',
      );
    this.commit();
  }
  private requireRemediation(id: string): Remediation {
    const item = this.data.remediations.find((entry) => entry.id === id);
    if (!item) throw new Error('Remediation request was not found.');
    return item;
  }
  async updateSettings(patch: Partial<DemoState['settings']>) {
    this.data.settings = { ...this.data.settings, ...patch };
    this.audit(
      'Application settings changed',
      'OpsSentinel',
      undefined,
      Object.keys(patch).join(', '),
    );
    this.commit();
  }
  async setEnvironment(environment: string) {
    this.data.selectedEnvironment = environment;
    this.audit(
      'Application settings changed',
      'OpsSentinel',
      undefined,
      `Environment view: ${environment}`,
    );
    this.commit();
  }
  async markNotificationRead(id: string) {
    this.data.notifications = this.data.notifications.map((item) =>
      item.id === id ? { ...item, read: true } : item,
    );
    this.commit();
  }
  async markAllNotificationsRead() {
    this.data.notifications = this.data.notifications.map((item) => ({ ...item, read: true }));
    this.commit();
  }
  reset() {
    this.data = copy(initialState);
    this.commit();
  }
}
export const demoRepository = new DemoRepository();
