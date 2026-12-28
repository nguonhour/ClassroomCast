import { Route } from 'react-router';
import { AdminAuditPage } from './pages/admin-audit-page';
import { AdminUsersPage } from './pages/admin-users-page';
import { AppSettingsPage } from './pages/app-settings-page';
import { StaffCreatePage } from './pages/staff-create-page';
import { StaffEditPage } from './pages/staff-edit-page';
import { SysHomePage } from './pages/sys-home-page';

/** System administrator portal routes mounted under `/sys`. */
export const sysAdminRoutes = (
  <>
    <Route element={<SysHomePage />} index />
    <Route element={<AdminUsersPage />} path="users" />
    <Route element={<StaffCreatePage />} path="users/new" />
    <Route element={<StaffEditPage />} path="users/:id" />
    <Route element={<AppSettingsPage />} path="settings" />
    <Route element={<AdminAuditPage />} path="audit" />
  </>
);
