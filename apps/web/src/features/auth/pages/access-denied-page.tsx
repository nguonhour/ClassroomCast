import { ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, SilkBand } from '@/shared/ui';
import { useAuth } from '../auth-context';
import { getDefaultPortalPath, getStaffRoles } from '../roles';

export function AccessDeniedPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  const staffRoles = user ? getStaffRoles(user.roles) : [];
  const hasAnyPortal = staffRoles.length > 0;
  const fallbackPortalPath = user ? getDefaultPortalPath(user.roles) : '/login';

  async function handleSwitchAccount() {
    setSigningOut(true);
    await logout();
    void navigate('/login', { replace: true });
  }

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SilkBand />

      <main className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-center px-5 py-12">
        <Card>
          <CardContent className="flex flex-col items-start gap-4">
            <span
              aria-hidden="true"
              className="inline-flex size-11 items-center justify-center rounded-lg bg-danger-soft text-danger"
            >
              <ShieldAlert className="size-6" strokeWidth={2} />
            </span>

            <div className="flex flex-col gap-1.5">
              <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
                {en.accessDenied.eyebrow}
              </p>
              <h1 className="text-[26px] leading-[34px] font-bold text-ink">
                {en.accessDenied.title}
              </h1>
            </div>

            <p className="text-[15px] leading-[22px] text-ink-2">
              {hasAnyPortal
                ? en.accessDenied.descriptionWithRoles
                : en.accessDenied.descriptionNoRoles}
            </p>

            <div className="flex flex-wrap gap-3 pt-1">
              {hasAnyPortal && (
                <Button asChild variant="primary">
                  <Link to={fallbackPortalPath}>
                    {staffRoles.length > 1
                      ? en.accessDenied.choosePortal
                      : en.accessDenied.goToMyPortal}
                  </Link>
                </Button>
              )}

              <Button
                loading={signingOut}
                onClick={handleSwitchAccount}
                variant="secondary"
              >
                {signingOut ? en.nav.signingOut : en.accessDenied.switchAccount}
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
