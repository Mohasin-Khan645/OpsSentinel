import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { ArrowUpRight, ChevronDown, Search } from 'lucide-react';
import type { Severity } from '../../types/models';

export function Button({
  children,
  variant = 'secondary',
  size = 'md',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}) {
  return (
    <button className={`button button-${variant} button-${size} ${className}`} {...props}>
      {children}
    </button>
  );
}
export function PageHeading({
  eyebrow,
  title,
  subtitle,
  actions,
}: {
  eyebrow?: string;
  title: string;
  subtitle: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
export function Panel({
  title,
  description,
  actions,
  children,
  className = '',
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-body">
        {(title || actions) && (
          <div className="panel-heading">
            <div>
              {title && <h2>{title}</h2>}
              {description && <p>{description}</p>}
            </div>
            {actions}
          </div>
        )}
        {children}
      </div>
    </section>
  );
}
export function StatusBadge({ value }: { value: string }) {
  const key = value.toLowerCase().replaceAll(' ', '-');
  return (
    <span className={`status status-${key}`}>
      <span className="status-dot" />
      {value}
    </span>
  );
}
export function SeverityMark({ value }: { value: Severity }) {
  return (
    <span className={`severity severity-${value.toLowerCase()}`}>
      <span className="severity-mark" />
      {value}
    </span>
  );
}
export function MetricCard({
  label,
  value,
  note,
  tone = 'neutral',
  icon,
}: {
  label: string;
  value: string | number;
  note: string;
  tone?: string;
  icon?: ReactNode;
}) {
  return (
    <div className={`metric-card metric-${tone}`}>
      <div className="metric-top">
        <span>{label}</span>
        {icon && <span className="metric-icon">{icon}</span>}
      </div>
      <strong>{value}</strong>
      <div className="metric-note">{note}</div>
    </div>
  );
}
export function SearchField({
  value,
  onChange,
  placeholder = 'Search records…',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="search-field">
      <Search size={15} />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
    </label>
  );
}
export function SelectField({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  label: string;
}) {
  return (
    <label className="select-field">
      <span className="sr-only">{label}</span>
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
      <ChevronDown size={13} />
    </label>
  );
}
export function EmptyState({
  title = 'No matching records',
  detail = 'Try adjusting your search or filters.',
}: {
  title?: string;
  detail?: string;
}) {
  return (
    <div className="empty-state" role="status">
      <strong>{title}</strong>
      <span>{detail}</span>
    </div>
  );
}
export function TableShell({ children }: { children: ReactNode }) {
  return (
    <div className="table-scroll">
      <table className="data-table">{children}</table>
    </div>
  );
}
export function RowLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a className="row-link" href={to}>
      {children}
      <ArrowUpRight size={13} />
    </a>
  );
}
export function formatDate(value: string, compact = false) {
  const date = new Date(value);
  let preferences: { timeZone?: string; dateFormat?: 'Regional' | 'ISO'; use24Hour?: boolean } = {};
  try {
    const saved = localStorage.getItem('opssentinel.demo.v1');
    if (saved) {
      const parsed: unknown = JSON.parse(saved);
      if (parsed && typeof parsed === 'object' && 'settings' in parsed)
        preferences = (parsed as { settings?: typeof preferences }).settings ?? {};
    }
  } catch {
    /* Regional defaults remain available. */
  }
  if (preferences.dateFormat === 'ISO')
    return new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: compact ? undefined : '2-digit',
      minute: compact ? undefined : '2-digit',
      hour12: !preferences.use24Hour,
      timeZone: preferences.timeZone ?? 'Asia/Kolkata',
    }).format(date);
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: compact ? undefined : '2-digit',
    minute: compact ? undefined : '2-digit',
    hour12: !preferences.use24Hour,
    timeZone: preferences.timeZone ?? 'Asia/Kolkata',
  }).format(date);
}
export function formatRelative(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  return minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
}
export function Drawer({
  title,
  eyebrow,
  children,
  onClose,
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <div
      className="overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <div className="drawer-heading">
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <h2>{title}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close details">
            ×
          </button>
        </div>
        {children}
      </aside>
    </div>
  );
}
export function ConfirmDialog({
  title,
  detail,
  confirmLabel,
  onConfirm,
  onCancel,
  danger = false,
}: {
  title: string;
  detail: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  danger?: boolean;
}) {
  return (
    <div
      className="overlay modal-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <div className="eyebrow">CONFIRM OPERATION</div>
        <h2 id="confirm-title">{title}</h2>
        <p>{detail}</p>
        <div className="modal-actions">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
