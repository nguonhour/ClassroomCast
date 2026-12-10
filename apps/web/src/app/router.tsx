import {
  Activity,
  History,
  LayoutGrid,
  Radio,
  Shield,
  Users,
} from 'lucide-react';
import { Route, Routes } from 'react-router';
import { NotFoundPage } from '@/features/not-found/not-found-page';
import { SystemStatusPage } from '@/features/system-status/system-status-page';
import { en } from '@/shared/i18n/en';
import { AppShell, type AppNavItem } from '@/shared/layout/app-shell';

const STAFF_NAV_ITEMS: readonly AppNavItem[] = [
  {
    to: '/',
    label: en.nav.systemStatus,
    icon: Activity,
    end: true,
  },
  {
    to: '/classes',
    label: en.nav.myClasses,
    icon: LayoutGrid,
    badge: en.nav.comingSoonBadge,
    disabled: true,
  },
  {
    to: '/live',
    label: en.nav.liveClass,
    icon: Radio,
    badge: en.nav.comingSoonBadge,
    disabled: true,
  },
  {
    to: '/participants',
    label: en.nav.participants,
    icon: Users,
    badge: en.nav.comingSoonBadge,
    disabled: true,
  },
  {
    to: '/restrictions',
    label: en.nav.websiteRestrictions,
    icon: Shield,
    badge: en.nav.comingSoonBadge,
    disabled: true,
  },
  {
    to: '/history',
    label: en.nav.classHistory,
    icon: History,
    badge: en.nav.comingSoonBadge,
    disabled: true,
  },
];

function StaffLayout() {
  return <AppShell navItems={STAFF_NAV_ITEMS} />;
}

export function AppRouter() {
  return (
    <Routes>
      <Route element={<StaffLayout />}>
        <Route element={<SystemStatusPage />} index />
        <Route element={<NotFoundPage />} path="*" />
      </Route>
    </Routes>
  );
}
