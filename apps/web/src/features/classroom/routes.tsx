import { Route } from 'react-router';
import { teacherAttendanceRoutes } from '@/features/attendance/routes';
import { ProtectedRoute } from '@/features/auth/components/protected-route';
import { teacherRestrictionRoutes } from '@/features/restrictions/routes';
import { SystemStatusPage } from '@/features/system-status/pages/system-status-page';
import {
  TeacherClassroomScope,
  TeacherPortalLayout,
} from './layouts/teacher-portal-layout';
import { ClassroomDetailPage } from './pages/classroom-detail-page';
import { CreateClassroomPage } from './pages/create-classroom-page';
import { ParticipantsPage } from './pages/participants-page';
import { ProjectorViewPage } from './pages/projector-view-page';
import { ScreenSharePage } from './pages/screen-share-page';
import { TeacherDashboardPage } from './pages/teacher-dashboard-page';
import { TeacherLivePage } from './pages/teacher-live-page';

/** Teacher classroom portal routes (TCH). */
export const classroomRoutes = (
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
        <Route element={<ParticipantsPage />} path="classes/:id/participants" />
        <Route element={<ParticipantsPage />} path="participants" />
        {teacherAttendanceRoutes}
        <Route element={<ScreenSharePage />} path="screen-share" />
        {teacherRestrictionRoutes}
        <Route element={<SystemStatusPage />} path="status" />
      </Route>
    </Route>
  </Route>
);
