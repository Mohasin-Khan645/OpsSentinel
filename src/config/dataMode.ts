export type DataMode = 'demo' | 'aws';

export type DataModeSelection =
  { mode: 'demo' } | { mode: 'aws' } | { mode: 'invalid'; error: string };

export interface DataModeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const DEMO_MODE_OVERRIDE_KEY = 'opssentinel.data-mode-override.v1';

export function resolveDataMode(value: string | undefined): DataModeSelection {
  const normalizedMode = value?.trim() ?? '';

  if (!normalizedMode || normalizedMode === 'demo') {
    return { mode: 'demo' };
  }

  if (normalizedMode === 'aws') {
    return { mode: 'aws' };
  }

  return {
    mode: 'invalid',
    error: `Unsupported VITE_DATA_MODE value '${normalizedMode}'. Use 'demo' or 'aws'.`,
  };
}

export function initializeDemoModeOverride(
  buildMode: string | undefined,
  search: string,
  storage: DataModeStorage,
): boolean {
  if (resolveDataMode(buildMode).mode !== 'aws') {
    return false;
  }

  const requestedMode = new URLSearchParams(search).get('mode');
  if (requestedMode !== 'demo') {
    return false;
  }

  storage.setItem(DEMO_MODE_OVERRIDE_KEY, 'demo');
  return true;
}

export function resolveRuntimeDataMode(
  buildMode: string | undefined,
  storage: Pick<DataModeStorage, 'getItem'>,
): DataModeSelection {
  const configuredMode = resolveDataMode(buildMode);

  if (configuredMode.mode === 'aws' && storage.getItem(DEMO_MODE_OVERRIDE_KEY) === 'demo') {
    return { mode: 'demo' };
  }

  return configuredMode;
}

export function clearDemoModeOverride(storage: Pick<DataModeStorage, 'removeItem'>): void {
  storage.removeItem(DEMO_MODE_OVERRIDE_KEY);
}
