import type { StaffRoleCode } from '@classroomcast/shared';
import { Navigate, Outlet, useLocation } from 'react-router';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, SilkBand } from '@/shared/ui';
import { SessionExpirationNotice } from './session-expiration-notice';
import { useAuth } from '../auth-context';
import { hasAnyRole } from '../roles';

export interface ProtectedRouteProps {
  /** When set, the signed-in user must hold at least one of these roles. */
  allowedRoles?: readonly StaffRoleCode[];
}

export function ProtectedRoute({ allowedRoles }: ProtectedRouteProps) {
  const { state, user, refreshSession } = useAuth();
  const location = useLocation();

  if (
    state.status === 'initializing' ||
    (state.status === 'refreshing' && !user)
  ) {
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

  if (state.status === 'connection-unavailable' && !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper px-5 text-ink">
        <Card className="w-full max-w-lg">
          <CardContent className="flex flex-col items-start gap-4">
            <h1 className="text-xl font-bold text-ink">
              {en.login.unavailableTitle}
            </h1>
            <p className="text-sm leading-relaxed text-ink-2">
              {state.reason === 'browser-unsupported'
                ? en.login.coordinationUnavailableBody
                : en.login.unavailableBody}
            </p>
            {state.reason !== 'browser-unsupported' && (
              <Button onClick={() => void refreshSession()}>
                {en.common.tryAgain}
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (state.status === 'logout-pending') {
    return <Navigate replace to="/login" />;
  }

  if (
    state.status === 'session-expired' ||
    state.status === 'unauthenticated' ||
    !user
  ) {
    return (
      <Navigate
        replace
        state={{ from: location, expired: state.status === 'session-expired' }}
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

  return (
    <>
      <SessionExpirationNotice />
      {state.status === 'connection-unavailable' && (
        <Card
          className="fixed top-3 right-3 z-50 flex items-center gap-3 px-3 py-2 text-sm"
          role="status"
          variant="alert"
        >
          <div className="flex flex-col gap-1">
            <span>{en.login.unavailableTitle}</span>
            {state.reason === 'browser-unsupported' && (
              <span>{en.login.coordinationUnavailableBody}</span>
            )}
          </div>
          {state.reason !== 'browser-unsupported' && (
            <Button
              onClick={() => void refreshSession()}
              size="sm"
              variant="secondary"
            >
              {en.common.tryAgain}
            </Button>
          )}
        </Card>
      )}
      <Outlet />
    </>
  );
}
