import { ArrowLeft } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { en } from '@/shared/i18n/en';
import { Card, CardContent } from '@/shared/ui';
import { detectBrowserLabel } from '../audio-capabilities';
import { ScreenCapturePreview } from '../components/screen-capture-preview';

/**
 * UI07 · Screen sharing setup (ScreenShare.dc.html) — T13.80, T13.87.
 * Standalone teacher screen capture preview + browser audio compatibility guide
 * so teachers can test real getDisplayMedia() capture and cancellation anytime.
 */
export function ScreenSharePage() {
  const detectedBrowser = useMemo(() => detectBrowserLabel(), []);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <header className="flex flex-col gap-1">
        <Link
          className="inline-flex items-center gap-1.5 self-start text-[13px] font-medium text-indigo no-underline hover:underline"
          to="/teacher"
        >
          <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={2} />
          {en.classroom.backToMyClasses}
        </Link>
        <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
          {en.classroom.screenCapture.pageEyebrow}
        </p>
        <h1 className="text-[26px] leading-[34px] font-bold text-ink">
          {en.classroom.screenCapture.pageTitle}
        </h1>
        <p className="max-w-2xl text-sm text-ink-2">
          {en.classroom.screenCapture.pageSubtitle}
        </p>
      </header>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <ScreenCapturePreview hasHeroCta showSetupOptions />

        <aside aria-labelledby="compat-heading">
          <Card>
            <CardContent className="flex flex-col gap-3">
              <h2
                className="text-base font-semibold text-ink"
                id="compat-heading"
              >
                {en.classroom.screenCapture.compatHeading}
              </h2>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-line bg-paper text-xs font-semibold text-ink-3">
                      <th className="px-2.5 py-2" scope="col">
                        {en.classroom.screenCapture.compatColumns.browser}
                      </th>
                      <th className="px-2.5 py-2" scope="col">
                        {en.classroom.screenCapture.compatColumns.screen}
                      </th>
                      <th className="px-2.5 py-2" scope="col">
                        {en.classroom.screenCapture.compatColumns.systemSound}
                      </th>
                      <th className="px-2.5 py-2" scope="col">
                        {en.classroom.screenCapture.compatColumns.tabSound}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {en.classroom.screenCapture.compatRows.map((row) => (
                      <tr
                        className="border-b border-sand last:border-b-0"
                        key={row.browser}
                      >
                        <td className="px-2.5 py-2 font-medium text-ink">
                          {row.browser}
                        </td>
                        <td className="px-2.5 py-2 text-ink-2">{row.screen}</td>
                        <td className="px-2.5 py-2 text-ink-2">
                          {row.systemSound}
                        </td>
                        <td className="px-2.5 py-2 text-ink-2">
                          {row.tabSound}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="text-xs leading-relaxed text-ink-3">
                {en.classroom.screenCapture.compatNote}
              </p>

              <p className="text-xs leading-relaxed text-ink-3">
                {en.classroom.screenCapture.detectedBrowserPrefix}{' '}
                <strong className="font-semibold text-ink">
                  {detectedBrowser}
                </strong>
                .
              </p>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
