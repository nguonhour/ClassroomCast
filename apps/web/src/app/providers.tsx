import type { ReactNode } from 'react';
import { BrowserRouter } from 'react-router';

export interface AppProvidersProps {
  children: ReactNode;
}

/**
 * Top-level providers for the web app.
 * Phase 2 (T131) will mount AuthProvider here alongside BrowserRouter.
 */
export function AppProviders({ children }: AppProvidersProps) {
  return <BrowserRouter>{children}</BrowserRouter>;
}
