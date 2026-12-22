import { AwsApiService } from './awsApiService';
import { demoRepository } from './demoRepository';
import type { OpsService } from './contracts';

export function createOpsService(mode: string | undefined, apiBaseUrl?: string): OpsService {
  if (!mode || mode === 'demo') {
    return demoRepository;
  }

  const configurationError =
    mode === 'aws' ? undefined : `Unsupported VITE_DATA_MODE value '${mode}'. Use 'demo' or 'aws'.`;
  return new AwsApiService(apiBaseUrl, configurationError);
}
