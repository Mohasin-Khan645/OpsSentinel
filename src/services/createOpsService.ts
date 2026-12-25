import { AwsApiService } from './awsApiService';
import type { AwsApiOptions } from './awsApiService';
import { demoRepository } from './demoRepository';
import type { OpsService } from './contracts';
import { resolveDataMode } from '../config/dataMode';

export function createOpsService(
  mode: string | undefined,
  apiBaseUrl?: string,
  authOptions?: AwsApiOptions,
): OpsService {
  const selection = resolveDataMode(mode);

  if (selection.mode === 'demo') {
    return demoRepository;
  }

  const configurationError =
    selection.mode === 'invalid'
      ? selection.error
      : authOptions
        ? undefined
        : 'AWS mode requires Cognito authentication before API requests can start.';
  return new AwsApiService(apiBaseUrl, configurationError, authOptions);
}
