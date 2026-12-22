import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, ArrowRight, ArrowUpRight, Cpu, RefreshCw, Server } from 'lucide-react';
import { useOps } from '../app/OpsProvider';
import {
  Button,
  EmptyState,
  MetricCard,
  PageHeading,
  Panel,
  SelectField,
  SeverityMark,
  StatusBadge,
  TableShell,
  formatDate,
} from '../components/ui/Shared';

const ranges = ['1 hour', '6 hours', '24 hours', '7 days'];
const chartSamples: Record<
  string,
  Array<{ time: string; cpu: number; memory: number; latency: number }>
> = {
  '1 hour': [
    { time: '09:45', cpu: 48, memory: 61, latency: 178 },
    { time: '09:50', cpu: 53, memory: 62, latency: 190 },
    { time: '09:55', cpu: 73, memory: 64, latency: 320 },
    { time: '10:00', cpu: 88, memory: 64, latency: 482 },
    { time: '10:05', cpu: 94, memory: 66, latency: 601 },
    { time: '10:10', cpu: 96, memory: 67, latency: 642 },
    { time: '10:15', cpu: 91, memory: 68, latency: 610 },
    { time: '10:20', cpu: 83, memory: 68, latency: 561 },
    { time: '10:25', cpu: 88, memory: 69, latency: 584 },
    { time: '10:30', cpu: 96, memory: 68, latency: 642 },
  ],
  '6 hours': [
    { time: '04:45', cpu: 33, memory: 58, latency: 140 },
    { time: '05:30', cpu: 37, memory: 59, latency: 152 },
    { time: '06:15', cpu: 41, memory: 60, latency: 169 },
    { time: '07:00', cpu: 39, memory: 61, latency: 162 },
    { time: '07:45', cpu: 46, memory: 62, latency: 184 },
    { time: '08:30', cpu: 55, memory: 63, latency: 208 },
    { time: '09:15', cpu: 71, memory: 65, latency: 309 },
    { time: '10:00', cpu: 88, memory: 67, latency: 482 },
    { time: '10:45', cpu: 94, memory: 68, latency: 635 },
  ],
  '24 hours': [
    { time: '11:00', cpu: 35, memory: 57, latency: 148 },
    { time: '14:00', cpu: 41, memory: 58, latency: 153 },
    { time: '17:00', cpu: 44, memory: 60, latency: 179 },
    { time: '20:00', cpu: 38, memory: 58, latency: 163 },
    { time: '23:00', cpu: 34, memory: 57, latency: 145 },
    { time: '02:00', cpu: 32, memory: 58, latency: 142 },
    { time: '05:00', cpu: 36, memory: 59, latency: 151 },
    { time: '08:00', cpu: 52, memory: 63, latency: 211 },
    { time: '11:00', cpu: 96, memory: 68, latency: 642 },
  ],
  '7 days': [
    { time: '16 Dec', cpu: 38, memory: 57, latency: 154 },
    { time: '17 Dec', cpu: 41, memory: 58, latency: 160 },
    { time: '18 Dec', cpu: 39, memory: 59, latency: 167 },
    { time: '19 Dec', cpu: 45, memory: 58, latency: 172 },
    { time: '20 Dec', cpu: 43, memory: 60, latency: 168 },
    { time: '21 Dec', cpu: 48, memory: 62, latency: 191 },
    { time: '22 Dec', cpu: 96, memory: 68, latency: 642 },
  ],
};
const serviceNames = [
  'API Gateway',
  'Authentication Service',
  'Application Worker',
  'Database Service',
  'Background Processing',
];

