import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Download,
  FileClock,
  RotateCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useOps } from '../app/OpsProvider';
import { useAuth } from '../auth/AuthProvider';
import {
  Button,
  ConfirmDialog,
  Drawer,
  EmptyState,
  MetricCard,
  PageHeading,
  Panel,
  SearchField,
  SelectField,
  StatusBadge,
  TableShell,
  formatDate,
  formatRelative,
} from '../components/ui/Shared';
import type { Remediation } from '../types/models';
import {
  canApproveRemediation,
  canManageOperationalSettings,
  canShowCancelAction,
} from './remediationPermissions';

export function RemediationPage() {
  const { data, service, toast } = useOps();
  const auth = useAuth();
  const canApprove = canApproveRemediation(auth.user?.roles ?? []);
  const [params] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(params.get('request'));
  const [tab, setTab] = useState('All');
  const [search, setSearch] = useState('');
  const [confirm, setConfirm] = useState<'approve' | 'cancel' | 'reject' | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const selected = data.remediations.find((item) => item.id === selectedId);
  const tabs = [
    'All',
    'Pending approval',
    'Approved',
    'Executing',
    'Completed',
    'Rejected',
    'Cancelled',
  ];
  const filtered = useMemo(
    () =>
      data.remediations.filter((item) => {
        const incident = data.incidents.find((row) => row.id === item.incidentId);
        const resource = data.resources.find((row) => row.id === item.resourceId);
        return (
          `${item.id} ${item.action} ${incident?.title ?? ''} ${resource?.name ?? ''}`
            .toLowerCase()
            .includes(search.toLowerCase()) &&
          (tab === 'All' || item.status === tab)
        );
      }),
    [data.remediations, data.incidents, data.resources, search, tab],
  );
  const metricCount = (status: string) =>
    data.remediations.filter((item) => item.status === status).length;
  const decision = async (type: 'approve' | 'cancel' | 'reject') => {
    if (!selected) return;
    try {
      if (type === 'approve') {
        await service.approveRemediation(selected.id);
        toast(
          service.mode === 'demo'
            ? 'Approval recorded. Demo execution completed; resource health remains unverified.'
            : 'Approval recorded. No infrastructure action was executed.',
          'info',
        );
      } else if (type === 'cancel') {
        await service.cancelRemediation(selected.id);
        toast('Pending remediation cancelled and recorded in audit.');
      } else {
        await service.rejectRemediation(selected.id, reason);
        toast('Remediation rejected and the decision was added to audit history.', 'info');
        setReason('');
      }
      setConfirm(null);
      setSelectedId(null);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Workflow action failed.', 'error');
      setConfirm(null);
    }
  };
  const reject = () => {
    if (!selected) return;
    if (reason.trim().length < 8) {
      setReasonError('Enter at least 8 characters describing the decision.');
      return;
    }
    setRejecting(false);
    setConfirm('reject');
  };
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="RESPONSE / CONTROLLED OPERATIONS"
        title="Remediation Center"
        subtitle="Review, approve, and track controlled recovery operations."
        actions={
          <span className="workflow-lock">
            <ShieldCheck size={15} />
            Human approval required
          </span>
        }
      />
      <div className="demo-notice">
        <span className="demo-notice-mark">{service.mode === 'demo' ? 'D' : 'A'}</span>
        <span>
          <strong>
            {service.mode === 'demo'
              ? 'Simulated workflow operations only'
              : 'Approval decisions only'}
          </strong>
          <span>
            {service.mode === 'demo'
              ? 'No AWS resource is modified. Approval runs a local simulation and health remains unverified.'
              : 'Approvals are persisted as decisions. The API does not execute changes or verify resource health.'}
          </span>
        </span>
      </div>
      <div className="metric-grid metric-grid-five">
        <MetricCard
          label="Pending approval"
          value={metricCount('Pending approval')}
          note="Awaiting an engineer decision"
          tone="amber"
        />
        <MetricCard label="Approved" value={metricCount('Approved')} note="Decision recorded" />
        <MetricCard
          label="Executing"
          value={metricCount('Executing')}
          note={service.mode === 'demo' ? 'Demo action in progress' : 'Execution is not configured'}
          tone="neutral"
        />
        <MetricCard
          label="Completed"
          value={metricCount('Completed')}
          note={
            service.mode === 'demo' ? 'Simulated action complete' : 'No execution results stored'
          }
          tone="green"
        />
        <MetricCard
          label="Failed"
          value={metricCount('Failed')}
          note={service.mode === 'demo' ? 'Demo operation errors' : 'Execution is not configured'}
          tone="critical"
        />
      </div>
      <Panel
        title="Remediation queue"
        description="Engineer requested operations and their current decisions"
      >
        <div className="tabs remediation-tabs" role="tablist" aria-label="Remediation status">
          {tabs.map((item) => (
            <button
              className={tab === item ? 'tab active' : 'tab'}
              role="tab"
              aria-selected={tab === item}
              key={item}
              onClick={() => setTab(item)}
            >
              {item}
              <span>{item === 'All' ? data.remediations.length : metricCount(item)}</span>
            </button>
          ))}
        </div>
        <div className="table-toolbar">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search request, incident or resource…"
          />
          <span className="table-label">{filtered.length} REQUESTS</span>
        </div>
        {filtered.length ? (
          <TableShell>
            <thead>
              <tr>
                <th>REQUEST</th>
                <th>RELATED INCIDENT</th>
                <th>RESOURCE</th>
                <th>PROPOSED ACTION</th>
                <th>RISK</th>
                <th>STATUS</th>
                <th>REQUESTED BY</th>
                <th>REQUESTED</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => {
                const incident = data.incidents.find((row) => row.id === item.incidentId);
                const resource = data.resources.find((row) => row.id === item.resourceId);
                return (
                  <tr
                    className="clickable-row"
                    key={item.id}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <td className="mono event-id-cell">{item.id}</td>
                    <td>
                      <span className="table-main-cell">{item.incidentId}</span>
                      <small className="table-sub-cell">{incident?.title}</small>
                    </td>
                    <td>{resource?.name ?? item.resourceId}</td>
                    <td>{item.action}</td>
                    <td>
                      <span className={`risk-chip risk-${item.risk.toLowerCase()}`}>
                        {item.risk}
                      </span>
                    </td>
                    <td>
                      <StatusBadge value={item.status} />
                    </td>
                    <td>{item.requestedBy}</td>
                    <td className="mono muted-cell">{formatRelative(item.requestedAt)}</td>
                    <td>
                      <button className="table-arrow" aria-label={`Review ${item.id}`}>
                        <ArrowUpRight size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </TableShell>
        ) : (
          <EmptyState
            title="No remediation requests"
            detail="No requests match the selected status or search."
          />
        )}
      </Panel>
      {selected && (
        <RemediationDrawer
          item={selected}
          canApprove={canApprove}
          canCancel={canShowCancelAction(auth.user?.roles ?? [], auth.user?.subject, selected)}
          onClose={() => setSelectedId(null)}
          onApprove={() => setConfirm('approve')}
          onReject={() => {
            setRejecting(true);
            setReason('');
          }}
          onCancel={() => setConfirm('cancel')}
        />
      )}
      {confirm && selected && (
        <ConfirmDialog
          title={
            confirm === 'approve'
              ? service.mode === 'demo'
                ? 'Approve and simulate this operation?'
                : 'Record approval decision?'
              : confirm === 'cancel'
                ? 'Cancel this remediation request?'
                : 'Confirm rejection decision?'
          }
          detail={
            confirm === 'approve'
              ? service.mode === 'demo'
                ? `${selected.action} will be recorded as approved. A local demo execution result and audit events will be created. No real AWS resource will be changed, and real health will remain unverified.`
                : `${selected.action} will be recorded as approved. This API does not execute infrastructure changes or create recovery verification records.`
              : confirm === 'cancel'
                ? `${selected.id} will be cancelled and the decision will be recorded in the audit history.`
                : `Reject ${selected.id} with this reason: “${reason.trim()}”`
          }
          confirmLabel={
            confirm === 'approve'
              ? service.mode === 'demo'
                ? 'Approve and simulate'
                : 'Record approval'
              : confirm === 'cancel'
                ? 'Cancel request'
                : 'Reject request'
          }
          onConfirm={() => void decision(confirm)}
          onCancel={() => setConfirm(null)}
          danger={confirm !== 'approve'}
        />
      )}
      {rejecting && selected && (
        <div className="overlay modal-overlay">
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="reject-title">
            <div className="eyebrow">DECISION REQUIRED · {selected.id}</div>
            <h2 id="reject-title">Reject remediation request</h2>
            <p>
              Enter a clear reason. It will be attached to this request and recorded in the{' '}
              {service.mode === 'demo' ? 'local' : 'server'} audit history.
            </p>
            <label className="form-field">
              <span>
                Rejection reason <b>*</b>
              </span>
              <textarea
                rows={4}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  setReasonError('');
                }}
                placeholder="Why should this operation not proceed?"
              />
              {reasonError && <small className="form-error">{reasonError}</small>}
            </label>
            <div className="modal-actions">
              <Button onClick={() => setRejecting(false)}>Cancel</Button>
              <Button variant="danger" onClick={() => void reject()}>
                Reject request
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function RemediationDrawer({
  item,
  canApprove,
  canCancel,
  onClose,
  onApprove,
  onReject,
  onCancel,
}: {
  item: Remediation;
  canApprove: boolean;
  canCancel: boolean;
  onClose: () => void;
  onApprove: () => void;
  onReject: () => void;
  onCancel: () => void;
}) {
  const { data, service } = useOps();
  const incident = data.incidents.find((row) => row.id === item.incidentId);
  const resource = data.resources.find((row) => row.id === item.resourceId);
  const pending = item.status === 'Pending approval';
  return (
    <Drawer title={item.action} eyebrow={`${item.id} · REMEDIATION REQUEST`} onClose={onClose}>
      <div className="drawer-content">
        <div className="drawer-status-row">
          <StatusBadge value={item.status} />
          <span className={`risk-chip risk-${item.risk.toLowerCase()}`}>{item.risk} risk</span>
        </div>
        <div className="remediation-alert">
          <CircleAlert size={15} />
          <span>
            {service.mode === 'demo'
              ? 'This is a simulated workflow. Approving does not modify an AWS resource.'
              : 'Approval stores a decision only. No AWS resource action is implemented.'}
          </span>
        </div>
        <div className="detail-block">
          <h3>Request context</h3>
          <dl className="detail-list">
            <dt>Related incident</dt>
            <dd>
              <a className="inline-link" href={`/incidents/${item.incidentId}`}>
                {item.incidentId} · {incident?.title}
              </a>
            </dd>
            <dt>Affected resource</dt>
            <dd>
              {resource?.name} <span className="mono muted-cell">{item.resourceId}</span>
            </dd>
            <dt>Requested by</dt>
            <dd>{item.requestedBy}</dd>
            <dt>Requested at</dt>
            <dd>{formatDate(item.requestedAt)}</dd>
            <dt>Risk classification</dt>
            <dd className={`risk-text risk-${item.risk.toLowerCase()}`}>{item.risk}</dd>
          </dl>
        </div>
        <div className="detail-block">
          <h3>Why this is proposed</h3>
          <p className="drawer-description">{item.reason}</p>
        </div>
        <div className="detail-block">
          <h3>Expected impact</h3>
          <p className="drawer-description">{item.expected}</p>
        </div>
        <div className="detail-block">
          <h3>Execution prerequisites</h3>
          <ul className="plain-list">
            {item.prerequisites.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
        <div className="detail-block">
          <h3>Rollback considerations</h3>
          <p className="drawer-description">{item.rollback}</p>
        </div>
        {item.rejectionReason && (
          <div className="detail-block">
            <h3>Rejection reason</h3>
            <p className="drawer-description">{item.rejectionReason}</p>
          </div>
        )}
        {pending && (canApprove || canCancel) && (
          <div className="drawer-actions">
            {canApprove && (
              <>
                <Button variant="primary" onClick={onApprove}>
                  <Check size={14} />
                  Approve
                </Button>
                <Button variant="danger" onClick={onReject}>
                  <X size={14} />
                  Reject
                </Button>
              </>
            )}
            {canCancel && <Button onClick={onCancel}>Cancel request</Button>}
          </div>
        )}
        {!pending && (
          <div className="inline-warning">
            Decisions are stored in the {service.mode === 'demo' ? 'local' : 'server'} audit
            history.
          </div>
        )}
      </div>
    </Drawer>
  );
}

export function RecoveryPage() {
  const { data, service } = useOps();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = data.recoveries.find((item) => item.id === selectedId);
  const successes = data.recoveries.filter((item) => item.result === 'Simulated success').length;
  const failures = data.recoveries.filter((item) => item.result === 'Failed').length;
  const durations = data.recoveries.map(
    (item) => (new Date(item.completedAt).getTime() - new Date(item.startedAt).getTime()) / 1000,
  );
  const average = durations.length
    ? `${Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length)} sec`
    : '—';
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="RESPONSE / VERIFICATION"
        title="Recovery History"
        subtitle={
          service.mode === 'demo'
            ? 'Review simulated operations and distinguish execution results from health verification.'
            : 'Review recorded recovery operations. This API does not execute or verify recovery.'
        }
        actions={
          <span className="workflow-lock">
            <FileClock size={15} />
            {service.mode === 'demo' ? 'Execution history' : 'Recovery records'}
          </span>
        }
      />
      <div className="demo-notice">
        <span className="demo-notice-mark">{service.mode === 'demo' ? 'D' : 'A'}</span>
        <span>
          <strong>
            {service.mode === 'demo'
              ? 'Recovery results are not infrastructure verification'
              : 'Recovery execution is not configured'}
          </strong>
          <span>
            {service.mode === 'demo'
              ? 'Simulated success means only that the local workflow returned success. Real resource health was not checked.'
              : 'The API does not execute remediation or run health checks. Empty results mean no recovery records are stored.'}
          </span>
        </span>
      </div>
      <div className="metric-grid metric-grid-four">
        <MetricCard
          label="Recovery attempts"
          value={data.recoveries.length}
          note={service.mode === 'demo' ? 'Recorded local workflow runs' : 'API recovery records'}
        />
        <MetricCard
          label={service.mode === 'demo' ? 'Successful simulations' : 'Successful records'}
          value={successes}
          note={
            service.mode === 'demo'
              ? 'Demo action returned success'
              : 'No API executions configured'
          }
          tone="green"
        />
        <MetricCard
          label={service.mode === 'demo' ? 'Failed simulations' : 'Failed records'}
          value={failures}
          note={
            service.mode === 'demo'
              ? 'Demo action reported failure'
              : 'No API executions configured'
          }
          tone="critical"
        />
        <MetricCard
          label="Average duration"
          value={average}
          note="Demonstration execution time"
          tone="amber"
        />
      </div>
      <Panel
        title="Recovery history"
        description={
          service.mode === 'demo'
            ? 'Completed local workflow attempts'
            : 'Persisted recovery records'
        }
        className={data.recoveries.length === 0 ? 'no-records' : ''}
      >
        <TableShell>
          <thead>
            <tr>
              <th>RECOVERY ID</th>
              <th>RELATED INCIDENT</th>
              <th>RESOURCE</th>
              <th>RECOVERY ACTION</th>
              <th>STARTED</th>
              <th>COMPLETED</th>
              <th>RESULT</th>
              <th>VERIFICATION STATUS</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.recoveries.map((item) => {
              const resource = data.resources.find((row) => row.id === item.resourceId);
              return (
                <tr className="clickable-row" key={item.id} onClick={() => setSelectedId(item.id)}>
                  <td className="mono event-id-cell">{item.id}</td>
                  <td>
                    <a className="table-inline-link" href={`/incidents/${item.incidentId}`}>
                      {item.incidentId}
                    </a>
                  </td>
                  <td>{resource?.name ?? item.resourceId}</td>
                  <td>{item.action}</td>
                  <td className="mono muted-cell">{formatDate(item.startedAt)}</td>
                  <td className="mono muted-cell">{formatDate(item.completedAt)}</td>
                  <td>
                    <StatusBadge value={item.result} />
                  </td>
                  <td>
                    <span className="verification-warning">
                      <CircleAlert size={13} />
                      {item.verification}
                    </span>
                  </td>
                  <td>
                    <button className="table-arrow" aria-label={`Open ${item.id}`}>
                      <ArrowUpRight size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableShell>
        {data.recoveries.length === 0 && (
          <EmptyState
            title="No recovery attempts"
            detail={
              service.mode === 'demo'
                ? 'Completed demo operations will appear here.'
                : 'No recovery records are stored. Approval does not create an execution record.'
            }
          />
        )}
      </Panel>
      {selected && (
        <Drawer
          title={selected.id}
          eyebrow={`RECOVERY DETAIL · ${service.mode === 'demo' ? 'DEMO MODE' : 'API RECORD'}`}
          onClose={() => setSelectedId(null)}
        >
          <div className="drawer-content">
            <div className="recovery-result-banner">
              <Check size={15} />
              <span>
                <strong>{selected.result}</strong>
                <small>
                  {service.mode === 'demo'
                    ? 'Local simulation result only'
                    : 'Persisted record; execution source is not verified by this API'}
                </small>
              </span>
            </div>
            <div className="detail-block">
              <h3>Operation</h3>
              <dl className="detail-list">
                <dt>Related incident</dt>
                <dd>
                  <a className="inline-link" href={`/incidents/${selected.incidentId}`}>
                    {selected.incidentId}
                  </a>
                </dd>
                <dt>Resource</dt>
                <dd className="mono">{selected.resourceId}</dd>
                <dt>Action</dt>
                <dd>{selected.action}</dd>
                <dt>Started</dt>
                <dd>{formatDate(selected.startedAt)}</dd>
                <dt>Completed</dt>
                <dd>{formatDate(selected.completedAt)}</dd>
                <dt>Verification</dt>
                <dd className="warning-text">{selected.verification}</dd>
              </dl>
            </div>
            <div className="detail-block">
              <h3>Recovery timeline</h3>
              <div className="incident-timeline">
                {selected.timeline.map((entry) => (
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
            </div>
            <div className="inline-warning">
              {service.mode === 'demo'
                ? 'A simulated success is not proof of actual infrastructure recovery.'
                : 'This API does not verify actual infrastructure recovery.'}
            </div>
          </div>
        </Drawer>
      )}
    </div>
  );
}

export function AuditPage() {
  const { data, service, toast } = useOps();
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('All actions');
  const [actor, setActor] = useState('All actors');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const actions = Array.from(new Set(data.audit.map((item) => item.action)));
  const actors = Array.from(new Set(data.audit.map((item) => item.actor)));
  const records = data.audit.filter(
    (item) =>
      `${item.id} ${item.actor} ${item.action} ${item.resource} ${item.result} ${item.incidentId ?? ''}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (action === 'All actions' || item.action === action) &&
      (actor === 'All actors' || item.actor === actor) &&
      (!from || item.at.slice(0, 10) >= from) &&
      (!to || item.at.slice(0, 10) <= to),
  );
  const exportCsv = async () => {
    const csv = await service.exportAuditLogs(records);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `opssentinel-audit-${service.mode}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast(`Exported ${records.length} filtered audit records as CSV.`, 'success');
  };
  const approvals = data.audit.filter((item) => item.action === 'Remediation approved').length;
  const rejected = data.audit.filter((item) => item.action === 'Remediation rejected').length;
  const statusChanges = data.audit.filter(
    (item) => item.action === 'Incident status changed',
  ).length;
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="GOVERNANCE / ACCOUNTABILITY"
        title="Audit Logs"
        subtitle={
          service.mode === 'demo'
            ? 'Review the local record of operational decisions and workflow changes.'
            : 'Review API-authored records for incident and remediation operations.'
        }
        actions={
          <Button variant="primary" size="sm" onClick={() => void exportCsv()}>
            <Download size={14} />
            Export CSV
          </Button>
        }
      />
      <div className="demo-notice">
        <span className="demo-notice-mark">{service.mode === 'demo' ? 'D' : 'A'}</span>
        <span>
          <strong>
            {service.mode === 'demo'
              ? 'Client-side audit history'
              : 'Server-authored audit records'}
          </strong>
          <span>
            {service.mode === 'demo'
              ? 'Records are stored in this browser and are not immutable or server-verified.'
              : 'Records are written by validated API operations. Identity uses the configured server actor; user authentication is not configured.'}
          </span>
        </span>
        <span className="table-label">
          {service.mode === 'demo' ? 'LOCAL · VERSIONED STORAGE' : 'API · SERVER ACTOR'}
        </span>
      </div>
      <div className="metric-grid metric-grid-four">
        <MetricCard
          label="Total events"
          value={data.audit.length}
          note={service.mode === 'demo' ? 'Local operational records' : 'API audit records'}
        />
        <MetricCard
          label="Approval decisions"
          value={approvals}
          note="Remediation operations approved"
          tone="amber"
        />
        <MetricCard
          label="Rejected operations"
          value={rejected}
          note="Requests declined by engineers"
          tone="critical"
        />
        <MetricCard
          label="Status changes"
          value={statusChanges}
          note="Incident state transitions"
        />
      </div>
      <Panel
        title="Audit records"
        description="Filter and export operational events"
        className={records.length === 0 ? 'no-records' : ''}
      >
        <div className="audit-filter-row">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search action, actor, resource or ID…"
          />
          <SelectField
            label="Action filter"
            value={action}
            onChange={setAction}
            options={['All actions', ...actions]}
          />
          <SelectField
            label="Actor filter"
            value={actor}
            onChange={setActor}
            options={['All actors', ...actors]}
          />
          <label className="date-filter">
            <span>FROM</span>
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label className="date-filter">
            <span>TO</span>
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
          <Button
            size="sm"
            onClick={() => {
              setSearch('');
              setAction('All actions');
              setActor('All actors');
              setFrom('');
              setTo('');
            }}
          >
            Reset
          </Button>
        </div>
        <TableShell>
          <thead>
            <tr>
              <th>TIMESTAMP</th>
              <th>ACTOR</th>
              <th>ACTION</th>
              <th>RESOURCE</th>
              <th>RELATED INCIDENT</th>
              <th>RESULT</th>
              <th>EVENT ID</th>
            </tr>
          </thead>
          <tbody>
            {records.map((item) => (
              <tr key={item.id}>
                <td className="mono muted-cell">{formatDate(item.at)}</td>
                <td>{item.actor}</td>
                <td>
                  <span className="audit-action-icon">
                    <span />
                    {item.action}
                  </span>
                </td>
                <td className="mono">{item.resource}</td>
                <td>
                  {item.incidentId ? (
                    <a className="table-inline-link" href={`/incidents/${item.incidentId}`}>
                      {item.incidentId}
                    </a>
                  ) : (
                    <span className="muted-cell">—</span>
                  )}
                </td>
                <td className="audit-result-cell">{item.result}</td>
                <td className="mono muted-cell">{item.id}</td>
              </tr>
            ))}
          </tbody>
        </TableShell>
        {records.length === 0 && <EmptyState />}
      </Panel>
      <div className="audit-footer-note">
        <ShieldCheck size={14} />
        <span>
          {service.mode === 'demo'
            ? 'Audit entries are useful for reviewing this demo session. They are not immutable or server-verified.'
            : 'Audit events record API decisions under the configured server actor. Authentication and per-user attribution are not configured.'}
        </span>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`setting-toggle-row${disabled ? ' setting-toggle-disabled' : ''}`}>
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <i className="toggle-ui" />
    </label>
  );
}

export function SettingsPage() {
  const { data, service, toast } = useOps();
  const auth = useAuth();
  const canManageOperations = canManageOperationalSettings(auth.user?.roles ?? []);
  const [name, setName] = useState(data.settings.applicationName);
  const [confirmReset, setConfirmReset] = useState(false);
  const [saved, setSaved] = useState(false);
  const setting = data.settings;
  const update = async (patch: Partial<typeof setting>) => {
    try {
      await service.updateSettings(patch);
      toast(
        service.mode === 'demo' ? 'Preference saved locally.' : 'Session preference saved.',
        'info',
      );
    } catch {
      toast('Preference could not be saved.', 'error');
    }
  };
  const saveGeneral = async () => {
    await update({ applicationName: name });
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1600);
  };
  const reset = () => {
    service.reset();
    setName('OpsSentinel');
    setConfirmReset(false);
    toast('Demo data and preferences restored to defaults.', 'info');
  };
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="SYSTEM / PREFERENCES"
        title="Settings"
        subtitle={
          service.mode === 'demo'
            ? 'Manage local demonstration preferences and interface behavior.'
            : 'Manage this browser session’s interface preferences and API view context.'
        }
        actions={
          service.mode === 'demo' && canManageOperations ? (
            <Button variant="danger" size="sm" onClick={() => setConfirmReset(true)}>
              <RotateCw size={14} />
              Reset demo data
            </Button>
          ) : undefined
        }
      />
      <div className="demo-notice">
        <span className="demo-notice-mark">{service.mode === 'demo' ? 'D' : 'A'}</span>
        <span>
          <strong>
            {service.mode === 'demo' ? 'Local preferences only' : 'Session preferences only'}
          </strong>
          <span>
            {service.mode === 'demo'
              ? 'Settings and demo accounts are stored in this browser and are not cloud identities.'
              : 'Preferences affect this browser session only. Authentication and account settings are not configured.'}
          </span>
        </span>
      </div>
      <div className="settings-layout">
        <div className="settings-main">
          <Panel title="General" description="Application identity and display conventions">
            <div className="settings-grid">
              <label className="form-field">
                <span>Application name</span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onBlur={() => {
                    if (name.trim()) void update({ applicationName: name.trim() });
                  }}
                />
              </label>
              <label className="form-field">
                <span>Environment view</span>
                <select
                  value={data.selectedEnvironment}
                  onChange={(event) => {
                    void service.setEnvironment(event.target.value);
                    toast(`Environment view set to ${event.target.value}.`, 'info');
                  }}
                >
                  {['Production', 'Staging', 'Development'].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label className="form-field">
                <span>Time zone</span>
                <select
                  value={setting.timeZone}
                  onChange={(event) => void update({ timeZone: event.target.value })}
                >
                  {['Asia/Kolkata', 'UTC', 'America/New_York', 'Europe/London'].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label className="form-field">
                <span>Date format</span>
                <select
                  value={setting.dateFormat}
                  onChange={(event) =>
                    void update({ dateFormat: event.target.value as 'Regional' | 'ISO' })
                  }
                >
                  <option>Regional</option>
                  <option>ISO</option>
                </select>
              </label>
            </div>
            <div className="settings-save-row">
              <span>
                {service.mode === 'demo'
                  ? 'Preferences are saved in this browser.'
                  : 'Preferences apply to this browser session only.'}
              </span>
              <Button variant="primary" size="sm" onClick={() => void saveGeneral()}>
                {saved ? <Check size={14} /> : null}
                {saved ? 'Saved' : 'Save general settings'}
              </Button>
            </div>
          </Panel>
          <Panel
            title="Notifications"
            description={
              service.mode === 'demo'
                ? 'Choose which demonstration events appear in the notification panel'
                : 'Notification delivery and API generated browser alerts are not configured'
            }
          >
            <div className="setting-toggles">
              <ToggleRow
                label="Email notification preference"
                description="Stored as a preference only; email delivery is not configured."
                checked={setting.email}
                onChange={(checked) => void update({ email: checked })}
              />
              <ToggleRow
                label="Critical incident alerts"
                description={
                  service.mode === 'demo'
                    ? 'Show critical incident alerts in the local notification panel.'
                    : 'This setting applies to this browser session; API alert delivery is not configured.'
                }
                checked={setting.criticalAlerts}
                onChange={(checked) => void update({ criticalAlerts: checked })}
              />
              <ToggleRow
                label="Warning alerts"
                description={
                  service.mode === 'demo'
                    ? 'Show warning-level operational notifications.'
                    : 'This setting applies to this browser session; API alert delivery is not configured.'
                }
                checked={setting.warningAlerts}
                onChange={(checked) => void update({ warningAlerts: checked })}
              />
              <ToggleRow
                label="Recovery notifications"
                description={
                  service.mode === 'demo'
                    ? 'Notify when a simulated recovery workflow completes.'
                    : 'Notification delivery is not configured by this API.'
                }
                checked={setting.recoveryNotifications}
                onChange={(checked) => void update({ recoveryNotifications: checked })}
              />
            </div>
          </Panel>
          <Panel
            title="Operations"
            description={
              canManageOperations
                ? 'Default incident and remediation behavior'
                : 'Operational security controls can only be changed by an Admin account.'
            }
          >
            <div className="settings-grid">
              <label className="form-field">
                <span>Default incident priority</span>
                <select
                  value={setting.defaultPriority}
                  onChange={(event) =>
                    void update({
                      defaultPriority: event.target.value as typeof setting.defaultPriority,
                    })
                  }
                >
                  {['Critical', 'Warning', 'Info'].map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <div className="setting-toggle-single">
                <ToggleRow
                  label="Require remediation approval"
                  description={
                    service.mode === 'demo'
                      ? 'Keep an engineer in the approval loop for demo workflows.'
                      : 'The API always records approvals as decisions and does not execute actions.'
                  }
                  checked={setting.approvalRequired}
                  onChange={(checked) => void update({ approvalRequired: checked })}
                  disabled={!canManageOperations}
                />
              </div>
              <div className="setting-toggle-single">
                <ToggleRow
                  label="Prefer recovery verification"
                  description="Communicate that recovery requires a separate health check."
                  checked={setting.verifyRecovery}
                  onChange={(checked) => void update({ verifyRecovery: checked })}
                  disabled={!canManageOperations}
                />
              </div>
            </div>
            <div className="inline-warning">
              <CircleAlert size={14} />
              {service.mode === 'demo'
                ? 'All remediation actions remain simulated and require explicit confirmation.'
                : 'Remediation approval records a decision. This API does not execute an action.'}
            </div>
          </Panel>
          <Panel title="Interface" description="Adjust this browser session’s presentation">
            <div className="setting-toggles">
              <ToggleRow
                label="Collapse sidebar by default"
                description="Use the icon-only desktop navigation layout."
                checked={setting.collapsedSidebar}
                onChange={(checked) => void update({ collapsedSidebar: checked })}
              />
              <ToggleRow
                label="Compact table mode"
                description="Reduce vertical spacing in operational tables."
                checked={setting.compactTables}
                onChange={(checked) => void update({ compactTables: checked })}
              />
              <ToggleRow
                label="24-hour time display"
                description="Use 24-hour formatting for interface timestamps."
                checked={setting.use24Hour}
                onChange={(checked) => void update({ use24Hour: checked })}
              />
            </div>
          </Panel>
        </div>
        <aside className="settings-side">
          <Panel
            title="Workspace"
            description={service.mode === 'demo' ? 'Current demo context' : 'Current API context'}
          >
            <div className="settings-summary">
              {service.mode === 'demo' && (
                <div>
                  <span>Organization</span>
                  <strong>Northstar Systems</strong>
                </div>
              )}
              <div>
                <span>Environment</span>
                <strong>{data.selectedEnvironment}</strong>
              </div>
              {service.mode === 'demo' && (
                <div>
                  <span>Region</span>
                  <strong className="mono">ap-south-1</strong>
                </div>
              )}
              <div>
                <span>Signed-in identity</span>
                <strong>{auth.user?.displayName ?? auth.user?.email ?? 'Not available'}</strong>
              </div>
              <div>
                <span>Storage</span>
                <strong>
                  {service.mode === 'demo' ? 'Local browser · v1' : 'API · session preferences'}
                </strong>
              </div>
            </div>
            <div className="settings-side-note">
              <span className="demo-notice-mark">{service.mode === 'demo' ? 'D' : 'A'}</span>
              <span>
                {service.mode === 'demo'
                  ? 'Frontend demonstration only'
                  : 'API records · no user auth'}
              </span>
            </div>
          </Panel>
          {service.mode === 'demo' && canManageOperations && (
            <Panel
              title="Demo data controls"
              description="Restore the original deterministic sample workspace"
            >
              <p className="muted-paragraph">
                Reset clears locally created incidents, decisions, notifications, and preference
                changes.
              </p>
              <Button variant="danger" size="sm" onClick={() => setConfirmReset(true)}>
                <RotateCw size={14} />
                Reset all demo data
              </Button>
            </Panel>
          )}
        </aside>
      </div>
      {confirmReset && (
        <ConfirmDialog
          title="Reset the demo workspace?"
          detail="This removes locally created incidents and workflow records and restores the original sample data and default preferences. This cannot be undone."
          confirmLabel="Reset demo workspace"
          onConfirm={reset}
          onCancel={() => setConfirmReset(false)}
          danger
        />
      )}
    </div>
  );
}
