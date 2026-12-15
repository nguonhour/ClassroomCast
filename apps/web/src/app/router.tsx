import { Route, Routes } from 'react-router';
import { AccessDeniedPage } from '@/features/auth/access-denied-page';
import { SessionManagementPage } from '@/features/auth/session-management-page';
import { LoginPage } from '@/features/auth/login-page';
import { PortalSelectPage } from '@/features/auth/portal-select-page';
import { ProtectedRoute } from '@/features/auth/protected-route';
import {
  NetPortalLayout,
  PortalWorkspacePlaceholder,
  SysPortalLayout,
  TeacherClassroomScope,
  TeacherPortalLayout,
} from '@/features/auth/role-layouts';
import { ClassroomDetailPage } from '@/features/classroom/classroom-detail-page';
import { CreateClassroomPage } from '@/features/classroom/create-classroom-page';
import { ProjectorViewPage } from '@/features/classroom/projector-view-page';
import { ScreenSharePage } from '@/features/classroom/screen-share-page';
import { TeacherDashboardPage } from '@/features/classroom/teacher-dashboard-page';
import { TeacherLivePage } from '@/features/classroom/teacher-live-page';
import { GuestClassroomPage } from '@/features/guest/guest-classroom-page';
import { GuestJoinPage } from '@/features/guest/guest-join-page';
import { GuestWaitingPage } from '@/features/guest/guest-waiting-page';
import { GuestLandingPage } from '@/features/landing/guest-landing-page';
import { NotFoundPage } from '@/features/not-found/not-found-page';
import { SystemStatusPage } from '@/features/system-status/system-status-page';

export function AppRouter() {
  return (
    <Routes>
      {/* Public local network entry routes (UI01, UI12, UI31, UI13, UI02) */}
      <Route element={<GuestLandingPage />} path="/" />
      <Route element={<GuestJoinPage />} path="/join" />
      <Route element={<GuestWaitingPage />} path="/join/:classroomId/waiting" />
      <Route element={<GuestClassroomPage />} path="/join/:classroomId/class" />
      <Route element={<LoginPage />} path="/login" />

      {/* Authenticated staff routes without a specific portal role */}
      <Route element={<ProtectedRoute />}>
        <Route element={<PortalSelectPage />} path="/portal" />
        <Route element={<AccessDeniedPage />} path="/access-denied" />
        <Route element={<SessionManagementPage />} path="/account/sessions" />
      </Route>

      {/* Teacher portal (TCH) */}
      <Route element={<ProtectedRoute allowedRoles={['TCH']} />}>
        <Route element={<TeacherClassroomScope />}>
          {/* Full-screen projector view sits outside AppShell (no sidebar) */}
          <Route
            element={<ProjectorViewPage />}
            path="/teacher/classes/:id/projector"
          />

          <Route element={<TeacherPortalLayout />} path="/teacher">
            <Route element={<TeacherDashboardPage />} index />
            <Route element={<CreateClassroomPage />} path="classes/new" />
            <Route element={<ClassroomDetailPage />} path="classes/:id" />
            <Route element={<TeacherLivePage />} path="classes/:id/live" />
            <Route element={<ScreenSharePage />} path="screen-share" />
            <Route element={<SystemStatusPage />} path="status" />
          </Route>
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
