import { Route } from 'react-router';
import {
  netRestrictionRoutes,
  sysRestrictionRoutes,
} from '@/features/restrictions/routes';
import { SystemStatusPage } from '@/features/system-status/pages/system-status-page';
import { ProtectedRoute } from './components/protected-route';
import {
  NetPortalLayout,
  PortalWorkspacePlaceholder,
  SysPortalLayout,
} from './layouts/role-layouts';
import { AccessDeniedPage } from './pages/access-denied-page';
import { LoginPage } from './pages/login-page';
import { PortalSelectPage } from './pages/portal-select-page';
import { SessionManagementPage } from './pages/session-management-page';

/** Staff sign-in, shared authenticated account routes, and SYS/NET portals. */
export const authRoutes = (
  <>
    <Route element={<LoginPage />} path="/login" />

    {/* Authenticated staff routes without a specific portal role */}
    <Route element={<ProtectedRoute />}>
      <Route element={<PortalSelectPage />} path="/portal" />
      <Route element={<AccessDeniedPage />} path="/access-denied" />
      <Route element={<SessionManagementPage />} path="/account/sessions" />
    </Route>

    {/* System administrator portal (SYS) */}
    <Route element={<ProtectedRoute allowedRoles={['SYS']} />}>
      <Route element={<SysPortalLayout />} path="/sys">
        <Route element={<PortalWorkspacePlaceholder portal="sys" />} index />
        {sysRestrictionRoutes}
        <Route element={<SystemStatusPage />} path="status" />
      </Route>
    </Route>

    {/* Network administrator portal (NET) */}
    <Route element={<ProtectedRoute allowedRoles={['NET']} />}>
      <Route element={<NetPortalLayout />} path="/net">
        <Route element={<PortalWorkspacePlaceholder portal="net" />} index />
        {netRestrictionRoutes}
        <Route element={<SystemStatusPage />} path="diagnostics" />
      </Route>
    </Route>
  </>
);
