import {
  Activity,
  FileText,
  History,
  LayoutGrid,
  MonitorUp,
  Network,
  Radio,
  Settings,
  Shield,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, Outlet, useNavigate } from 'react-router';
import {
  ClassroomProvider,
  useClassrooms,
} from '@/features/classroom/classroom-context';
import { en } from '@/shared/i18n/en';
import { AppShell, type AppNavItem } from '@/shared/layout/app-shell';
import { Button, Card, CardContent } from '@/shared/ui';
import { useAuth } from './auth-context';
import { getStaffRoles } from './roles';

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
    disabled: true,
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

function usePortalSignOut() {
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

export function TeacherClassroomScope() {
  return (
    <ClassroomProvider>
      <Outlet />
    </ClassroomProvider>
  );
}

export function TeacherPortalLayout() {
  const { user } = useAuth();
  const { classrooms } = useClassrooms();
  const { handleSignOut, signingOut } = usePortalSignOut();
  const hasMultipleRoles = user ? getStaffRoles(user.roles).length > 1 : false;

  const activeOpenClass = classrooms.find((c) => c.classroomState === 'OPEN');
  const waitingCount = activeOpenClass
    ? activeOpenClass.participants.filter((p) => p.admissionState === 'PENDING')
        .length
    : 0;

  const teacherNavItems = useMemo<readonly AppNavItem[]>(
    () => [
      { to: '/teacher', label: en.nav.myClasses, icon: LayoutGrid, end: true },
      activeOpenClass
        ? {
            to: `/teacher/classes/${activeOpenClass.id}/live`,
            label: en.nav.liveClass,
            icon: Radio,
            badge: waitingCount > 0 ? String(waitingCount) : undefined,
          }
        : {
            to: '/teacher/live',
            label: en.nav.liveClass,
            icon: Radio,
            disabled: true,
          },
      {
        to: '/teacher/screen-share',
        label: en.nav.screenShare,
        icon: MonitorUp,
      },
      {
        to: '/teacher/participants',
        label: en.nav.participants,
        icon: Users,
        disabled: true,
      },
      {
        to: '/teacher/restrictions',
        label: en.nav.websiteRestrictions,
        icon: Shield,
        disabled: true,
      },
      {
        to: '/teacher/history',
        label: en.nav.classHistory,
        icon: History,
        disabled: true,
      },
      {
        to: '/teacher/status',
        label: en.nav.systemStatus,
        icon: Activity,
      },
      {
        to: '/account/sessions',
        label: en.nav.staffSessions,
        icon: History,
      },
    ],
    [activeOpenClass, waitingCount],
  );

  return (
    <AppShell
      homeTo="/teacher"
      navItems={teacherNavItems}
      navLabel={en.nav.teacherLabel}
      onSignOut={handleSignOut}
      signingOut={signingOut}
      switchPortalTo={hasMultipleRoles ? '/portal' : undefined}
      user={
        user ? { name: user.fullName, roleLabel: en.roles.TCH.name } : undefined
      }
    />
  );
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
