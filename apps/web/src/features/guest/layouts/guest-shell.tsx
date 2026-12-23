import { Radio } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Outlet } from 'react-router';
import { en } from '@/shared/i18n/en';
import { SilkBand } from '@/shared/ui';

function getLocalHostLabel(): string {
  if (typeof window !== 'undefined' && window.location.host) {
    return window.location.host;
  }
  return en.brand.localHostFallback;
}

export interface GuestShellProps {
  children?: ReactNode;
  /** Leave silk band off the student viewer per SKILL.md §5. */
  hideSilkBand?: boolean;
  /** Wider container option for the classroom stage. */
  maxWidthClass?: string;
}

/**
 * Shared sticky top bar + centered student layout (UI01, UI12, UI13, UI31, UI35/36).
 * No sidebar, works cleanly down to 390px phone screens.
 */
export function GuestShell({
  children,
  hideSilkBand = false,
  maxWidthClass = 'max-w-[520px]',
}: GuestShellProps) {
  const hostLabel = getLocalHostLabel();

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-indigo"
        href="#main-content"
      >
        {en.common.skipToContent}
      </a>

      <div className="sticky top-0 z-30">
        {!hideSilkBand && <SilkBand />}

        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3.5 sm:px-6">
          <Link
            className="flex items-center gap-2.5 text-ink no-underline"
            to="/"
          >
            <span
              aria-hidden="true"
              className="inline-flex size-[30px] shrink-0 items-center justify-center rounded-md bg-indigo text-white"
            >
              <Radio className="size-[17px]" strokeWidth={2} />
            </span>
            <span className="text-base font-bold text-ink">
              {en.brand.name}
            </span>
          </Link>

          <span className="font-mono text-xs text-ink-3">{hostLabel}</span>
        </header>
      </div>

      <main
        className={`mx-auto flex w-full ${maxWidthClass} flex-1 flex-col gap-5 px-5 pt-8 pb-20 sm:pt-10`}
        id="main-content"
      >
        {children ?? <Outlet />}
      </main>
    </div>
  );
}
