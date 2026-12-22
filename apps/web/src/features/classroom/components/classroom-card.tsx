import type { ClassroomRecord } from '@classroomcast/shared';
import { Link } from 'react-router';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import {
  getClassStatusDisplay,
  getNetworkStatusDisplay,
  getSharingStatusDisplay,
} from '../status-helpers';

export interface ClassroomCardProps {
  classroom: ClassroomRecord;
  eyebrow?: string;
}

/**
 * Classroom card (T13.23) displaying class, sharing, and network states
 * separately (SKILL.md §4) alongside seat counts and waiting count.
 */
export function ClassroomCard({ classroom, eyebrow }: ClassroomCardProps) {
  const classStatus = getClassStatusDisplay(
    classroom.classroomState,
    classroom.mediaClosureUnresolved,
  );
  const sharingStatus = getSharingStatusDisplay(classroom.sharingState);
  const networkStatus = getNetworkStatusDisplay(classroom.networkState);

  const admittedCount = classroom.participants.filter(
    (p) => p.admissionState === 'ADMITTED',
  ).length;
  const waitingCount = classroom.participants.filter(
    (p) => p.admissionState === 'PENDING',
  ).length;

  const admissionLabel =
    classroom.admissionMode === 'MANUAL'
      ? en.classroom.admissionManualLabel
      : en.classroom.admissionAutoLabel;

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            {eyebrow && (
              <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
                {eyebrow}
              </p>
            )}
            <h2 className="text-xl leading-7 font-bold text-ink">
              {classroom.title}
            </h2>
            <p className="text-[13px] text-ink-2">
              {classroom.scopeName} · {classroom.capacity} seats ·{' '}
              {admissionLabel} ·{' '}
              {classroom.policyProfileName ?? en.classroom.noRestrictionsOption}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <StatusChip label={classStatus.label} tone={classStatus.tone} />
            <StatusChip label={sharingStatus.label} tone={sharingStatus.tone} />
            <StatusChip label={networkStatus.label} tone={networkStatus.tone} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="flex flex-col gap-0.5 rounded-[10px] bg-paper px-3.5 py-3">
            <span className="text-[22px] leading-7 font-bold text-ink">
              {admittedCount} / {classroom.capacity}
            </span>
            <span className="text-xs text-ink-2">
              {en.classroom.dashboard.inClassLabel}
            </span>
          </div>

          <div className="flex flex-col gap-0.5 rounded-[10px] bg-paper px-3.5 py-3">
            <span className="text-[22px] leading-7 font-bold text-warning">
              {waitingCount}
            </span>
            <span className="text-xs text-ink-2">
              {en.classroom.dashboard.waitingLabel}
            </span>
          </div>

          <div className="flex flex-col gap-0.5 rounded-[10px] bg-paper px-3.5 py-3">
            <span className="font-mono text-[22px] leading-7 font-bold text-ink">
              {classroom.classroomState === 'ENDED' ||
              classroom.classroomState === 'ENDING'
                ? '—'
                : classroom.joinCode || en.classroom.dashboard.joinCodeHidden}
            </span>
            <span className="text-xs text-ink-2">
              {en.classroom.dashboard.joinCodeLabel}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {classroom.classroomState === 'OPEN' && (
            <>
              <Button asChild variant="primary">
                <Link to={`/teacher/classes/${classroom.id}/live`}>
                  {en.classroom.dashboard.openLiveButton}
                </Link>
              </Button>
              <Button asChild variant="secondary">
                <Link to={`/teacher/classes/${classroom.id}`}>
                  {en.classroom.dashboard.seeJoinInfoButton}
                </Link>
              </Button>
              <Button asChild variant="secondary">
                <Link to={`/teacher/classes/${classroom.id}/participants`}>
                  {en.classroom.participants.openFromCardButton}
                </Link>
              </Button>
            </>
          )}

          {classroom.classroomState === 'CREATED' && (
            <Button asChild variant="primary">
              <Link to={`/teacher/classes/${classroom.id}`}>
                {en.classroom.dashboard.startClassButton}
              </Link>
            </Button>
          )}

          {classroom.classroomState === 'ENDING' && (
            <Button asChild variant="danger">
              <Link to={`/teacher/classes/${classroom.id}`}>
                {en.classroom.dashboard.finishClosingButton}
              </Link>
            </Button>
          )}

          {classroom.classroomState === 'ENDED' && (
            <Button asChild variant="secondary">
              <Link to={`/teacher/classes/${classroom.id}`}>
                {en.classroom.dashboard.seeSummaryButton}
              </Link>
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
