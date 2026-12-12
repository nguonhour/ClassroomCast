import { Route, Routes } from 'react-router';
import { AccessDeniedPage } from '@/features/auth/access-denied-page';
import { LoginPage } from '@/features/auth/login-page';
import { PortalSelectPage } from '@/features/auth/portal-select-page';
import { ProtectedRoute } from '@/features/auth/protected-route';
import {
  NetPortalLayout,
  PortalWorkspacePlaceholder,
  SysPortalLayout,
  TeacherPortalLayout,
} from '@/features/auth/role-layouts';
import { GuestJoinPage } from '@/features/landing/guest-join-page';
import { GuestLandingPage } from '@/features/landing/guest-landing-page';
import { NotFoundPage } from '@/features/not-found/not-found-page';
import { SystemStatusPage } from '@/features/system-status/system-status-page';

export function AppRouter() {
  return (
    <Routes>
      {/* Public local network entry routes (UI01, /join, UI02) */}
      <Route element={<GuestLandingPage />} path="/" />
      <Route element={<GuestJoinPage />} path="/join" />
      <Route element={<LoginPage />} path="/login" />

      {/* Authenticated staff routes without a specific portal role */}
      <Route element={<ProtectedRoute />}>
        <Route element={<PortalSelectPage />} path="/portal" />
        <Route element={<AccessDeniedPage />} path="/access-denied" />
      </Route>

      {/* Teacher portal (TCH) */}
      <Route element={<ProtectedRoute allowedRoles={['TCH']} />}>
        <Route element={<TeacherPortalLayout />} path="/teacher">
          <Route
            element={<PortalWorkspacePlaceholder portal="teacher" />}
            index
          />
          <Route element={<SystemStatusPage />} path="status" />
        </Route>
      </Route>

      {/* System administrator portal (SYS) */}
      <Route element={<ProtectedRoute allowedRoles={['SYS']} />}>
        <Route element={<SysPortalLayout />} path="/sys">
          <Route element={<PortalWorkspacePlaceholder portal="sys" />} index />
          <Route element={<SystemStatusPage />} path="status" />
        </Route>
      </Route>

      {/* Network administrator portal (NET) */}
      <Route element={<ProtectedRoute allowedRoles={['NET']} />}>
        <Route element={<NetPortalLayout />} path="/net">
          <Route element={<PortalWorkspacePlaceholder portal="net" />} index />
          <Route element={<SystemStatusPage />} path="diagnostics" />
        </Route>
      </Route>

      <Route element={<NotFoundPage />} path="*" />
    </Routes>
  );
}
