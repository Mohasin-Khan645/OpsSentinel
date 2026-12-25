import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './app/App';
import { OpsProvider } from './app/OpsProvider';
import { AuthGate } from './auth/AuthGate';
import { AuthProvider } from './auth/AuthProvider';
import { initializeDemoModeOverride } from './config/dataMode';
import './styles.css';

const demoModeRequested = initializeDemoModeOverride(
  import.meta.env.VITE_DATA_MODE,
  window.location.search,
  window.localStorage,
);

if (demoModeRequested) {
  const currentUrl = new URL(window.location.href);
  currentUrl.searchParams.delete('mode');
  window.history.replaceState(
    null,
    '',
    `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`,
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <AuthGate>
          <OpsProvider>
            <App />
          </OpsProvider>
        </AuthGate>
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
