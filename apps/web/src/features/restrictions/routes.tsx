import { Route } from 'react-router';
import { AdminProfileEditorPage } from './pages/admin-profile-editor-page';
import { AdminProfilesPage } from './pages/admin-profiles-page';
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
 * Network administrator restriction profile routes (`/net/profiles/*`).
 * TODO(D15): NET write access remains aligned with RestrictionProfilesController
 * until D15 finalizes SYS vs NET profile governance.
 */
export const netRestrictionRoutes = (
  <>
    <Route element={<AdminProfilesPage portal="net" />} path="profiles" />
    <Route
      element={<AdminProfileEditorPage portal="net" />}
      path="profiles/new"
    />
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
