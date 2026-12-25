import { z } from 'zod';
import type { IncidentInput } from '../types/models';
import type { OpsService } from '../services/contracts';
import { ApiRequestError } from '../services/awsApiService';
import { logIncidentDiagnostic } from '../services/incidentDiagnostics';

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

export type IncidentValidationResult =
  { valid: true; data: IncidentInput } | { valid: false; errors: Record<string, string> };

export type IncidentSubmissionResult =
  | { status: 'created'; id: string; mode: 'aws' | 'demo' }
  | { status: 'invalid'; errors: Record<string, string> }
  | { status: 'failed'; message: string };

export function validateIncidentInput(input: IncidentInput): IncidentValidationResult {
  const result = incidentSchema.safeParse(input);

  if (!result.success) {
    return {
      valid: false,
      errors: Object.fromEntries(
        result.error.issues.map((issue) => [String(issue.path[0]), issue.message]),
      ),
    };
  }

  return { valid: true, data: result.data };
}

export function formatIncidentSubmissionError(error: unknown): string {
  if (error instanceof ApiRequestError) {
    return `${error.message} (HTTP ${error.status}).`;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'The incident could not be saved. Check the connection and try again.';
}

export async function submitIncidentForm(
  service: OpsService,
  selectedDataMode: 'aws' | 'demo' | 'invalid',
  input: IncidentInput,
): Promise<IncidentSubmissionResult> {
  logIncidentDiagnostic('form_submission_started', {
    selectedDataMode,
    serviceMode: service.mode,
  });

  const validation = validateIncidentInput(input);
  if (!validation.valid) {
    logIncidentDiagnostic('form_validation_failed', {
      selectedDataMode,
      serviceMode: service.mode,
      invalidFields: Object.keys(validation.errors),
    });
    return { status: 'invalid', errors: validation.errors };
  }

  logIncidentDiagnostic('form_validation_passed', {
    selectedDataMode,
    serviceMode: service.mode,
  });

  if (selectedDataMode !== service.mode) {
    logIncidentDiagnostic('request_blocked', {
      selectedDataMode,
      serviceMode: service.mode,
      reason: 'mode_mismatch',
    });
    return {
      status: 'failed',
      message: 'The active data mode changed. Reload OpsSentinel before submitting this incident.',
    };
  }

  logIncidentDiagnostic('create_incident_invoked', {
    selectedDataMode,
    serviceMode: service.mode,
  });

  try {
    const incident = await service.createIncident(validation.data);
    logIncidentDiagnostic('create_incident_succeeded', {
      selectedDataMode,
      serviceMode: service.mode,
    });
    return { status: 'created', id: incident.id, mode: service.mode };
  } catch (error) {
    logIncidentDiagnostic('create_incident_failed', {
      selectedDataMode,
      serviceMode: service.mode,
      reason: error instanceof ApiRequestError ? 'http_error' : 'unknown',
    });
    return { status: 'failed', message: formatIncidentSubmissionError(error) };
  }
}
