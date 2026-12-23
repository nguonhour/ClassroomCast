import type { StaffRoleCode } from '@classroomcast/shared';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { en } from '@/shared/i18n/en';
import { cn } from '@/shared/lib/utils';
import { Button, Card, SilkBand } from '@/shared/ui';
import { useAuth } from '../auth-context';
import { getPortalPathForRole, STAFF_ROLE_CODES } from '../roles';

const ROLE_BADGE_CLASSES: Record<StaffRoleCode, string> = {
  TCH: 'bg-indigo text-white',
  SYS: 'bg-warning text-white',
  NET: 'bg-info text-white',
};

/**
 * UI02b · Choose a portal (PortalSelect.dc.html).
 * Shown when a signed-in staff member holds more than one role (e.g. SYS + NET)
 * or chooses "Switch portal" from the sidebar.
 */
export function PortalSelectPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  if (!user) {
    return null;
  }

  async function handleSignOut() {
    setSigningOut(true);
    await logout();
    void navigate('/login', { replace: true });
  }

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-indigo"
        href="#main-content"
      >
        {en.common.skipToContent}
      </a>

      <SilkBand />

      <main
        className="mx-auto flex w-full max-w-[1040px] flex-1 flex-col gap-6 px-5 py-10 sm:px-6 sm:py-14"
        id="main-content"
      >
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
              {en.portal.signedInPrefix} {user.fullName} · {user.username}
            </p>
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {en.portal.title}
            </h1>
            <p className="max-w-[640px] text-[15px] leading-[22px] text-ink-2">
              {en.portal.description}
            </p>
          </div>

          <Button
            loading={signingOut}
            onClick={handleSignOut}
            variant="secondary"
          >
            {signingOut ? en.nav.signingOut : en.nav.signOut}
          </Button>
        </header>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {STAFF_ROLE_CODES.map((code) => {
            const hasRole = user.roles.includes(code);
            const copy = en.roles[code];
            return (
              <Card
                className={cn(
                  'flex flex-col gap-3 p-[22px]',
                  !hasRole && 'opacity-75',
                )}
                key={code}
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className={cn(
                      'rounded-sm px-2 py-0.5 font-mono text-xs font-bold',
                      ROLE_BADGE_CLASSES[code],
                    )}
                  >
                    {copy.code}
                  </span>
                  <h2 className="text-[17px] leading-6 font-semibold text-ink">
                    {copy.portalTitle}
                  </h2>
                </div>

                <p className="text-sm leading-relaxed text-ink-2">
                  {copy.portalDescription}
                </p>

                <div className="flex-1" />

                {hasRole ? (
                  <Button asChild variant="primary">
                    <Link to={getPortalPathForRole(code)}>
                      {copy.openPortal}
                    </Link>
                  </Button>
                ) : (
                  <p className="text-[13px] leading-[19px] text-ink-3">
                    {copy.unassigned}
                  </p>
                )}
              </Card>
            );
          })}
        </div>

        <p className="text-[13px] leading-[19px] text-ink-3">
          {en.portal.authorityNote}
        </p>
      </main>
    </div>
  );
}
