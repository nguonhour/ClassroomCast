import { Route } from 'react-router';
import { AdminProfileEditorPage } from './pages/admin-profile-editor-page';
import { AdminProfilesPage } from './pages/admin-profiles-page';
import { NetApplyPage } from './pages/net-apply-page';
import { NetDashboardPage } from './pages/net-dashboard-page';
import { TeacherRestrictionsPage } from './pages/teacher-restrictions-page';

/** System administrator restriction profile routes (`/sys/profiles/*`). */
export const sysRestrictionRoutes = (
  <>
    <Route element={<AdminProfilesPage portal="sys" />} path="profiles" />
    <Route
      element={<AdminProfileEditorPage portal="sys" />}
      path="profiles/new"
    />
    <Route
      element={<AdminProfileEditorPage portal="sys" />}
      path="profiles/:id"
    />
  </>
);

/**
 * Network administrator restriction profile and enforcement routes
 * (`/net/profiles/*`, `/net/apply`).
 * NET views profiles assigned to their scopes, approves versions per scope
 * (`T16.63`), and applies/verifies/restores policies on scopes (`UI16b`).
 */
export const netRestrictionRoutes = (
  <>
    <Route element={<NetDashboardPage />} index />
    <Route element={<NetApplyPage />} path="apply" />
    <Route element={<AdminProfilesPage portal="net" />} path="profiles" />
    <Route
      element={<AdminProfileEditorPage portal="net" />}
      path="profiles/:id"
    />
  </>
);

/** Teacher website restrictions & live enforcement status route (`/teacher/restrictions`). */
export const teacherRestrictionRoutes = (
  <Route element={<TeacherRestrictionsPage />} path="restrictions" />
);
