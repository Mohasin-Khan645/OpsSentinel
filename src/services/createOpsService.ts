import { AwsApiService } from './awsApiService';
import { demoRepository } from './demoRepository';
import type { OpsService } from './contracts';

export function createOpsService(mode: string | undefined, apiBaseUrl?: string): OpsService {
  const normalizedMode = mode?.trim() ?? '';

  if (!normalizedMode || normalizedMode === 'demo') {
    return demoRepository;
  }

  const configurationError =
    normalizedMode === 'aws'
      ? undefined
      : `Unsupported VITE_DATA_MODE value '${normalizedMode}'. Use 'demo' or 'aws'.`;
  return new AwsApiService(apiBaseUrl, configurationError);
}
