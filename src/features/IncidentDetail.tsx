import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleHelp,
  ClipboardList,
  GitBranch,
  RotateCw,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { useOps } from '../app/OpsProvider';
import { useAuth } from '../auth/AuthProvider';
import {
  Button,
  ConfirmDialog,
  PageHeading,
  Panel,
  SeverityMark,
  StatusBadge,
  formatDate,
} from '../components/ui/Shared';
import type { IncidentStatus, Remediation, RemediationInput } from '../types/models';

export function IncidentDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data, runtime, service, toast } = useOps();
  const auth = useAuth();
  const canRespond = auth.hasAnyRole('ADMIN', 'RESPONDER');
  const incident = data.incidents.find((item) => item.id === id);
  const [confirm, setConfirm] = useState<IncidentStatus | null>(null);
  const [statusMenu, setStatusMenu] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestSaving, setRequestSaving] = useState(false);
  const [request, setRequest] = useState({
    action: '',
    risk: 'Medium' as Remediation['risk'],
    reason: '',
    expected: '',
    prerequisites: '',
    rollback: '',
  });
  const resource = data.resources.find((item) => item.id === incident?.resourceId);
  const remediation = useMemo(
    () => incident && data.remediations.find((item) => item.incidentId === incident.id),
    [data.remediations, incident],
  );
  if (!incident)
    return (
      <div className="page-stack">
        <PageHeading
          eyebrow="INCIDENT RECORD"
          title={
            service.mode === 'aws' && runtime.state === 'loading'
              ? 'Loading incident'
              : service.mode === 'aws' && runtime.state !== 'connected'
                ? 'Incident unavailable'
                : 'Incident not found'
          }
          subtitle={
            service.mode === 'aws' && runtime.state === 'loading'
              ? 'Waiting for the persisted incident list to load.'
              : service.mode === 'aws' && runtime.state !== 'connected'
                ? (runtime.message ?? 'The API records could not be loaded.')
                : 'This incident identifier does not exist in the current data source.'
          }
          actions={
            <Button onClick={() => navigate('/incidents')}>
              <ArrowLeft size={14} />
              Incident register
            </Button>
          }
        />
        <Panel>
          <p className="muted-paragraph">
            Incident identifier <span className="mono">{id}</span>.
            {service.mode === 'aws' && runtime.state !== 'connected'
              ? ' The API connection must be available before the incident can be checked.'
              : ' No matching record was returned by the current data source.'}
          </p>
        </Panel>
      </div>
    );
  const update = async (next: IncidentStatus) => {
    try {
      await service.updateIncidentStatus(incident.id, next);
      toast(`${incident.id} marked ${next.toLowerCase()}.`);
      setConfirm(null);
      setStatusMenu(false);
    } catch (error) {
      toast(
        error instanceof Error ? error.message : 'Incident status could not be updated.',
        'error',
      );
    }
  };
  const quickAction = (next: IncidentStatus) => {
    if (next === 'Resolved' || next === 'False Positive') setConfirm(next);
    else void update(next);
  };
  const submitRemediation = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input: RemediationInput = {
      incidentId: incident.id,
      resourceId: incident.resourceId,
      action: request.action.trim(),
      risk: request.risk,
      reason: request.reason.trim(),
      expected: request.expected.trim(),
      prerequisites: request.prerequisites
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean),
      rollback: request.rollback.trim(),
    };
    setRequestSaving(true);
    try {
      const created = await service.createRemediation(input);
      toast(`Remediation ${created.id} was submitted for approval.`, 'success');
      setRequestOpen(false);
    } catch (error) {
      toast(
        error instanceof Error ? error.message : 'Remediation request could not be created.',
        'error',
      );
    } finally {
      setRequestSaving(false);
    }
  };
  return (
    <div className="page-stack incident-detail-page">
      <div className="back-row">
        <Link to="/incidents">
          <ArrowLeft size={14} />
          Incident register
        </Link>
        <span className="mono">{incident.id}</span>
      </div>
      <PageHeading
        eyebrow={`INCIDENT / ${incident.category.toUpperCase()}`}
        title={incident.title}
        subtitle={`Detected ${formatDate(incident.detectedAt)} · ${incident.source}`}
        actions={
          <>
            <div className="detail-action-status">
              <StatusBadge value={incident.status} />
              <SeverityMark value={incident.severity} />
            </div>
            {canRespond && (
              <div className="status-menu-wrap">
                <Button size="sm" onClick={() => setStatusMenu(!statusMenu)}>
                  Update status <ChevronDown size={13} />
                </Button>
                {statusMenu && (
                  <div className="status-menu">
                    {(
                      [
                        'Open',
                        'Investigating',
                        'Mitigated',
                        'Resolved',
                        'False Positive',
                      ] as IncidentStatus[]
                    ).map((value) => (
                      <button
                        key={value}
                        disabled={incident.status === value}
                        onClick={() => quickAction(value)}
                      >
                        {value === incident.status && <Check size={13} />}
                        {value !== incident.status && <span className="menu-spacer" />}
                        {value}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        }
      />
      <div className="incident-overview-strip">
        <span>
          <small>ASSIGNED ENGINEER</small>
          <strong>{incident.assignedTo}</strong>
        </span>
        <span>
          <small>AFFECTED SERVICE</small>
          <strong>{incident.service}</strong>
        </span>
        <span>
          <small>RESOURCE</small>
          <strong className="mono">{resource?.name ?? incident.resourceId}</strong>
        </span>
        <span>
          <small>LAST UPDATED</small>
          <strong>{formatDate(incident.updatedAt)}</strong>
        </span>
        <span className={`strip-demo ${service.mode === 'aws' ? 'strip-api' : ''}`}>
          <i />
          {service.mode === 'demo' ? 'DEMO RECORD' : 'API RECORD'}
        </span>
      </div>
      <div className="incident-workspace-grid">
        <div className="incident-primary-column">
          <Panel
            title="Incident overview"
            description="Reported condition and current operational context"
          >
            <p className="incident-description">{incident.description}</p>
            <div className="overview-facts">
              <div>
                <span>Category</span>
                <strong>{incident.category}</strong>
              </div>
              <div>
                <span>Detection source</span>
                <strong>{incident.source}</strong>
              </div>
              <div>
                <span>Environment</span>
                <strong>
                  {incident.environment ?? resource?.environment ?? 'Unspecified'}
                  {service.mode === 'demo' ? ' · ap-south-1' : ''}
                </strong>
              </div>
              <div>
                <span>Resource identifier</span>
                <strong className="mono">{incident.resourceId}</strong>
              </div>
            </div>
          </Panel>
          <Panel
            title="Impact assessment"
            description={
              service.mode === 'demo'
                ? 'Estimated impact based on the current demonstration record'
                : 'Operator supplied context; no telemetry based impact estimate is configured'
            }
          >
            <div className="impact-callout">
              <div className="impact-icon">
                <TriangleAlert size={16} />
              </div>
              <div>
                <strong>Operational impact estimate</strong>
                <p>{incident.impact}</p>
              </div>
            </div>
            <div className="impact-grid">
              <div>
                <span>{service.mode === 'demo' ? 'Service degradation' : 'Reported severity'}</span>
                <strong>
                  {service.mode === 'demo'
                    ? incident.severity === 'Critical'
                      ? 'Elevated'
                      : incident.severity === 'Warning'
                        ? 'Limited'
                        : 'No confirmed'
                    : incident.severity}
                </strong>
              </div>
              <div>
                <span>Affected resources</span>
                <strong>1 resource · {incident.service}</strong>
              </div>
            </div>
            <div className="dependency-list">
              <span>Related dependencies</span>
              {incident.dependencies.length ? (
                incident.dependencies.map((item) => (
                  <span className="dependency-chip" key={item}>
                    <GitBranch size={12} />
                    {item}
                  </span>
                ))
              ) : (
                <span className="muted-cell">None identified</span>
              )}
            </div>
          </Panel>
          <Panel
            title="Root cause analysis"
            description={
              service.mode === 'demo'
                ? 'Transparent rule-based explanation · no ML model is running'
                : 'Incident record context · automated diagnosis is not configured'
            }
          >
            <div className="cause-header">
              <div>
                <div className="eyebrow">PROBABLE CAUSE</div>
                <h3>{incident.cause}</h3>
              </div>
              <div className="confidence-box">
                <strong>{incident.confidence}%</strong>
                <span>CONFIDENCE</span>
              </div>
            </div>
            <div className="confidence-track">
              <i style={{ width: `${incident.confidence}%` }} />
            </div>
            <div className="evidence-heading">
              <span>SUPPORTING EVIDENCE</span>
              <span>
                {service.mode === 'demo' ? 'DEMO TELEMETRY OBSERVATIONS' : 'API RECORD EVIDENCE'}
              </span>
            </div>
            <ul className="evidence-list">
              {incident.evidence.map((item, index) => (
                <li key={item}>
                  <span className="evidence-index">0{index + 1}</span>
                  <span>{item}</span>
                  <Check size={14} />
                </li>
              ))}
            </ul>
            <p className="analysis-disclaimer">
              <CircleHelp size={13} />
              {service.mode === 'demo'
                ? 'This explanation uses prewritten sample telemetry. It is not generated by a live diagnostic model.'
                : 'The API does not connect to a diagnostic model or live telemetry source.'}
            </p>
          </Panel>
          <Panel
            title="Incident timeline"
            description={`${incident.timeline.length} recorded workflow events`}
          >
            <div className="incident-timeline">
              {[...incident.timeline]
                .sort((a, b) => a.at.localeCompare(b.at))
                .map((entry) => (
                  <div className="incident-timeline-row" key={entry.id}>
                    <div className={`timeline-node timeline-${entry.kind}`} />
                    <div className="incident-timeline-copy">
                      <div>
                        <strong>{entry.title}</strong>
                        <time>{formatDate(entry.at)}</time>
                      </div>
                      <p>{entry.detail}</p>
                    </div>
                  </div>
                ))}
            </div>
          </Panel>
        </div>
        <div className="incident-side-column">
          <Panel
            title="Recommended remediation"
            description={
              service.mode === 'demo'
                ? 'Engineer-controlled demonstration workflow'
                : 'Create and review an engineer-authored proposal'
            }
          >
            <div className="recommendation-icon">
              <ShieldCheck size={19} />
            </div>
            <div className="eyebrow recommendation-label">PROPOSED OPERATION</div>
            <h3 className="recommendation-title">
              {remediation?.action ??
                (service.mode === 'demo' ? 'Review service telemetry' : 'Review incident record')}
            </h3>
            <p className="recommendation-reason">
              {remediation?.reason ??
                (service.mode === 'demo'
                  ? 'No remediation request exists yet. Review the sample signals and create a controlled proposal when appropriate.'
                  : 'No remediation request exists yet. Use the incident record to prepare a proposal for review.')}
            </p>
            {remediation && (
              <div className="recommendation-meta">
                <div>
                  <span>Risk classification</span>
                  <strong className={`risk-text risk-${remediation.risk.toLowerCase()}`}>
                    {remediation.risk} risk
                  </strong>
                </div>
                <div>
                  <span>Expected outcome</span>
                  <strong>{remediation.expected}</strong>
                </div>
                <div>
                  <span>Approval</span>
                  <strong>Engineer approval required</strong>
                </div>
                <div>
                  <span>Request status</span>
                  <StatusBadge value={remediation.status} />
                </div>
              </div>
            )}
            {canRespond && (
              <div className="recommendation-actions">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() =>
                    remediation
                      ? navigate(`/remediation?request=${remediation.id}`)
                      : setRequestOpen(true)
                  }
                >
                  {remediation ? 'Review remediation' : 'Create request'} <ArrowUpRight size={14} />
                </Button>
                <span>{service.mode === 'demo' ? 'SIMULATED ONLY' : 'APPROVAL REQUIRED'}</span>
              </div>
            )}
            <p className="recommendation-disclaimer">
              {service.mode === 'demo'
                ? 'No AWS resources are changed by this demo workflow.'
                : 'Approval records a decision only. This API does not execute infrastructure changes.'}
            </p>
          </Panel>
          <Panel
            title="Affected resource"
            description={
              service.mode === 'demo'
                ? 'Illustrative infrastructure context'
                : 'Resource reference; live health telemetry is not connected'
            }
          >
            <div className="resource-summary">
              <div className="resource-summary-icon">
                <ClipboardList size={16} />
              </div>
              <div>
                <strong>{resource?.name ?? incident.resourceId}</strong>
                <span className="mono">{incident.resourceId}</span>
              </div>
              <StatusBadge value={resource?.health ?? 'Unknown'} />
            </div>
            {resource && service.mode === 'demo' && (
              <>
                <div className="resource-bars">
                  <div>
                    <span>CPU</span>
                    <b>{resource.cpu}%</b>
                  </div>
                  <div className="mini-meter">
                    <i style={{ width: `${resource.cpu}%` }} />
                  </div>
                  <div>
                    <span>Memory</span>
                    <b>{resource.memory}%</b>
                  </div>
                  <div className="mini-meter memory-meter">
                    <i style={{ width: `${resource.memory}%` }} />
                  </div>
                  <div>
                    <span>Latency</span>
                    <b>{resource.latency} ms</b>
                  </div>
                </div>
                <Link className="panel-link" to="/infrastructure">
                  Open resource inventory <ArrowUpRight size={13} />
                </Link>
              </>
            )}
          </Panel>
          {canRespond && (
            <Panel
              title="Response actions"
              description={
                service.mode === 'demo'
                  ? 'Update this local incident record'
                  : 'Update the persisted incident and append a server audit record'
              }
            >
              <div className="response-action-list">
                <button
                  disabled={incident.status === 'Investigating'}
                  onClick={() => quickAction('Investigating')}
                >
                  <span className="response-action-icon">
                    <RotateCw size={14} />
                  </span>
                  <span>
                    <strong>Mark investigating</strong>
                    <small>Acknowledge and assign for review</small>
                  </span>
                  <ArrowUpRight size={13} />
                </button>
                <button
                  disabled={incident.status === 'Resolved'}
                  onClick={() => quickAction('Resolved')}
                >
                  <span className="response-action-icon">
                    <Check size={14} />
                  </span>
                  <span>
                    <strong>Mark as resolved</strong>
                    <small>Record resolution in the timeline</small>
                  </span>
                  <ArrowUpRight size={13} />
                </button>
                <button
                  disabled={incident.status === 'False Positive'}
                  onClick={() => quickAction('False Positive')}
                >
                  <span className="response-action-icon">
                    <CircleHelp size={14} />
                  </span>
                  <span>
                    <strong>Mark false positive</strong>
                    <small>Close with a classification note</small>
                  </span>
                  <ArrowUpRight size={13} />
                </button>
              </div>
            </Panel>
          )}
        </div>
      </div>
      {confirm && (
        <ConfirmDialog
          title={`Mark incident ${confirm.toLowerCase()}?`}
          detail={`This updates ${incident.id}, appends a timeline event, and records the status change in the ${service.mode === 'demo' ? 'local' : 'server'} audit log.`}
          confirmLabel={`Mark ${confirm.toLowerCase()}`}
          onConfirm={() => void update(confirm)}
          onCancel={() => setConfirm(null)}
          danger={confirm === 'False Positive'}
        />
      )}
      {requestOpen && (
        <div className="overlay modal-overlay">
          <div className="modal remediation-request-modal" role="dialog" aria-modal="true">
            <div className="modal-head">
              <div>
                <div className="eyebrow">ENGINEER PROPOSAL</div>
                <h2>Request remediation</h2>
                <p>Submission creates a pending review record. It does not run an operation.</p>
              </div>
              <button
                className="icon-button"
                onClick={() => setRequestOpen(false)}
                aria-label="Close remediation request"
              >
                ×
              </button>
            </div>
            <form className="form-grid" onSubmit={(event) => void submitRemediation(event)}>
              <label className="form-field form-field-full">
                <span>Proposed action</span>
                <input
                  required
                  maxLength={120}
                  value={request.action}
                  onChange={(event) => setRequest({ ...request, action: event.target.value })}
                  placeholder="For example, restart the affected worker"
                />
              </label>
              <label className="form-field">
                <span>Risk</span>
                <select
                  value={request.risk}
                  onChange={(event) =>
                    setRequest({ ...request, risk: event.target.value as Remediation['risk'] })
                  }
                >
                  <option>Low</option>
                  <option>Medium</option>
                  <option>High</option>
                </select>
              </label>
              <label className="form-field">
                <span>Expected outcome</span>
                <input
                  required
                  maxLength={1000}
                  value={request.expected}
                  onChange={(event) => setRequest({ ...request, expected: event.target.value })}
                />
              </label>
              <label className="form-field form-field-full">
                <span>Reason</span>
                <textarea
                  required
                  minLength={8}
                  maxLength={1000}
                  rows={3}
                  value={request.reason}
                  onChange={(event) => setRequest({ ...request, reason: event.target.value })}
                />
              </label>
              <label className="form-field form-field-full">
                <span>Prerequisites, one per line</span>
                <textarea
                  rows={2}
                  value={request.prerequisites}
                  onChange={(event) =>
                    setRequest({ ...request, prerequisites: event.target.value })
                  }
                />
              </label>
              <label className="form-field form-field-full">
                <span>Rollback plan</span>
                <textarea
                  required
                  maxLength={1000}
                  rows={2}
                  value={request.rollback}
                  onChange={(event) => setRequest({ ...request, rollback: event.target.value })}
                />
              </label>
              <div className="modal-actions form-field-full">
                <Button type="button" onClick={() => setRequestOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={requestSaving}>
                  {requestSaving ? 'Submitting…' : 'Submit for approval'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
