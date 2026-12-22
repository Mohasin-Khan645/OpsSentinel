import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
} from 'lucide-react';
import { useOps } from '../app/OpsProvider';
import {
  Button,
  Drawer,
  EmptyState,
  PageHeading,
  Panel,
  SearchField,
  SelectField,
  SeverityMark,
  StatusBadge,
  TableShell,
  formatDate,
  formatRelative,
} from '../components/ui/Shared';
import type { IncidentInput, Severity } from '../types/models';

function Pager({
  page,
  pages,
  onChange,
  count,
  pageSize,
}: {
  page: number;
  pages: number;
  onChange: (page: number) => void;
  count: number;
  pageSize: number;
}) {
  return (
    <div className="table-pagination">
      <span>
        Showing {count === 0 ? 0 : (page - 1) * pageSize + 1}–{Math.min(page * pageSize, count)} of{' '}
        {count}
      </span>
      <div>
        <button
          className="icon-button"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft size={15} />
        </button>
        <span>
          Page {page} of {Math.max(1, pages)}
        </span>
        <button
          className="icon-button"
          disabled={page >= pages}
          onClick={() => onChange(page + 1)}
          aria-label="Next page"
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}
function usePagination<T>(rows: T[], size = 6) {
  const [page, setPage] = useState(1);
  const pages = Math.ceil(rows.length / size);
  const visible = rows.slice((page - 1) * size, page * size);
  return { page, setPage, pages, visible, size };
}
function SortHeader({
  title,
  field,
  current,
  direction,
  onSort,
}: {
  title: string;
  field: string;
  current: string;
  direction: 'asc' | 'desc';
  onSort: (field: string) => void;
}) {
  return (
    <button className="sort-header" onClick={() => onSort(field)}>
      {title}
      {current === field && (direction === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
    </button>
  );
}

export function InfrastructurePage() {
  const { data, service } = useOps();
  const [search, setSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState('All service types');
  const [healthFilter, setHealthFilter] = useState('All health states');
  const [environmentFilter, setEnvironmentFilter] = useState('All environments');
  const [sort, setSort] = useState('name');
  const [direction, setDirection] = useState<'asc' | 'desc'>('asc');
  const [resourceId, setResourceId] = useState<string | null>(null);
  const services = Array.from(new Set(data.resources.map((item) => item.type)));
  const filtered = useMemo(
    () =>
      data.resources
        .filter(
          (item) =>
            `${item.name} ${item.id} ${item.service}`
              .toLowerCase()
              .includes(search.toLowerCase()) &&
            (serviceFilter === 'All service types' || item.type === serviceFilter) &&
            (healthFilter === 'All health states' || item.health === healthFilter) &&
            (environmentFilter === 'All environments' || item.environment === environmentFilter),
        )
        .sort((a, b) => {
          const result = String(a[sort as keyof typeof a]).localeCompare(
            String(b[sort as keyof typeof b]),
            undefined,
            { numeric: true },
          );
          return direction === 'asc' ? result : -result;
        }),
    [data.resources, search, serviceFilter, healthFilter, environmentFilter, sort, direction],
  );
  const pager = usePagination(filtered);
  const selected = data.resources.find((item) => item.id === resourceId);
  const sortBy = (field: string) => {
    if (sort === field) setDirection(direction === 'asc' ? 'desc' : 'asc');
    else {
      setSort(field);
      setDirection('asc');
    }
    pager.setPage(1);
  };
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="OBSERVABILITY / INVENTORY"
        title="Infrastructure"
        subtitle={
          service.mode === 'demo'
            ? 'Review sample service health and operational metrics.'
            : 'Review persisted resource records; live monitoring is not connected.'
        }
        actions={
          <Button
            size="sm"
            onClick={() => {
              setSearch('');
              setServiceFilter('All service types');
              setHealthFilter('All health states');
              setEnvironmentFilter('All environments');
            }}
          >
            {' '}
            <RotateCw size={14} />
            Reset filters
          </Button>
        }
      />
      <div className="demo-notice">
        <span className="demo-notice-mark">{service.mode === 'demo' ? 'D' : 'A'}</span>
        <span>
          <strong>{service.mode === 'demo' ? 'DEMO DATA' : 'API RESOURCE RECORDS'}</strong>
          <span>
            {service.mode === 'demo'
              ? 'Resource names and metrics are illustrative · Region ap-south-1'
              : 'Only persisted resource records are shown. AWS resource discovery and live metrics are not configured.'}
          </span>
        </span>
      </div>
      <div className="metric-grid metric-grid-four">
        <div className="metric-card">
          <div className="metric-top">Total resources</div>
          <strong>{data.resources.length}</strong>
          <div className="metric-note">
            {service.mode === 'demo'
              ? 'Across 5 monitored services'
              : `${services.length} service types in stored records`}
          </div>
        </div>
        <div className="metric-card metric-green">
          <div className="metric-top">Healthy</div>
          <strong>{data.resources.filter((item) => item.health === 'Healthy').length}</strong>
          <div className="metric-note">
            {service.mode === 'demo' ? 'Operating in expected range' : 'Records marked healthy'}
          </div>
        </div>
        <div className="metric-card metric-amber">
          <div className="metric-top">Degraded</div>
          <strong>{data.resources.filter((item) => item.health === 'Degraded').length}</strong>
          <div className="metric-note">
            {service.mode === 'demo' ? 'Performance needs attention' : 'Records marked degraded'}
          </div>
        </div>
        <div className="metric-card metric-critical">
          <div className="metric-top">Unavailable</div>
          <strong>{data.resources.filter((item) => item.health === 'Unavailable').length}</strong>
          <div className="metric-note">
            {service.mode === 'demo'
              ? 'No current unavailable resources'
              : 'Records marked unavailable'}
          </div>
        </div>
      </div>
      <Panel
        title="Resource inventory"
        description={
          service.mode === 'demo'
            ? 'Current health and sample operating metrics'
            : 'Persisted resource records; live discovery and monitoring are not configured'
        }
      >
        <div className="table-toolbar">
          <SearchField
            value={search}
            onChange={(value) => {
              setSearch(value);
              pager.setPage(1);
            }}
            placeholder="Search resources, IDs or service…"
          />
          <SelectField
            label="Service type filter"
            value={serviceFilter}
            onChange={(value) => {
              setServiceFilter(value);
              pager.setPage(1);
            }}
            options={['All service types', ...services]}
          />
          <SelectField
            label="Health filter"
            value={healthFilter}
            onChange={(value) => {
              setHealthFilter(value);
              pager.setPage(1);
            }}
            options={['All health states', 'Healthy', 'Degraded', 'Unavailable']}
          />
          <SelectField
            label="Environment filter"
            value={environmentFilter}
            onChange={(value) => {
              setEnvironmentFilter(value);
              pager.setPage(1);
            }}
            options={['All environments', 'Production', 'Staging', 'Development']}
          />
          <span className="table-label">{filtered.length} RESOURCES</span>
        </div>
        {pager.visible.length ? (
          <>
            <TableShell>
              <thead>
                <tr>
                  <th>
                    <SortHeader
                      title="RESOURCE"
                      field="name"
                      current={sort}
                      direction={direction}
                      onSort={sortBy}
                    />
                  </th>
                  <th>
                    <SortHeader
                      title="RESOURCE ID"
                      field="id"
                      current={sort}
                      direction={direction}
                      onSort={sortBy}
                    />
                  </th>
                  <th>
                    <SortHeader
                      title="SERVICE TYPE"
                      field="type"
                      current={sort}
                      direction={direction}
                      onSort={sortBy}
                    />
                  </th>
                  <th>ENVIRONMENT</th>
                  <th>
                    <SortHeader
                      title="HEALTH"
                      field="health"
                      current={sort}
                      direction={direction}
                      onSort={sortBy}
                    />
                  </th>
                  <th>
                    <SortHeader
                      title="CPU"
                      field="cpu"
                      current={sort}
                      direction={direction}
                      onSort={sortBy}
                    />
                  </th>
                  <th>
                    <SortHeader
                      title="MEMORY"
                      field="memory"
                      current={sort}
                      direction={direction}
                      onSort={sortBy}
                    />
                  </th>
                  <th>LAST CHECKED</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pager.visible.map((item) => (
                  <tr
                    className="clickable-row"
                    key={item.id}
                    onClick={() => setResourceId(item.id)}
                  >
                    <td>
                      <button className="resource-name-button">
                        {item.name}
                        <ArrowUpRight size={12} />
                      </button>
                    </td>
                    <td className="mono muted-cell">{item.id}</td>
                    <td>{item.type}</td>
                    <td>
                      <span className="environment-cell">
                        <i />
                        {item.environment}
                      </span>
                    </td>
                    <td>
                      <StatusBadge value={item.health} />
                    </td>
                    <td>
                      <span className={item.cpu > 85 ? 'value-warning' : 'mono'}>{item.cpu}%</span>
                    </td>
                    <td className="mono">{item.memory}%</td>
                    <td className="mono muted-cell">{formatRelative(item.checkedAt)}</td>
                    <td>
                      <button className="table-arrow" aria-label={`Open ${item.name} details`}>
                        <ArrowUpRight size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pager
              page={pager.page}
              pages={pager.pages}
              onChange={pager.setPage}
              count={filtered.length}
              pageSize={pager.size}
            />
          </>
        ) : (
          <EmptyState />
        )}
      </Panel>
      {selected && <ResourceDrawer item={selected} onClose={() => setResourceId(null)} />}
    </div>
  );
}

function ResourceDrawer({
  item,
  onClose,
}: {
  item: import('../types/models').Resource;
  onClose: () => void;
}) {
  const { data, service } = useOps();
  return (
    <Drawer
      title={item.name}
      eyebrow={`RESOURCE DETAILS · ${service.mode === 'demo' ? 'DEMO DATA' : 'API RECORD'}`}
      onClose={onClose}
    >
      <div className="drawer-content">
        <div className="drawer-status-row">
          <StatusBadge value={item.health} />
          <span className="environment-cell">
            <i />
            {item.environment}
          </span>
        </div>
        <div className="detail-block">
          <h3>Resource overview</h3>
          <dl className="detail-list">
            <dt>Resource identifier</dt>
            <dd className="mono">{item.id}</dd>
            <dt>Service</dt>
            <dd>{item.service}</dd>
            <dt>Type</dt>
            <dd>{item.type}</dd>
            <dt>Region</dt>
            <dd className="mono">{item.region}</dd>
            <dt>Last checked</dt>
            <dd>{formatDate(item.checkedAt)}</dd>
          </dl>
        </div>
        <div className="drawer-metrics">
          <div>
            <span>CPU</span>
            <strong>{item.cpu}%</strong>
            <div className="mini-meter">
              <i style={{ width: `${item.cpu}%` }} />
            </div>
          </div>
          <div>
            <span>Memory</span>
            <strong>{item.memory}%</strong>
            <div className="mini-meter memory-meter">
              <i style={{ width: `${item.memory}%` }} />
            </div>
          </div>
          <div>
            <span>Request latency</span>
            <strong>
              {item.latency} <small>ms</small>
            </strong>
          </div>
        </div>
        <div className="detail-block">
          <h3>Recent events</h3>
          {item.events.map((id) => {
            const event = data.events.find((row) => row.id === id);
            return (
              <div className="drawer-list-row" key={id}>
                <span
                  className={`activity-bullet bullet-${(event?.severity ?? 'info').toLowerCase()}`}
                />
                <span>
                  <strong>{event?.type ?? 'Resource check'}</strong>
                  <small>
                    {id} ·
                    {event
                      ? formatDate(event.at)
                      : service.mode === 'demo'
                        ? 'Demo data'
                        : 'API event record unavailable'}
                  </small>
                </span>
              </div>
            );
          })}
        </div>
        <div className="detail-block">
          <h3>Associated incidents</h3>
          {item.incidentIds.length ? (
            item.incidentIds.map((id) => {
              const incident = data.incidents.find((row) => row.id === id);
              return (
                <a className="drawer-link-row" href={`/incidents/${id}`} key={id}>
                  <span>
                    <strong>{id}</strong>
                    <small>{incident?.title}</small>
                  </span>
                  <ArrowUpRight size={14} />
                </a>
              );
            })
          ) : (
            <p className="muted-paragraph">No associated incidents.</p>
          )}
        </div>
        <div className="detail-block">
          <h3>Available operations</h3>
          <ul className="plain-list">
            {item.operations.map((operation) => (
              <li key={operation}>{operation}</li>
            ))}
          </ul>
          <p className="inline-warning">
            {service.mode === 'demo'
              ? 'Operations are simulated workflow suggestions only.'
              : 'No resource actions are available. The API records remediation decisions only.'}
          </p>
        </div>
      </div>
    </Drawer>
  );
}

const incidentSchema = z.object({
  title: z
    .string()
    .trim()
    .min(5, 'Enter at least 5 characters.')
    .max(120, 'Keep the title under 120 characters.'),
  description: z.string().trim().min(12, 'Add a short operational description.').max(1000),
  severity: z.enum(['Critical', 'Warning', 'Info']),
  category: z.string().min(1),
  resourceId: z.string().min(1),
  environment: z.string().min(1),
});

export function IncidentsPage() {
  const { data, service } = useOps();
  const navigate = useNavigate();
  const [tab, setTab] = useState('All');
  const [search, setSearch] = useState('');
  const [severity, setSeverity] = useState('All severities');
  const [status, setStatus] = useState('All statuses');
  const [createOpen, setCreateOpen] = useState(false);
  const [sort, setSort] = useState('detectedAt');
  const [direction, setDirection] = useState<'asc' | 'desc'>('desc');
  const tabs = ['All', 'Open', 'Investigating', 'Mitigated', 'Resolved', 'False Positive'];
  const filtered = useMemo(
    () =>
      data.incidents
        .filter((item) => {
          const searchMatch = `${item.id} ${item.title} ${item.service} ${item.assignedTo}`
            .toLowerCase()
            .includes(search.toLowerCase());
          return (
            searchMatch &&
            (tab === 'All' || item.status === tab) &&
            (severity === 'All severities' || item.severity === severity) &&
            (status === 'All statuses' || item.status === status)
          );
        })
        .sort((a, b) => {
          const result = String(a[sort as keyof typeof a]).localeCompare(
            String(b[sort as keyof typeof b]),
            undefined,
            { numeric: true },
          );
          return direction === 'asc' ? result : -result;
        }),
    [data.incidents, search, tab, severity, status, sort, direction],
  );
  const pager = usePagination(filtered, 7);
  const sortBy = (field: string) => {
    if (sort === field) setDirection(direction === 'asc' ? 'desc' : 'asc');
    else {
      setSort(field);
      setDirection('asc');
    }
    pager.setPage(1);
  };
  const counts = {
    total: data.incidents.length,
    critical: data.incidents.filter(
      (item) =>
        item.severity === 'Critical' && !['Resolved', 'False Positive'].includes(item.status),
    ).length,
    investigating: data.incidents.filter((item) => item.status === 'Investigating').length,
    mitigated: data.incidents.filter((item) => item.status === 'Mitigated').length,
    resolved: data.incidents.filter((item) => item.status === 'Resolved').length,
  };
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="OBSERVABILITY / RESPONSE"
        title="Incident Management"
        subtitle="Investigate, prioritize, and track infrastructure incidents."
        actions={
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus size={15} />
            Create incident
          </Button>
        }
      />
      <div className="demo-notice">
        <span className="demo-notice-mark">{service.mode === 'demo' ? 'D' : 'A'}</span>
        <span>
          <strong>
            {service.mode === 'demo' ? 'Demonstration incident workspace' : 'API incident records'}
          </strong>
          <span>
            {service.mode === 'demo'
              ? 'Records are stored locally in this browser and are not synchronized with a backend.'
              : 'Incidents are persisted by the API. AWS event ingestion and identity are not configured.'}
          </span>
        </span>
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus size={13} />
          Report incident
        </Button>
      </div>
      <div className="metric-grid metric-grid-five">
        <div className="metric-card">
          <div className="metric-top">Total incidents</div>
          <strong>{counts.total}</strong>
          <div className="metric-note">All tracked records</div>
        </div>
        <div className="metric-card metric-critical">
          <div className="metric-top">Critical</div>
          <strong>{counts.critical}</strong>
          <div className="metric-note">Active critical incidents</div>
        </div>
        <div className="metric-card metric-amber">
          <div className="metric-top">Investigating</div>
          <strong>{counts.investigating}</strong>
          <div className="metric-note">Engineer review in progress</div>
        </div>
        <div className="metric-card">
          <div className="metric-top">Mitigated</div>
          <strong>{counts.mitigated}</strong>
          <div className="metric-note">Impact reduced</div>
        </div>
        <div className="metric-card metric-green">
          <div className="metric-top">Resolved</div>
          <strong>{counts.resolved}</strong>
          <div className="metric-note">Closed after verification</div>
        </div>
      </div>
      <Panel title="Incident register" description="Current and historical incident records">
        <div className="tabs" role="tablist" aria-label="Incident status tabs">
          {tabs.map((item) => (
            <button
              role="tab"
              aria-selected={tab === item}
              className={tab === item ? 'tab active' : 'tab'}
              key={item}
              onClick={() => {
                setTab(item);
                pager.setPage(1);
              }}
            >
              {item}
              <span>
                {item === 'All'
                  ? data.incidents.length
                  : data.incidents.filter((row) => row.status === item).length}
              </span>
            </button>
          ))}
        </div>
        <div className="table-toolbar">
          <SearchField
            value={search}
            onChange={(value) => {
              setSearch(value);
              pager.setPage(1);
            }}
            placeholder="Search incidents, services or owners…"
          />
          <SelectField
            label="Severity filter"
            value={severity}
            onChange={(value) => {
              setSeverity(value);
              pager.setPage(1);
            }}
            options={['All severities', 'Critical', 'Warning', 'Info']}
          />
          <SelectField
            label="Status filter"
            value={status}
            onChange={(value) => {
              setStatus(value);
              pager.setPage(1);
            }}
            options={[
              'All statuses',
              'Open',
              'Investigating',
              'Mitigated',
              'Resolved',
              'False Positive',
            ]}
          />
          <span className="table-label">{filtered.length} INCIDENTS</span>
        </div>
        {pager.visible.length ? (
          <>
            <TableShell>
              <thead>
                <tr>
                  <th>
                    <SortHeader
                      title="INCIDENT"
                      field="id"
                      current={sort}
                      direction={direction}
                      onSort={sortBy}
                    />
                  </th>
                  <th>
                    <SortHeader
                      title="SEVERITY"
                      field="severity"
                      current={sort}
                      direction={direction}
                      onSort={sortBy}
                    />
                  </th>
                  <th>CATEGORY</th>
                  <th>
                    <SortHeader
                      title="AFFECTED SERVICE"
                      field="service"
                      current={sort}
                      direction={direction}
                      onSort={sortBy}
                    />
                  </th>
                  <th>
                    <SortHeader
                      title="STATUS"
                      field="status"
                      current={sort}
                      direction={direction}
                      onSort={sortBy}
                    />
                  </th>
                  <th>ASSIGNED</th>
                  <th>
                    <SortHeader
                      title="DETECTED"
                      field="detectedAt"
                      current={sort}
                      direction={direction}
                      onSort={sortBy}
                    />
                  </th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pager.visible.map((item) => (
                  <tr
                    className="clickable-row"
                    key={item.id}
                    onClick={() => navigate(`/incidents/${item.id}`)}
                  >
                    <td>
                      <span className="incident-cell">
                        <span>{item.title}</span>
                        <small className="mono">{item.id}</small>
                      </span>
                    </td>
                    <td>
                      <SeverityMark value={item.severity} />
                    </td>
                    <td>{item.category}</td>
                    <td>{item.service}</td>
                    <td>
                      <StatusBadge value={item.status} />
                    </td>
                    <td>{item.assignedTo}</td>
                    <td className="mono muted-cell">{formatDate(item.detectedAt)}</td>
                    <td>
                      <button className="table-arrow" aria-label={`Open ${item.id}`}>
                        <ArrowUpRight size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pager
              page={pager.page}
              pages={pager.pages}
              onChange={pager.setPage}
              count={filtered.length}
              pageSize={pager.size}
            />
          </>
        ) : (
          <EmptyState
            title="No incidents found"
            detail="No records match the selected status, severity, or search."
          />
        )}
      </Panel>
      {createOpen && (
        <CreateIncidentModal
          close={() => setCreateOpen(false)}
          onCreated={(id) => {
            setCreateOpen(false);
            navigate(`/incidents/${id}`);
          }}
        />
      )}
    </div>
  );
}

function CreateIncidentModal({
  close,
  onCreated,
}: {
  close: () => void;
  onCreated: (id: string) => void;
}) {
  const { data, service, toast } = useOps();
  const [form, setForm] = useState<IncidentInput>({
    title: '',
    description: '',
    severity: data.settings.defaultPriority,
    category: 'Performance',
    resourceId: data.resources[0]?.id ?? '',
    environment: data.selectedEnvironment,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const result = incidentSchema.safeParse(form);
    if (!result.success) {
      setErrors(
        Object.fromEntries(
          result.error.issues.map((issue) => [String(issue.path[0]), issue.message]),
        ),
      );
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const incident = await service.createIncident(result.data);
      toast(
        service.mode === 'demo'
          ? `${incident.id} created in the local register.`
          : `${incident.id} created through the OpsSentinel API.`,
      );
      onCreated(incident.id);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'The incident could not be saved.', 'error');
      setSaving(false);
    }
  };
  return (
    <div
      className="overlay modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="modal form-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-incident-title"
      >
        <div className="modal-head">
          <div>
            <div className="eyebrow">
              NEW RECORD · {service.mode === 'demo' ? 'DEMO MODE' : 'API MODE'}
            </div>
            <h2 id="create-incident-title">Report an incident</h2>
            <p>
              {service.mode === 'demo'
                ? 'Create a local incident record for engineer review.'
                : 'Create a persisted incident record for engineer review.'}
            </p>
          </div>
          <button className="icon-button" onClick={close} aria-label="Close">
            ×
          </button>
        </div>
        <form onSubmit={submit}>
          <label className="form-field">
            <span>
              Incident title <b>*</b>
            </span>
            <input
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              placeholder="Describe the observed issue"
            />
            {errors.title && <small className="form-error">{errors.title}</small>}
          </label>
          <label className="form-field">
            <span>
              Description <b>*</b>
            </span>
            <textarea
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              rows={3}
              placeholder="What happened and what is the observed impact?"
            />
            {errors.description && <small className="form-error">{errors.description}</small>}
          </label>
          <div className="form-grid">
            <label className="form-field">
              <span>Severity</span>
              <select
                value={form.severity}
                onChange={(event) => setForm({ ...form, severity: event.target.value as Severity })}
              >
                {['Critical', 'Warning', 'Info'].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="form-field">
              <span>Category</span>
              <select
                value={form.category}
                onChange={(event) => setForm({ ...form, category: event.target.value })}
              >
                {[
                  'Performance',
                  'Availability',
                  'Latency',
                  'Processing',
                  'Configuration',
                  'Security',
                ].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="form-field">
              <span>Affected resource identifier</span>
              {service.mode === 'demo' ? (
                <select
                  value={form.resourceId}
                  onChange={(event) => setForm({ ...form, resourceId: event.target.value })}
                >
                  {data.resources.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {item.id}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  required
                  value={form.resourceId}
                  onChange={(event) => setForm({ ...form, resourceId: event.target.value })}
                  placeholder="Enter the AWS resource identifier"
                />
              )}
              {errors.resourceId && <small className="form-error">{errors.resourceId}</small>}
            </label>
            <label className="form-field">
              <span>Environment</span>
              <select
                value={form.environment}
                onChange={(event) => setForm({ ...form, environment: event.target.value })}
              >
                {['Production', 'Staging', 'Development'].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="modal-actions">
            <Button type="button" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Create incident'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function EventsPage() {
  const { data, service, toast } = useOps();
  const [search, setSearch] = useState('');
  const [severity, setSeverity] = useState('All severities');
  const [source, setSource] = useState('All sources');
  const [range, setRange] = useState('24 hours');
  const [paused, setPaused] = useState(false);
  const [eventId, setEventId] = useState<string | null>(null);
  const sources = Array.from(new Set(data.events.map((event) => event.source)));
  const selected = data.events.find((item) => item.id === eventId);
  const latestEvent = Math.max(...data.events.map((item) => new Date(item.at).getTime()), 0);
  const rangeHours =
    range === '1 hour' ? 1 : range === '6 hours' ? 6 : range === '7 days' ? 168 : 24;
  const cutoff = latestEvent - rangeHours * 60 * 60 * 1000;
  const filtered = data.events.filter(
    (item) =>
      new Date(item.at).getTime() >= cutoff &&
      `${item.id} ${item.type} ${item.source} ${item.description}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (severity === 'All severities' || item.severity === severity) &&
      (source === 'All sources' || item.source === source),
  );
  const critical = data.events.filter((item) => item.severity === 'Critical').length;
  const warning = data.events.filter((item) => item.severity === 'Warning').length;
  const info = data.events.filter((item) => item.severity === 'Info').length;
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow={
          service.mode === 'demo' ? 'OBSERVABILITY / TELEMETRY' : 'OBSERVABILITY / API RECORDS'
        }
        title={service.mode === 'demo' ? 'Event Stream' : 'Event Records'}
        subtitle={
          service.mode === 'demo'
            ? 'A chronological view of sample infrastructure observations and incident signals.'
            : 'A chronological view of event records returned by the configured API.'
        }
        actions={
          service.mode === 'demo' ? (
            <Button size="sm" onClick={() => setPaused(!paused)}>
              {paused ? <Play size={14} /> : <Pause size={14} />}
              {paused ? 'Resume stream' : 'Pause stream'}
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() =>
                void service.refresh().then(() => {
                  const status = service.getRuntimeStatus();
                  toast(
                    status.state === 'connected'
                      ? 'API event records refreshed.'
                      : (status.message ?? 'API records could not be refreshed.'),
                    status.state === 'connected' ? 'info' : 'error',
                  );
                })
              }
            >
              <RefreshCw size={14} />
              Refresh records
            </Button>
          )
        }
      />
      <div className="stream-banner">
        <span className={`stream-pulse ${paused ? 'paused' : ''}`} />
        <div>
          <strong>
            {service.mode === 'demo' ? 'DEMONSTRATION EVENT STREAM' : 'API EVENT RECORDS'}
          </strong>
          <span>
            {service.mode === 'demo'
              ? paused
                ? 'Stream view paused · showing the latest local sample records'
                : 'Deterministic local event records · no live infrastructure connection'
              : 'Stored event records returned by the API · no streaming or AWS ingestion is configured'}
          </span>
        </div>
        <span className="mono">
          {service.mode === 'demo'
            ? paused
              ? 'PAUSED'
              : '●  VIEWING'
            : `${data.events.length} RECORDS`}
        </span>
      </div>
      <div className="metric-grid metric-grid-four">
        <div className="metric-card">
          <div className="metric-top">
            {service.mode === 'demo' ? 'Events in sample' : 'Stored events'}
          </div>
          <strong>{data.events.length}</strong>
          <div className="metric-note">
            {service.mode === 'demo' ? 'Visible demonstration records' : 'Stored API records'}
          </div>
        </div>
        <div className="metric-card metric-critical">
          <div className="metric-top">Critical events</div>
          <strong>{critical}</strong>
          <div className="metric-note">Require prompt attention</div>
        </div>
        <div className="metric-card metric-amber">
          <div className="metric-top">Warning events</div>
          <strong>{warning}</strong>
          <div className="metric-note">Operating threshold notices</div>
        </div>
        <div className="metric-card">
          <div className="metric-top">Informational</div>
          <strong>{info}</strong>
          <div className="metric-note">Routine observations</div>
        </div>
      </div>
      <Panel title="Event records" description="Events ordered by observation time">
        <div className="table-toolbar">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search event ID, source or description…"
          />
          <SelectField
            label="Event severity"
            value={severity}
            onChange={setSeverity}
            options={['All severities', 'Critical', 'Warning', 'Info']}
          />
          <SelectField
            label="Event source"
            value={source}
            onChange={setSource}
            options={['All sources', ...sources]}
          />
          <SelectField
            label="Time range"
            value={range}
            onChange={setRange}
            options={['1 hour', '6 hours', '24 hours', '7 days']}
          />
          <span className="table-label">{filtered.length} EVENTS</span>
        </div>
        {filtered.length ? (
          <TableShell>
            <thead>
              <tr>
                <th>TIMESTAMP</th>
                <th>EVENT ID</th>
                <th>SOURCE</th>
                <th>EVENT TYPE</th>
                <th>SEVERITY</th>
                <th>DESCRIPTION</th>
                <th>RELATED INCIDENT</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr className="clickable-row" key={item.id} onClick={() => setEventId(item.id)}>
                  <td className="mono muted-cell">{formatDate(item.at)}</td>
                  <td className="mono event-id-cell">{item.id}</td>
                  <td>{item.source}</td>
                  <td>{item.type}</td>
                  <td>
                    <SeverityMark value={item.severity} />
                  </td>
                  <td className="event-description-cell">{item.description}</td>
                  <td>
                    {item.incidentId ? (
                      <a className="table-inline-link" href={`/incidents/${item.incidentId}`}>
                        {item.incidentId}
                      </a>
                    ) : (
                      <span className="muted-cell">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        ) : (
          <EmptyState />
        )}
      </Panel>
      {selected && (
        <Drawer
          title={selected.type}
          eyebrow={`${selected.id} · EVENT DETAILS`}
          onClose={() => setEventId(null)}
        >
          <div className="drawer-content">
            <div className="drawer-status-row">
              <SeverityMark value={selected.severity} />
              <span className="mono muted-cell">{formatDate(selected.at)}</span>
            </div>
            <div className="detail-block">
              <h3>Observation</h3>
              <p className="drawer-description">{selected.description}</p>
              <dl className="detail-list">
                <dt>Source</dt>
                <dd>{selected.source}</dd>
                <dt>Event type</dt>
                <dd>{selected.type}</dd>
                <dt>Event identifier</dt>
                <dd className="mono">{selected.id}</dd>
              </dl>
            </div>
            {selected.incidentId && (
              <div className="detail-block">
                <h3>Related incident</h3>
                <a className="drawer-link-row" href={`/incidents/${selected.incidentId}`}>
                  <span>
                    <strong>{selected.incidentId}</strong>
                    <small>
                      {data.incidents.find((item) => item.id === selected.incidentId)?.title}
                    </small>
                  </span>
                  <ArrowUpRight size={14} />
                </a>
              </div>
            )}
            <div className="inline-warning">
              {service.mode === 'demo'
                ? 'This record is demonstration data and is not sourced from CloudWatch.'
                : 'This record was created through the OpsSentinel API and is not sourced from CloudWatch.'}
            </div>
          </div>
        </Drawer>
      )}
    </div>
  );
}
