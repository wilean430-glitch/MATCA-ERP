import React from 'react';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { installGlobalErrorReporting } from '@/lib/errors/reportError';
import ReactDOM from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/router';
import { registerMatcaPwa } from '@/lib/pwa/registerPwa';
import '@/styles/globals.css';
import '@/styles/mobile-workspace.css';

installGlobalErrorReporting();
registerMatcaPwa();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AppProviders>
        <RouterProvider router={router} />
      </AppProviders>
    </ErrorBoundary>
  </React.StrictMode>,
);
