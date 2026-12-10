import { Radio } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, SilkBand } from '@/shared/ui';

/**
 * Clean placeholder route for /join until the student join screen (UI12)
 * is integrated, so GuestLanding CTAs never lead to a 404.
 */
export function GuestJoinPage() {
  const [searchParams] = useSearchParams();
  const fromQr = searchParams.get('qr') === '1';

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SilkBand />

      <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3.5 sm:px-6">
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
          <span className="text-base font-bold text-ink">{en.brand.name}</span>
        </Link>
      </header>

      <main className="mx-auto flex w-full max-w-[480px] flex-1 flex-col justify-center px-5 py-12">
        <Card>
          <CardContent className="flex flex-col gap-4">
            <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
              {en.guestJoin.eyebrow}
            </p>
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {en.guestJoin.title}
            </h1>
            <p className="text-[15px] leading-[22px] text-ink-2">
              {fromQr ? en.guestJoin.qrNote : en.guestJoin.description}
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Button asChild variant="primary">
                <Link to="/">{en.common.backToHome}</Link>
              </Button>
              <Button asChild variant="secondary">
                <Link to="/login">{en.guestJoin.staffLink}</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
