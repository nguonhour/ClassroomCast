import {
  Activity,
  ClipboardCheck,
  History,
  LayoutGrid,
  MonitorUp,
  Radio,
  Shield,
  Users,
} from 'lucide-react';
import { useMemo } from 'react';
import { Outlet } from 'react-router';
import { useAuth } from '@/features/auth/auth-context';
import { usePortalSignOut } from '@/features/auth/layouts/role-layouts';
import { getStaffRoles } from '@/features/auth/roles';
import { en } from '@/shared/i18n/en';
import { AppShell, type AppNavItem } from '@/shared/layout/app-shell';
import { ClassroomProvider, useClassrooms } from '../classroom-context';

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
        to: activeOpenClass
          ? `/teacher/classes/${activeOpenClass.id}/participants`
          : '/teacher/participants',
        label: en.nav.participants,
        icon: Users,
      },
      {
        to: activeOpenClass
          ? `/teacher/classes/${activeOpenClass.id}/attendance`
          : '/teacher/attendance',
        label: en.nav.attendance,
        icon: ClipboardCheck,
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