export function DashboardPage() {
  const { data, service, toast } = useOps();
  const [range, setRange] = useState('6 hours');
  const [refreshed, setRefreshed] = useState(false);
  const active = data.incidents.filter(
    (item) => !['Resolved', 'False Positive'].includes(item.status),
  );
  const pending = data.remediations.filter((item) => item.status === 'Pending approval').length;
  const healthy = data.resources.filter((item) => item.health === 'Healthy').length;
  const degraded = data.resources.filter((item) => item.health === 'Degraded').length;
  const unavailable = data.resources.filter((item) => item.health === 'Unavailable').length;
  const overallHealth = unavailable
    ? 'Unavailable'
    : degraded
      ? 'Degraded'
      : healthy
        ? 'Healthy'
        : 'Unknown';
  const services = useMemo(() => {
    const names =
      service.mode === 'demo'
        ? serviceNames
        : Array.from(new Set(data.resources.map((resource) => resource.service)));
    return names.map((name) => {
      const rows = data.resources.filter((resource) => resource.service === name);
      const state = rows.some((row) => row.health === 'Unavailable')
        ? 'Unavailable'
        : rows.some((row) => row.health === 'Degraded')
          ? 'Degraded'
          : 'Healthy';
      const meanCpu = rows.length
        ? Math.round(rows.reduce((sum, row) => sum + row.cpu, 0) / rows.length)
        : 0;
      const latency = rows.length ? Math.max(...rows.map((row) => row.latency)) : 0;
      return { name, state, cpu: meanCpu, latency };
    });
  }, [data.resources, service.mode]);
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="OPSENTINEL / OVERVIEW"
        title="Command Center"
        subtitle={
          service.mode === 'demo'
            ? 'Operational overview and infrastructure health.'
            : 'Overview of incident and resource records from the configured API.'
        }
        actions={
          <>
            <SelectField
              label="Environment"
              value={data.selectedEnvironment}
              onChange={(value) => {
                void service.setEnvironment(value);
                toast(`Environment view set to ${value}.`, 'info');
              }}
              options={['Production', 'Staging', 'Development']}
            />
            <Button
              size="sm"
              onClick={() => {
                setRefreshed(true);
                window.setTimeout(() => setRefreshed(false), 1300);
                if (service.mode === 'demo') {
                  toast('Local demo snapshot refreshed. Sample values are unchanged.', 'info');
                } else {
                  void service.refresh().then(() => {
                    const status = service.getRuntimeStatus();
                    toast(
                      status.state === 'connected'
                        ? 'API record snapshot refreshed.'
                        : (status.message ?? 'API records could not be refreshed.'),
                      status.state === 'connected' ? 'info' : 'error',
                    );
                  });
                }
              }}
            >
              <RefreshCw size={14} className={refreshed ? 'spin-once' : ''} />
              Refresh
            </Button>
          </>
        }
      />
      {service.mode === 'demo' && (
        <div className="demo-notice">
          <span className="demo-notice-mark">D</span>
          <span>
            <strong>Demonstration data</strong>
            <span>Sample operational signals · refreshed from the local workspace</span>
          </span>
          <span className="demo-notice-meta">
            LAST UPDATED&nbsp;{' '}
            {new Intl.DateTimeFormat('en-IN', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
              timeZone: 'Asia/Kolkata',
            }).format(new Date())}{' '}
            IST
          </span>
        </div>
      )}
      <div className="metric-grid metric-grid-four">
        <MetricCard
          label={service.mode === 'demo' ? 'Monitored resources' : 'Resource records'}
          value={data.resources.length}
          note={
            service.mode === 'demo'
              ? `${healthy} healthy · ${degraded} degraded${unavailable ? ` · ${unavailable} unavailable` : ''}`
              : `${healthy} marked healthy · ${degraded} marked degraded${unavailable ? ` · ${unavailable} marked unavailable` : ''}`
          }
          tone="neutral"
        />
        <MetricCard
          label="Active incidents"
          value={String(active.length).padStart(2, '0')}
          note={`${active.filter((item) => item.severity === 'Critical').length} critical · ${active.filter((item) => item.severity === 'Warning').length} warnings`}
          tone="critical"
        />
        <MetricCard
          label="Pending remediation"
          value={String(pending).padStart(2, '0')}
          note="Awaiting engineer approval"
          tone="amber"
        />
        <MetricCard
          label="Recovery rate"
          value={service.mode === 'demo' ? `${data.recoveryRate.toFixed(1)}%` : '—'}
          note={service.mode === 'demo' ? 'Demonstration period' : 'No verified recovery data'}
          tone={service.mode === 'demo' ? 'green' : 'neutral'}
        />
      </div>
      <div className="dashboard-grid top-dashboard-grid">
        <Panel
          title="Service performance"
          description={
            service.mode === 'demo'
              ? 'Selected demonstration window · primary API node'
              : 'No metrics provider is connected to the API'
          }
          className="performance-panel"
          actions={
            <SelectField
              label="Chart time range"
              value={range}
              onChange={setRange}
              options={ranges}
            />
          }
        >
          {service.mode === 'demo' ? (
            <>
              <div className="chart-legend">
                <span>
                  <i className="legend-cpu" />
                  CPU utilization
                </span>
                <span>
                  <i className="legend-memory" />
                  Memory utilization
                </span>
                <span>
                  <i className="legend-latency" />
                  Request latency
                </span>
              </div>
              <div className="performance-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={chartSamples[range]}
                    margin={{ top: 8, right: 18, left: -17, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="cpuFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#d6a45b" stopOpacity={0.16} />
                        <stop offset="95%" stopColor="#d6a45b" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="#2b3033" vertical={false} />
                    <XAxis
                      dataKey="time"
                      tick={{ fill: '#858e91', fontSize: 10 }}
                      axisLine={{ stroke: '#31373a' }}
                      tickLine={false}
                      minTickGap={20}
                    />
                    <YAxis
                      yAxisId="percent"
                      domain={[0, 100]}
                      tick={{ fill: '#858e91', fontSize: 9 }}
                      axisLine={false}
                      tickLine={false}
                      tickCount={5}
                      tickFormatter={(value: number) => `${value}%`}
                    />
                    <YAxis
                      yAxisId="latency"
                      orientation="right"
                      domain={[0, 800]}
                      tick={{ fill: '#858e91', fontSize: 9 }}
                      axisLine={false}
                      tickLine={false}
                      tickCount={5}
                      tickFormatter={(value: number) => `${value}`}
                      width={31}
                    />
                    <Tooltip content={<ChartTooltip />} />
                    <Area
                      yAxisId="percent"
                      type="monotone"
                      dataKey="cpu"
                      name="CPU utilization"
                      stroke="#d6a45b"
                      strokeWidth={2}
                      fill="url(#cpuFill)"
                      activeDot={{ r: 3, strokeWidth: 0 }}
                    />
                    <Area
                      yAxisId="percent"
                      type="monotone"
                      dataKey="memory"
                      name="Memory utilization"
                      stroke="#7f9ca9"
                      strokeWidth={1.5}
                      fill="transparent"
                      activeDot={{ r: 3, strokeWidth: 0 }}
                    />
                    <Area
                      yAxisId="latency"
                      type="monotone"
                      dataKey="latency"
                      name="Request latency"
                      stroke="#c47777"
                      strokeWidth={1.4}
                      fill="transparent"
                      activeDot={{ r: 3, strokeWidth: 0 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <div className="chart-footnote">
                <span>
                  CPU &amp; memory <b>%</b>
                </span>
                <span>
                  Latency <b>ms</b>
                </span>
                <span className="chart-source">Source: deterministic demo telemetry</span>
              </div>
            </>
          ) : (
            <EmptyState
              title="Telemetry source not configured"
              detail="The API stores operational records. CloudWatch metrics and live service telemetry are not connected."
            />
          )}
        </Panel>
        <Panel
          title={service.mode === 'demo' ? 'Infrastructure health' : 'Resource health records'}
          description={
            service.mode === 'demo'
              ? 'Current resource distribution'
              : 'Health values in persisted records; live checks are not connected'
          }
        >
          {service.mode === 'aws' && data.resources.length === 0 ? (
            <EmptyState
              title="No resource records"
              detail="The API has no persisted resource inventory. No infrastructure health is being inferred."
            />
          ) : (
            <div className="health-summary">
              <div
                className="health-ring"
                style={
                  {
                    '--healthy': `${(healthy / Math.max(1, data.resources.length)) * 100}%`,
                    '--degraded': `${(degraded / Math.max(1, data.resources.length)) * 100}%`,
                  } as React.CSSProperties
                }
              >
                <div>
                  <strong>
                    {Math.round((healthy / Math.max(1, data.resources.length)) * 100)}
                    <small>%</small>
                  </strong>
                  <span>HEALTHY</span>
                </div>
              </div>
              <div className="health-counts">
                <div>
                  <span>
                    <i className="dot-healthy" />
                    Healthy
                  </span>
                  <b>{healthy}</b>
                </div>
                <div>
                  <span>
                    <i className="dot-degraded" />
                    Degraded
                  </span>
                  <b>{degraded}</b>
                </div>
                <div>
                  <span>
                    <i className="dot-unavailable" />
                    Unavailable
                  </span>
                  <b>{unavailable}</b>
                </div>
                <div className="health-divider" />
                <div className="health-overall">
                  <span>Overall status</span>
                  <span className={`overall-${overallHealth.toLowerCase()}`}>
                    <i />
                    {overallHealth}
                  </span>
                </div>
              </div>
            </div>
          )}
          <Link className="panel-link" to="/infrastructure">
            View resource inventory <ArrowRight size={13} />
          </Link>
        </Panel>
      </div>
      <div className="dashboard-grid lower-dashboard-grid">
        <Panel
          title="Active incidents"
          description="Open operational issues requiring attention"
          className={active.length === 0 ? 'no-records' : ''}
          actions={
            <Link className="text-button" to="/incidents">
              All incidents <ArrowUpRight size={13} />
            </Link>
          }
        >
          <TableShell>
            <thead>
              <tr>
                <th>INCIDENT</th>
                <th>SEVERITY</th>
                <th>STATUS</th>
                <th>DETECTED</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {active.slice(0, 5).map((incident) => (
                <tr key={incident.id}>
                  <td>
                    <Link className="incident-cell" to={`/incidents/${incident.id}`}>
                      <span>{incident.title}</span>
                      <small className="mono">
                        {incident.id} · {incident.service}
                      </small>
                    </Link>
                  </td>
                  <td>
                    <SeverityMark value={incident.severity} />
                  </td>
                  <td>
                    <StatusBadge value={incident.status} />
                  </td>
                  <td className="mono muted-cell">{formatDate(incident.detectedAt)}</td>
                  <td>
                    <Link
                      aria-label={`Open ${incident.id}`}
                      className="table-arrow"
                      to={`/incidents/${incident.id}`}
                    >
                      <ArrowUpRight size={14} />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableShell>
          {active.length === 0 && (
            <EmptyState
              title={data.incidents.length === 0 ? 'No incidents recorded' : 'No active incidents'}
              detail={
                data.incidents.length === 0
                  ? 'No incident records were returned by the current data source.'
                  : 'All tracked incidents are resolved.'
              }
            />
          )}
        </Panel>
        <Panel
          title={service.mode === 'demo' ? 'Service health' : 'Service health records'}
          description={
            service.mode === 'demo'
              ? 'Monitored service groups'
              : 'Recorded resource health and metrics; no live monitoring is connected'
          }
          actions={<span className="table-label">{services.length} SERVICES</span>}
        >
          {services.length === 0 ? (
            <EmptyState
              title="No service health records"
              detail="The API does not currently receive service health checks."
            />
          ) : (
            <div className="service-health-list">
              {services.map((item) => (
                <div className="service-health-row" key={item.name}>
                  <div className={`service-icon service-${item.state.toLowerCase()}`}>
                    {item.name.includes('Database') ? (
                      <Server size={15} />
                    ) : item.name.includes('Worker') || item.name.includes('Processing') ? (
                      <Cpu size={15} />
                    ) : (
                      <Activity size={15} />
                    )}
                  </div>
                  <div className="service-health-name">
                    <strong>{item.name}</strong>
                    <span>
                      {service.mode === 'demo'
                        ? `${item.cpu}% CPU · ${item.latency} ms p95`
                        : `${item.cpu}% recorded CPU · ${item.latency} ms recorded latency`}
                    </span>
                  </div>
                  <StatusBadge value={item.state} />
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel
          title="Recent operational activity"
          description={
            service.mode === 'demo'
              ? 'Latest observations and workflow events'
              : 'Latest API event records and workflow decisions'
          }
          className="activity-panel"
          actions={
            <Link className="text-button" to="/events">
              {service.mode === 'demo' ? 'Open stream' : 'View event records'}{' '}
              <ArrowUpRight size={13} />
            </Link>
          }
        >
          <div className="activity-timeline">
            {data.events.slice(0, 5).map((event) => (
              <div className="activity-row" key={event.id}>
                <span className={`activity-bullet bullet-${event.severity.toLowerCase()}`} />
                <div className="activity-copy">
                  <strong>{event.description}</strong>
                  <span>
                    <span className="mono">{event.id}</span>
                    <span>·</span>
                    {event.source}
                    {event.incidentId && (
                      <>
                        <span>·</span>
                        <Link to={`/incidents/${event.incidentId}`}>{event.incidentId}</Link>
                      </>
                    )}
                  </span>
                </div>
                <time>{formatDate(event.at, true)}</time>
              </div>
            ))}
          </div>
        </Panel>
      </div>
      <div className="dashboard-footnote">
        <span className="status-dot-inline" />
        {service.mode === 'demo'
          ? 'Demo data is stored in this browser. Actions do not affect AWS resources.'
          : 'Data is retrieved from and persisted through the configured AWS-backed API; no infrastructure action is executed.'}
      </div>
    </div>
  );
}

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color: string; dataKey: string }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <strong>{label}</strong>
      {payload.map((row) => (
        <div key={row.dataKey}>
          <span>
            <i style={{ background: row.color }} />
            {row.name}
          </span>
          <b>
            {row.value}
            {row.dataKey === 'latency' ? ' ms' : '%'}
          </b>
        </div>
      ))}
    </div>
  );
}
