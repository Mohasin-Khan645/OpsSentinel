import {
  createContext,
  useEffect,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { DemoState } from '../types/models';
import { createOpsService } from '../services/createOpsService';
import type { OpsService, RuntimeStatus } from '../services/contracts';
import { useAuth } from '../auth/AuthProvider';

interface OpsContextValue {
  data: DemoState;
  service: OpsService;
  runtime: RuntimeStatus;
  toast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}
const Context = createContext<OpsContextValue | null>(null);
export function OpsProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const service = useMemo(
    () =>
      createOpsService(auth.mode, import.meta.env.VITE_API_BASE_URL, {
        roles: auth.user?.roles ?? [],
        getAccessToken: auth.getAccessToken,
        onUnauthorized: auth.handleUnauthorized,
      }),
    [auth.getAccessToken, auth.handleUnauthorized, auth.mode, auth.user?.roles],
  );
  const data = useSyncExternalStore(service.subscribe, service.getSnapshot, service.getSnapshot);
  const runtime = useSyncExternalStore(
    service.subscribe,
    service.getRuntimeStatus,
    service.getRuntimeStatus,
  );
  const [toastMessage, setToastMessage] = useState<{
    message: string;
    tone: 'success' | 'error' | 'info';
    id: number;
  } | null>(null);
  const toast = (message: string, tone: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now();
    setToastMessage({ message, tone, id });
    window.setTimeout(
      () => setToastMessage((current) => (current?.id === id ? null : current)),
      3200,
    );
  };
  useEffect(() => {
    void service.initialize();
  }, [service]);
  const value = useMemo(() => ({ data, service, runtime, toast }), [data, runtime, service]);
  return (
    <Context.Provider value={value}>
      {children}
      {toastMessage && (
        <div className={`toast toast-${toastMessage.tone}`} role="status">
          {toastMessage.message}
        </div>
      )}
    </Context.Provider>
  );
}
export function useOps() {
  const value = useContext(Context);
  if (!value) throw new Error('useOps must be used inside OpsProvider.');
  return value;
}
