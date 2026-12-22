import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './app/App';
import { OpsProvider } from './app/OpsProvider';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <OpsProvider>
        <App />
      </OpsProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
