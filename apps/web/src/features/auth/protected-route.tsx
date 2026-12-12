import type { StaffRoleCode } from '@classroomcast/shared';
import { Navigate, Outlet, useLocation } from 'react-router';
import { en } from '@/shared/i18n/en';
import { SilkBand } from '@/shared/ui';
import { useAuth } from './auth-context';
import { hasAnyRole } from './roles';

export interface ProtectedRouteProps {
  /** When set, the signed-in user must hold at least one of these roles. */
  allowedRoles?: readonly StaffRoleCode[];
}

export function ProtectedRoute({ allowedRoles }: ProtectedRouteProps) {
  const { status, user, sessionExpired } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen flex-col bg-paper text-ink">
        <SilkBand />
        <main
          aria-live="polite"
          className="flex flex-1 items-center justify-center px-5"
          role="status"
        >
          <div className="flex items-center gap-3 rounded-lg border border-line bg-surface px-5 py-4 text-sm font-medium text-ink-2">
            <span
              aria-hidden="true"
              className="inline-block size-4 animate-spin rounded-full border-2 border-indigo border-r-transparent"
            />
            {en.portal.checkingSession}
          </div>
        </main>
      </div>
    );
  }

  if (status !== 'authenticated' || !user) {
    return (
      <Navigate
        replace
        state={{ from: location, expired: sessionExpired }}
        to="/login"
      />
    );
  }

  if (allowedRoles && !hasAnyRole(user.roles, allowedRoles)) {
    return (
      <Navigate
        replace
        state={{
          attemptedPath: location.pathname,
          requiredRoles: allowedRoles,
        }}
        to="/access-denied"
      />
    );
  }

  return <Outlet />;
}
