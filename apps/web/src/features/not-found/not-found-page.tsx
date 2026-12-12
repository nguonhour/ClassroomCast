import { Link } from 'react-router';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, SilkBand } from '@/shared/ui';

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SilkBand />
      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-5 py-10">
        <Card>
          <CardContent className="flex flex-col items-start gap-4">
            <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
              {en.notFound.eyebrow}
            </p>
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {en.notFound.title}
            </h1>
            <p className="text-[15px] leading-[22px] text-ink-2">
              {en.notFound.description}
            </p>
            <Button asChild variant="primary">
              <Link to="/">{en.notFound.returnHome}</Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
