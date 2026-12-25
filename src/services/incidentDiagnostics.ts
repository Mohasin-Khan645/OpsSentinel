export const INCIDENT_DIAGNOSTICS_SESSION_KEY = 'opssentinel.incident-diagnostics.v1';

export type IncidentDiagnosticPhase =
  | 'form_submission_started'
  | 'form_validation_passed'
  | 'form_validation_failed'
  | 'create_incident_invoked'
  | 'create_incident_succeeded'
  | 'create_incident_failed'
  | 'request_blocked'
  | 'access_token_available'
  | 'fetch_started'
  | 'http_response_received'
  | 'request_failed';

export type IncidentDiagnosticReason =
  | 'mode_mismatch'
  | 'api_base_url_missing'
  | 'authentication_unavailable'
  | 'access_token_unavailable'
  | 'idempotency_key_unavailable'
  | 'request_timeout'
  | 'network_or_cors'
  | 'invalid_json_response'
  | 'http_error'
  | 'unknown';

export interface IncidentDiagnosticDetails {
  selectedDataMode?: 'aws' | 'demo' | 'invalid';
  serviceMode?: 'aws' | 'demo';
  apiBaseUrl?: string;
  method?: 'GET' | 'POST' | 'PATCH';
  path?: string;
  accessTokenAvailable?: boolean;
  authorizationHeaderPresent?: boolean;
  contentType?: string | null;
  bodyPresent?: boolean;
  httpStatus?: number;
  invalidFields?: string[];
  reason?: IncidentDiagnosticReason;
}

function diagnosticsEnabled(): boolean {
  if (import.meta.env.DEV) {
    return true;
  }

  if (typeof window === 'undefined') {
    return false;
  }

  try {
    return window.sessionStorage.getItem(INCIDENT_DIAGNOSTICS_SESSION_KEY) === 'enabled';
  } catch {
    return false;
  }
}

function safeApiBaseUrl(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  try {
    const url = new URL(value);
    if (url.username || url.password) {
      return undefined;
    }

    return `${url.origin}${url.pathname.replace(/\/$/, '')}`;
  } catch {
    return undefined;
  }
}

export function logIncidentDiagnostic(
  phase: IncidentDiagnosticPhase,
  details: IncidentDiagnosticDetails = {},
): void {
  if (!diagnosticsEnabled()) {
    return;
  }

  const diagnostic = {
    phase,
    ...details,
    ...(details.apiBaseUrl ? { apiBaseUrl: safeApiBaseUrl(details.apiBaseUrl) } : {}),
  };

  if (phase === 'request_failed' || phase === 'create_incident_failed') {
    console.warn('[OpsSentinel incident diagnostics]', diagnostic);
    return;
  }

  console.info('[OpsSentinel incident diagnostics]', diagnostic);
}
