import { Link } from 'react-router';
import { useAuth } from '@/features/auth/auth-context';
import { getDefaultPortalPath } from '@/features/auth/roles';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import { GuestShell } from '../layouts/guest-shell';

/**
 * UI01 · Local landing page (GuestLanding.dc.html).
 * Entry point for every user on the classroom network: students jump straight
 * to joining as guests, while teachers and IT staff follow "Staff sign in".
 */
export function GuestLandingPage() {
  const { user } = useAuth();

  return (
    <GuestShell maxWidthClass="max-w-[640px]">
      <section className="flex flex-col gap-3.5 pt-2 pb-1">
        <div className="self-start">
          <StatusChip label={en.landing.networkChip} tone="success" />
        </div>

        <h1 className="text-[32px] leading-[1.15] font-bold text-ink sm:text-[40px]">
          {en.landing.headline}
        </h1>

        <p className="text-[17px] leading-[1.55] text-ink-2">
          {en.landing.description}
        </p>

        <div className="mt-1 flex flex-wrap items-center gap-2.5">
          <Button
            asChild
            className="min-h-[52px] px-7 text-[17px]"
            variant="hero"
          >
            <Link to="/join">{en.landing.joinButton}</Link>
          </Button>

          <Button asChild variant="secondary">
            <Link to="/join?qr=1">{en.landing.qrButton}</Link>
          </Button>
        </div>
      </section>

      <Card aria-labelledby="good-to-know-heading">
        <CardContent className="flex flex-col gap-2.5 p-5">
          <h2
            className="text-[17px] leading-6 font-semibold text-ink"
            id="good-to-know-heading"
          >
            {en.landing.goodToKnowTitle}
          </h2>
          <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-6 text-ink-2">
            {en.landing.goodToKnowItems.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <footer className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-ink-3">
        <p>
          {en.landing.staffPrompt}{' '}
          <Link
            className="font-semibold text-indigo underline hover:text-indigo-strong"
            to="/login"
          >
            {en.landing.staffSignInLink}
          </Link>
        </p>

        {user && (
          <p>
            {en.landing.staffSignedInPrompt}{' '}
            <span className="font-semibold text-ink">{user.fullName}</span> ·{' '}
            <Link
              className="font-semibold text-indigo underline hover:text-indigo-strong"
              to={getDefaultPortalPath(user.roles)}
            >
              {en.landing.staffOpenPortalLink}
            </Link>
          </p>
        )}
      </footer>
    </GuestShell>
  );
}
