import type { ClassroomRecord } from '@classroomcast/shared';
import { Link } from 'react-router';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import {
  formatTime24,
  getClassStatusDisplay,
  getNetworkStatusDisplay,
} from '../status-helpers';

export interface ClassroomListProps {
  classrooms: readonly ClassroomRecord[];
  loading: boolean;
}

/**
 * Teacher classroom list (T13.22) with loading skeleton, empty state, and
 * responsive horizontal-scroll table matching TeacherHome.dc.html.
 */
export function ClassroomList({ classrooms, loading }: ClassroomListProps) {
  if (loading) {
    return (
      <Card aria-busy="true">
        <CardContent className="flex flex-col gap-3">
          <div className="h-4 w-48 rounded bg-sand" />
          <div className="h-3 w-full rounded bg-sand" />
          <div className="h-3 w-5/6 rounded bg-sand" />
        </CardContent>
      </Card>
    );
  }

  if (classrooms.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
          <p className="text-base font-semibold text-ink">
            {en.classroom.noClassesTitle}
          </p>
          <p className="text-sm text-ink-2">{en.classroom.noClassesBody}</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-line bg-paper text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            <th className="px-4 py-3" scope="col">
              {en.classroom.dashboard.tableHeaders.title}
            </th>
            <th className="px-4 py-3" scope="col">
              {en.classroom.dashboard.tableHeaders.kit}
            </th>
            <th className="px-4 py-3" scope="col">
              {en.classroom.dashboard.tableHeaders.seats}
            </th>
            <th className="px-4 py-3" scope="col">
              {en.classroom.dashboard.tableHeaders.admission}
            </th>
            <th className="px-4 py-3" scope="col">
              {en.classroom.dashboard.tableHeaders.status}
            </th>
            <th className="px-4 py-3" scope="col">
              {en.classroom.dashboard.tableHeaders.action}
            </th>
          </tr>
        </thead>
        <tbody>
          {classrooms.map((classroom) => {
            const classStatus = getClassStatusDisplay(
              classroom.classroomState,
              classroom.mediaClosureUnresolved,
            );
            const networkStatus = getNetworkStatusDisplay(
              classroom.networkState,
            );
            const admittedCount = classroom.participants.filter(
              (p) => p.admissionState === 'ADMITTED',
            ).length;
            const actionTo =
              classroom.classroomState === 'OPEN'
                ? `/teacher/classes/${classroom.id}/live`
                : `/teacher/classes/${classroom.id}`;
            const actionLabel =
              classroom.classroomState === 'OPEN'
                ? en.classroom.dashboard.openLiveButton
                : classroom.classroomState === 'CREATED'
                  ? en.classroom.dashboard.seeJoinInfoButton
                  : classroom.classroomState === 'ENDING'
                    ? en.classroom.dashboard.finishClosingShortButton
                    : en.classroom.dashboard.seeSummaryButton;

            return (
              <tr
                className="border-b border-sand last:border-b-0"
                key={classroom.id}
              >
                <td className="px-4 py-3 align-top">
                  <div className="font-semibold text-ink">
                    {classroom.title}
                  </div>
                  <div className="mt-0.5 text-xs text-ink-3">
                    {classroom.openedAt
                      ? `Opened ${formatTime24(classroom.openedAt)}`
                      : `Created ${formatTime24(classroom.createdAt)}`}{' '}
                    ·{' '}
                    {classroom.policyProfileName ??
                      en.classroom.noRestrictionsOption}
                  </div>
                </td>
                <td className="px-4 py-3 align-top text-ink-2">
                  {classroom.scopeName}
                </td>
                <td className="px-4 py-3 align-top font-mono text-[13px] text-ink">
                  {admittedCount}/{classroom.capacity}
                </td>
                <td className="px-4 py-3 align-top text-ink-2">
                  {classroom.admissionMode === 'MANUAL'
                    ? en.classroom.admissionManualLabel
                    : en.classroom.admissionAutoLabel}
                </td>
                <td className="px-4 py-3 align-top">
                  <div className="flex flex-wrap gap-1.5">
                    <StatusChip
                      label={classStatus.label}
                      tone={classStatus.tone}
                    />
                    <StatusChip
                      label={networkStatus.label}
                      tone={networkStatus.tone}
                    />
                  </div>
                </td>
                <td className="px-4 py-3 align-top whitespace-nowrap">
                  <Button asChild size="sm" variant="secondary">
                    <Link to={actionTo}>{actionLabel}</Link>
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}
