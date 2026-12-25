import {
  Activity,
  FileText,
  History,
  LayoutGrid,
  Network,
  Settings,
  Shield,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { en } from '@/shared/i18n/en';
import { AppShell, type AppNavItem } from '@/shared/layout/app-shell';
import { Button, Card, CardContent } from '@/shared/ui';
import { useAuth } from '../auth-context';
import { getStaffRoles } from '../roles';

const SYS_NAV_ITEMS: readonly AppNavItem[] = [
  { to: '/sys', label: en.nav.sysDashboard, icon: LayoutGrid, end: true },
  {
    to: '/sys/users',
    label: en.nav.staffAccounts,
    icon: Users,
    disabled: true,
  },
  {
    to: '/sys/profiles',
    label: en.nav.restrictionProfiles,
    icon: Shield,
  },
  {
    to: '/sys/settings',
    label: en.nav.appSettings,
    icon: Settings,
    disabled: true,
  },
  {
    to: '/sys/audit',
    label: en.nav.auditLog,
    icon: FileText,
    disabled: true,
  },
  {
    to: '/sys/status',
    label: en.nav.systemStatus,
    icon: Activity,
  },
  {
    to: '/account/sessions',
    label: en.nav.staffSessions,
    icon: History,
  },
];

const NET_NAV_ITEMS: readonly AppNavItem[] = [
  { to: '/net', label: en.nav.netDashboard, icon: Network, end: true },
  {
    to: '/net/apply',
    label: en.nav.applyAndVerify,
    icon: SlidersHorizontal,
    disabled: true,
  },
  {
    to: '/net/profiles',
    label: en.nav.restrictionProfiles,
    icon: Shield,
  },
  {
    to: '/net/diagnostics',
    label: en.nav.diagnosticsAndRecovery,
    icon: Activity,
  },
  {
    to: '/net/scopes',
    label: en.nav.networkScopes,
    icon: Shield,
    disabled: true,
  },
  {
    to: '/account/sessions',
    label: en.nav.staffSessions,
    icon: History,
  },
];

export function usePortalSignOut() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    await logout();
    void navigate('/login', { replace: true });
  }

  return { handleSignOut, signingOut };
}

export function SysPortalLayout() {
  const { user } = useAuth();
  const { handleSignOut, signingOut } = usePortalSignOut();
  const hasMultipleRoles = user ? getStaffRoles(user.roles).length > 1 : false;

  return (
    <AppShell
      homeTo="/sys"
      navItems={SYS_NAV_ITEMS}
      navLabel={en.nav.sysLabel}
      onSignOut={handleSignOut}
      portalBadge={{
        code: en.roles.SYS.code,
        label: en.nav.sysLabel,
        tone: 'warning',
      }}
      signingOut={signingOut}
      switchPortalTo={hasMultipleRoles ? '/portal' : undefined}
      user={
        user ? { name: user.fullName, roleLabel: en.roles.SYS.code } : undefined
      }
    />
  );
}

export function NetPortalLayout() {
  const { user } = useAuth();
  const { handleSignOut, signingOut } = usePortalSignOut();
  const hasMultipleRoles = user ? getStaffRoles(user.roles).length > 1 : false;

  return (
    <AppShell
      homeTo="/net"
      navItems={NET_NAV_ITEMS}
      navLabel={en.nav.netLabel}
      onSignOut={handleSignOut}
      portalBadge={{
        code: en.roles.NET.code,
        label: en.nav.netLabel,
        tone: 'info',
      }}
      signingOut={signingOut}
      switchPortalTo={hasMultipleRoles ? '/portal' : undefined}
      user={
        user ? { name: user.fullName, roleLabel: en.roles.NET.code } : undefined
      }
    />
  );
}

export function PortalWorkspacePlaceholder({
  portal,
}: {
  portal: 'teacher' | 'sys' | 'net';
}) {
  const copy = en.portalPlaceholders[portal];
  const statusPath =
    portal === 'net' ? '/net/diagnostics' : `/${portal}/status`;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
          {copy.eyebrow}
        </p>
        <h1 className="text-[26px] leading-[34px] font-bold text-ink">
          {copy.title}
        </h1>
      </header>

      <Card>
        <CardContent className="flex flex-col items-start gap-4">
          <p className="text-[15px] leading-[22px] text-ink-2">
            {copy.description}
          </p>
          <Button asChild variant="secondary">
            <Link to={statusPath}>{copy.statusLink}</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
