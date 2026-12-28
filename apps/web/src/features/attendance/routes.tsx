import { Route } from 'react-router';
import { AttendanceDashboardPage } from './pages/attendance-dashboard-page';
import { RosterEditorPage } from './pages/roster-editor-page';
import { RosterImportPage } from './pages/roster-import-page';

/** Teacher expected roster & attendance routes (`/teacher/attendance`, `/teacher/classes/:id/...`). */
export const teacherAttendanceRoutes = (
  <>
    <Route element={<AttendanceDashboardPage />} path="attendance" />
    <Route
      element={<AttendanceDashboardPage />}
      path="classes/:id/attendance"
    />
    <Route element={<RosterEditorPage />} path="classes/:id/roster" />
    <Route element={<RosterImportPage />} path="classes/:id/roster/import" />
  </>
);
