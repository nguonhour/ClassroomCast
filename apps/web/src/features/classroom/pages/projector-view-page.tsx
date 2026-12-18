import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { en } from '@/shared/i18n/en';
import { Button, StatusChip } from '@/shared/ui';
import { useClassrooms } from '../classroom-context';
import {
  buildJoinUrl,
  buildShortJoinHost,
} from '../components/join-code-panel';
import { getClassStatusDisplay } from '../status-helpers';

/**
 * UI05b · Projector view (TeacherProjector.dc.html) — T13.31, T13.32.
 * High-contrast dark indigo screen sized to be readable from the back row.
 */
export function ProjectorViewPage() {
  const { id } = useParams<{ id: string }>();
  const { getClassroomById, loadClassroomById, rotateJoinCode } =
    useClassrooms();
  const [lookupDoneId, setLookupDoneId] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);

  const classroom = id ? getClassroomById(id) : undefined;
  const fetchingDirect = Boolean(id && !classroom && lookupDoneId !== id);

  useEffect(() => {
    if (!id || classroom) return;
    let active = true;
    void loadClassroomById(id).finally(() => {
      if (active) setLookupDoneId(id);
    });
    return () => {
      active = false;
    };
  }, [id, classroom, loadClassroomById]);

  if (fetchingDirect) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-indigo-strong p-8 text-white">
        <p className="text-lg text-indigo-soft">{en.common.loading}</p>
      </main>
    );
  }

  if (!classroom) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-indigo-strong p-8 text-white">
        <h1 className="text-3xl font-bold">
          {en.classroom.detail.notFoundTitle}
        </h1>
        <Button asChild variant="secondary">
          <Link to="/teacher">{en.classroom.backToMyClasses}</Link>
        </Button>
      </main>
    );
  }

  const classStatus = getClassStatusDisplay(
    classroom.classroomState,
    classroom.mediaClosureUnresolved,
  );
  const joinUrl = buildJoinUrl(classroom.joinCode);
  const shortHost = buildShortJoinHost();
  const networkName = classroom.wifiSsid || classroom.scopeName;
  const admittedCount = classroom.participants.filter(
    (p) => p.admissionState === 'ADMITTED',
  ).length;
  const waitingCount = classroom.participants.filter(
    (p) => p.admissionState === 'PENDING',
  ).length;
  const seatsLeft = Math.max(0, classroom.capacity - admittedCount);
  const isClosed =
    classroom.classroomState === 'ENDED' ||
    classroom.classroomState === 'ENDING';

  return (
    <main
      aria-label="Projector view"
      className="flex min-h-screen flex-col gap-7 bg-indigo-strong px-6 py-8 text-white sm:px-14 sm:py-10"
    >
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <p className="text-lg font-semibold text-saffron-light">
            {en.classroom.projector.eyebrow}
          </p>
          <h1 className="text-3xl leading-tight font-bold sm:text-[44px]">
            {classroom.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <StatusChip label={classStatus.label} tone={classStatus.tone} />
          <Button
            asChild
            className="border-white/40 bg-transparent text-white hover:bg-white/10"
            variant="secondary"
          >
            <Link to={`/teacher/classes/${classroom.id}`}>
              {en.classroom.projector.exitButton}
            </Link>
          </Button>
        </div>
      </header>

      {isClosed && (
        <div
          className="rounded-lg border-2 border-saffron bg-warning/30 px-5 py-4 text-lg font-semibold text-white"
          role="status"
        >
          {classroom.classroomState === 'ENDING'
            ? en.classroom.projector.closingBanner
            : en.classroom.projector.closedBanner}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-10">
        <div
          aria-label={`QR code that opens ${joinUrl}`}
          className="rounded-xl bg-surface p-5"
          role="img"
        >
          <QRCodeSVG
            bgColor="#FFFFFF"
            fgColor="#1B1F33"
            level="M"
            size={280}
            value={joinUrl}
          />
        </div>

        <ol className="flex flex-1 basis-[340px] flex-col gap-6">
          <li>
            <p className="text-base text-indigo-soft">
              {en.classroom.projector.stepWifi}
            </p>
            <p className="font-mono text-2xl font-bold sm:text-3xl">
              {networkName}
            </p>
          </li>

          <li>
            <p className="text-base text-indigo-soft">
              {en.classroom.projector.stepScan}
            </p>
            <p className="font-mono text-2xl font-bold sm:text-3xl">
              {shortHost}
            </p>
          </li>

          <li>
            <p className="text-base text-indigo-soft">
              {en.classroom.projector.stepCode}
            </p>
            {classroom.joinCode ? (
              <p className="font-mono text-6xl leading-none font-bold tracking-[0.06em] text-saffron-light sm:text-[96px]">
                {classroom.joinCode}
              </p>
            ) : (
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <p className="text-xl font-semibold text-saffron-light">
                  {en.classroom.detail.codeUnavailable}
                </p>
                {!isClosed && (
                  <Button
                    loading={rotating}
                    onClick={async () => {
                      setRotating(true);
                      await rotateJoinCode(classroom.id);
                      setRotating(false);
                    }}
                    size="sm"
                    variant="hero"
                  >
                    {en.classroom.detail.replaceCodeButton}
                  </Button>
                )}
              </div>
            )}
          </li>

          <li className="text-base text-indigo-soft">
            {en.classroom.projector.guestHint}
          </li>
        </ol>
      </div>

      <div aria-live="polite" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1 rounded-lg bg-white/10 px-5 py-4">
          <strong className="text-4xl leading-none font-bold">
            {admittedCount} / {classroom.capacity}
          </strong>
          <span className="text-base text-indigo-soft">
            {en.classroom.projector.statInClass}
          </span>
        </div>

        <div className="flex flex-col gap-1 rounded-lg bg-white/10 px-5 py-4">
          <strong className="text-4xl leading-none font-bold">
            {waitingCount}
          </strong>
          <span className="text-base text-indigo-soft">
            {en.classroom.projector.statWaiting}
          </span>
        </div>

        <div className="flex flex-col gap-1 rounded-lg bg-white/10 px-5 py-4">
          <strong className="text-4xl leading-none font-bold">
            {seatsLeft}
          </strong>
          <span className="text-base text-indigo-soft">
            {en.classroom.projector.statSeatsLeft}
          </span>
        </div>
      </div>

      <p className="text-sm text-indigo-soft">
        {en.classroom.projector.offlineFooterPrefix}{' '}
        <span className="font-mono">{networkName}</span>{' '}
        {en.classroom.projector.offlineFooterSuffix}
      </p>
    </main>
  );
}
