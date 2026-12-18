import {
  ArrowLeftRight,
  LogOut,
  Menu,
  Radio,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { en } from '@/shared/i18n/en';
import { cn } from '@/shared/lib/utils';
import { Button, SilkBand } from '@/shared/ui';

export interface AppNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  badge?: string;
  /** Render as a non-interactive placeholder until the screen is built. */
  disabled?: boolean;
  end?: boolean;
}

export interface AppShellUser {
  name: string;
  roleLabel: string;
}

export interface AppShellPortalBadge {
  code: string;
  label: string;
  tone: 'indigo' | 'warning' | 'info';
}

export interface AppShellProps {
  navItems: readonly AppNavItem[];
  navLabel?: string;
  homeTo?: string;
  portalBadge?: AppShellPortalBadge;
  user?: AppShellUser;
  switchPortalTo?: string;
  onSignOut?: () => void;
  signingOut?: boolean;
  children?: ReactNode;
}

const PORTAL_BADGE_TONES: Record<AppShellPortalBadge['tone'], string> = {
  indigo: 'bg-indigo text-white',
  warning: 'bg-warning text-white',
  info: 'bg-info text-white',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getLocalHostLabel(): string {
  if (typeof window !== 'undefined' && window.location.host) {
    return window.location.host;
  }
  return en.brand.localHostFallback;
}

/**
 * Shared staff layout matching TeacherHome.dc.html, SysHome.dc.html,
 * AdminEnforcement.dc.html, and Components.dc.html:
 * - 6px decorative silk band across the top
 * - 248px sidebar on desktop; collapses to a top bar + menu button below 768px
 * - Fluid main content area with 40px horizontal padding on desktop
 */
export function AppShell({
  navItems,
  navLabel = en.nav.teacherLabel,
  homeTo = '/',
  portalBadge,
  user,
  switchPortalTo,
  onSignOut,
  signingOut = false,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const hostLabel = getLocalHostLabel();
  const displayUser = user ?? {
    name: en.nav.guestName,
    roleLabel: en.nav.guestRole,
  };

  function closeMobileMenu() {
    setMobileMenuOpen(false);
  }

  function renderNavLinks(onNavigate?: () => void) {
    return (
      <ul className="flex flex-col gap-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          if (item.disabled) {
            return (
              <li key={item.to}>
                <span
                  aria-disabled="true"
                  className="flex min-h-[44px] cursor-default items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-ink-3"
                >
                  <Icon
                    aria-hidden="true"
                    className="size-[18px] shrink-0"
                    strokeWidth={2}
                  />
                  <span className="flex-1 truncate">{item.label}</span>
                  {item.badge && (
                    <span className="rounded-pill bg-sand px-2 py-0.5 text-xs font-semibold text-ink-3">
                      {item.badge}
                    </span>
                  )}
                </span>
              </li>
            );
          }

          return (
            <li key={item.to}>
              <NavLink
                className={({ isActive }) =>
                  cn(
                    'flex min-h-[44px] items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-ink-2 no-underline transition-colors hover:bg-sand hover:text-ink',
                    isActive && 'bg-indigo-soft font-semibold text-indigo',
                  )
                }
                end={item.end}
                onClick={onNavigate}
                to={item.to}
              >
                <Icon
                  aria-hidden="true"
                  className="size-[18px] shrink-0"
                  strokeWidth={2}
                />
                <span className="flex-1 truncate">{item.label}</span>
                {item.badge && (
                  <span className="rounded-pill bg-indigo-soft px-2 py-0.5 text-xs font-semibold text-indigo">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-indigo"
        href="#main-content"
      >
        {en.common.skipToContent}
      </a>

      <div className="sticky top-0 z-30">
        <SilkBand />

        {/* Responsive mobile top bar under 768px (Components.dc.html) */}
        <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2.5 md:hidden">
          <Link
            className="flex min-h-[44px] items-center gap-2.5 text-ink no-underline"
            onClick={closeMobileMenu}
            to={homeTo}
          >
            <span
              aria-hidden="true"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-indigo text-white"
            >
              <Radio className="size-[18px]" strokeWidth={2} />
            </span>
            <span className="text-base font-bold text-ink">
              {en.brand.name}
            </span>
          </Link>

          <Button
            aria-controls="mobile-nav-drawer"
            aria-expanded={mobileMenuOpen}
            onClick={() => setMobileMenuOpen((open) => !open)}
            size="sm"
            variant="secondary"
          >
            {mobileMenuOpen ? (
              <>
                <X aria-hidden="true" className="size-4" strokeWidth={2} />
                {en.common.closeMenu}
              </>
            ) : (
              <>
                <Menu aria-hidden="true" className="size-4" strokeWidth={2} />
                {en.common.menu}
              </>
            )}
          </Button>
        </header>

        {mobileMenuOpen && (
          <nav
            aria-label={navLabel}
            className="max-h-[calc(100dvh-70px)] overflow-y-auto border-b border-line bg-surface px-4 py-3 md:hidden"
            id="mobile-nav-drawer"
          >
            {renderNavLinks(closeMobileMenu)}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-sand pt-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-indigo-soft text-[13px] font-bold text-indigo"
                >
                  {getInitials(displayUser.name)}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-ink">
                    {displayUser.name}
                  </p>
                  <p className="truncate text-xs text-ink-3">
                    {displayUser.roleLabel}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {switchPortalTo && (
                  <Button asChild size="sm" variant="secondary">
                    <Link onClick={closeMobileMenu} to={switchPortalTo}>
                      {en.nav.switchPortal}
                    </Link>
                  </Button>
                )}

                {onSignOut && (
                  <Button
                    loading={signingOut}
                    onClick={() => {
                      closeMobileMenu();
                      onSignOut();
                    }}
                    size="sm"
                    variant="ghost"
                  >
                    {!signingOut && (
                      <LogOut
                        aria-hidden="true"
                        className="size-4"
                        strokeWidth={2}
                      />
                    )}
                    {signingOut ? en.nav.signingOut : en.nav.signOut}
                  </Button>
                )}
              </div>
            </div>
          </nav>
        )}
      </div>

      <div className="flex min-w-0 flex-1">
        {/* Desktop 248px sidebar */}
        <aside className="hidden w-[248px] shrink-0 flex-col border-r border-line bg-surface px-3 py-5 md:sticky md:top-[6px] md:flex md:h-[calc(100vh-6px)] md:overflow-y-auto">
          <div className="px-3 pb-4">
            <Link
              className="flex items-center gap-2.5 text-ink no-underline"
              to={homeTo}
            >
              <span
                aria-hidden="true"
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-indigo text-white"
              >
                <Radio className="size-[18px]" strokeWidth={2} />
              </span>
              <span className="text-base font-bold text-ink">
                {en.brand.name}
              </span>
            </Link>

            {portalBadge ? (
              <div className="mt-2 flex items-center gap-2">
                <span
                  className={cn(
                    'rounded-[5px] px-1.5 py-0.5 font-mono text-xs font-bold',
                    PORTAL_BADGE_TONES[portalBadge.tone],
                  )}
                >
                  {portalBadge.code}
                </span>
                <span className="truncate text-xs text-ink-2">
                  {portalBadge.label}
                </span>
              </div>
            ) : (
              <p className="mt-1 truncate font-mono text-xs text-ink-3">
                {hostLabel}
              </p>
            )}
          </div>

          <nav aria-label={navLabel} className="flex-1">
            {renderNavLinks()}
          </nav>

          <div className="mt-4 flex flex-col gap-1 border-t border-sand pt-3">
            <div className="flex items-center gap-2.5 px-3 py-1.5">
              <span
                aria-hidden="true"
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-indigo-soft text-[13px] font-bold text-indigo"
              >
                {getInitials(displayUser.name)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold text-ink">
                  {displayUser.name}
                </p>
                <p className="truncate text-xs text-ink-3">
                  {displayUser.roleLabel}
                </p>
              </div>
            </div>

            {switchPortalTo && (
              <Link
                className="flex min-h-[44px] items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-ink-2 no-underline transition-colors hover:bg-sand hover:text-ink"
                to={switchPortalTo}
              >
                <ArrowLeftRight
                  aria-hidden="true"
                  className="size-[18px] shrink-0"
                  strokeWidth={2}
                />
                {en.nav.switchPortal}
              </Link>
            )}

            {onSignOut && (
              <button
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium text-ink-2 transition-colors hover:bg-sand hover:text-ink disabled:cursor-not-allowed disabled:text-ink-3"
                disabled={signingOut}
                onClick={onSignOut}
                type="button"
              >
                <LogOut
                  aria-hidden="true"
                  className="size-[18px] shrink-0"
                  strokeWidth={2}
                />
                {signingOut ? en.nav.signingOut : en.nav.signOut}
              </button>
            )}
          </div>
        </aside>

        {/* Fluid main content area: 40px horizontal padding on desktop (SKILL.md §5) */}
        <main
          className="min-w-0 flex-1 px-4 py-6 sm:px-6 md:px-10 md:py-7"
          id="main-content"
        >
          {children ?? <Outlet />}
        </main>
      </div>
    </div>
  );
}
