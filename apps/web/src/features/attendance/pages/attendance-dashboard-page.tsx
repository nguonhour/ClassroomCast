import type {
  AttendanceResponse,
  AttendanceStatus,
  CorrectedAttendanceStatus,
  StudentAttendance,
} from '@classroomcast/shared';
import {
  ArrowLeft,
  ClipboardCheck,
  RefreshCw,
  Upload,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAuth } from '@/features/auth/auth-context';
import { useClassrooms } from '@/features/classroom/classroom-context';
import { getClassStatusDisplay } from '@/features/classroom/status-helpers';
import { en } from '@/shared/i18n/en';
import { cn } from '@/shared/lib/utils';
import {
  Button,
  Card,
  CardContent,
  Input,
  Label,
  StatusChip,
} from '@/shared/ui';
import {
  correctAttendanceApi,
  finaliseAttendanceApi,
  getAttendanceApi,
  matchAttendanceApi,
  undoAttendanceCorrectionApi,
} from '../attendance-api';
import {
  computeAttendanceSummary,
  formatAttendanceTime,
  getAttendanceStatusDisplay,
} from '../attendance-helpers';
import { AttendanceCorrectionDialog } from '../components/attendance-correction-dialog';
import { AttendanceSummaryCards } from '../components/attendance-summary-cards';
import { FinaliseAttendanceDialog } from '../components/finalise-attendance-dialog';

type AttendanceFilterTab = 'ALL' | AttendanceStatus | 'CORRECTED';

/**
 * UI09 · Attendance dashboard (AttendanceDash.dc.html) — T16.33, T16.34, T16.35.
 * Connects to `GET /api/sessions/:id/attendance`, `POST .../finalise`,
 * `POST .../:entryId/match`, `PUT/DELETE .../:entryId/correction`, and subscribes
 * to realtime `attendance:changed` Socket.IO notices (`T16.36`).
 */
export function AttendanceDashboardPage() {
  const { id: routeClassroomId } = useParams<{ id?: string }>();
  const { classrooms, loadStatus } = useClassrooms();

  const activeOpenClass = classrooms.find((c) => c.classroomState === 'OPEN');
  const resolvedClassroomId =
    routeClassroomId ?? activeOpenClass?.id ?? classrooms[0]?.id;
  const copy = en.attendance.dashboard;

  if (!resolvedClassroomId) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
              {copy.eyebrow}
            </p>
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {copy.title}
            </h1>
            <p className="text-sm text-ink-2">
              {loadStatus === 'loading'
                ? en.common.loading
                : copy.noClassesBody}
            </p>
          </div>
          <Button asChild variant="hero">
            <Link to="/teacher/classes/new">{copy.createClassButton}</Link>
          </Button>
        </header>
      </div>
    );
  }

  return (
    <AttendanceDashboardContent
      classroomId={resolvedClassroomId}
      key={resolvedClassroomId}
    />
  );
}

function AttendanceDashboardContent({ classroomId }: { classroomId: string }) {
  const { subscribeRealtime } = useAuth();
  const { classrooms, getClassroomById } = useClassrooms();
  const classroom = getClassroomById(classroomId);
  const copy = en.attendance.dashboard;

  const [attendance, setAttendance] = useState<AttendanceResponse | null>(null);
  const [loadState, setLoadState] = useState<
    'loading' | 'ready' | 'forbidden' | 'not_found' | 'error'
  >('loading');
  const [refreshing, setRefreshing] = useState(false);

  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<AttendanceFilterTab>('ALL');

  const [matchSelections, setMatchSelections] = useState<
    Record<string, string>
  >({});
  const [matchingGuestId, setMatchingGuestId] = useState<string | null>(null);

  const [correctionTarget, setCorrectionTarget] =
    useState<StudentAttendance | null>(null);
  const [correctionSaving, setCorrectionSaving] = useState(false);
  const [correctionError, setCorrectionError] = useState<string | null>(null);

  const [finaliseOpen, setFinaliseOpen] = useState(false);
  const [finalising, setFinalising] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const fetchAttendance = useCallback(
    async (mode: 'initial' | 'refresh') => {
      if (mode === 'initial') setLoadState('loading');
      else setRefreshing(true);

      const res = await getAttendanceApi(classroomId);
      setRefreshing(false);

      if (res.status === 'ok') {
        setAttendance(res.attendance);
        setLoadState('ready');
        return;
      }
      if (res.status === 'forbidden') setLoadState('forbidden');
      else if (res.status === 'not_found') setLoadState('not_found');
      else setLoadState('error');
    },
    [classroomId],
  );

  useEffect(() => {
    let active = true;
    void getAttendanceApi(classroomId).then((res) => {
      if (!active) return;
      if (res.status === 'ok') {
        setAttendance(res.attendance);
        setLoadState('ready');
      } else if (res.status === 'forbidden') {
        setLoadState('forbidden');
      } else if (res.status === 'not_found') {
        setLoadState('not_found');
      } else {
        setLoadState('error');
      }
    });
    return () => {
      active = false;
    };
  }, [classroomId]);

  useEffect(() => {
    return subscribeRealtime({
      'attendance:changed': (event) => {
        if (event.classroomSessionId === classroomId) {
          void fetchAttendance('refresh');
        }
      },
      'session:ready': () => {
        void fetchAttendance('refresh');
      },
    });
  }, [classroomId, fetchAttendance, subscribeRealtime]);

  const summary = useMemo(
    () => (attendance ? computeAttendanceSummary(attendance) : null),
    [attendance],
  );

  const finalised = Boolean(attendance?.finalisedAt);
  const isEnded = attendance?.classState === 'ENDED';
  const canFinalise = Boolean(
    attendance &&
    attendance.classState === 'ENDED' &&
    !attendance.finalisedAt &&
    attendance.openedAt,
  );

  const unmatchedRosterOptions = useMemo(() => {
    if (!attendance) return [];
    return attendance.students.filter((s) => !s.participantId);
  }, [attendance]);

  const filteredStudents = useMemo(() => {
    if (!attendance) return [];
    const q = search.trim().toLowerCase();
    return attendance.students.filter((student) => {
      if (filterTab === 'CORRECTED' && !student.correction) return false;
      if (
        filterTab !== 'ALL' &&
        filterTab !== 'CORRECTED' &&
        student.status !== filterTab
      ) {
        return false;
      }
      if (!q) return true;
      return (
        student.name.toLowerCase().includes(q) ||
        (student.studentReference?.toLowerCase().includes(q) ?? false) ||
        (student.joinedAs?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [attendance, filterTab, search]);

  async function handleMatch(participantId: string) {
    const entryId = matchSelections[participantId];
    if (!entryId) return;
    setActionError(null);
    setNotice(null);
    setMatchingGuestId(participantId);

    const res = await matchAttendanceApi(classroomId, entryId, participantId);
    setMatchingGuestId(null);

    if (res.status === 'ok') {
      setNotice(`${res.student.name} ${copy.matchedNoticeSuffix}`);
      setMatchSelections((prev) => {
        const next = { ...prev };
        delete next[participantId];
        return next;
      });
      await fetchAttendance('refresh');
      return;
    }

    if (res.code === 'ALREADY_MATCHED') {
      setActionError(copy.errors.alreadyMatched);
    } else if (res.code === 'NOT_ADMITTED') {
      setActionError(copy.errors.notAdmitted);
    } else {
      setActionError(res.message ?? copy.errors.genericAction);
    }
  }

  async function handleSaveCorrection(
    entryId: string,
    status: CorrectedAttendanceStatus,
    reason: string,
  ) {
    setCorrectionError(null);
    setActionError(null);
    setNotice(null);
    setCorrectionSaving(true);

    const res = await correctAttendanceApi(classroomId, entryId, {
      status,
      reason,
    });
    setCorrectionSaving(false);

    if (res.status === 'ok') {
      setAttendance((prev) =>
        prev
          ? {
              ...prev,
              students: prev.students.map((s) =>
                s.rosterEntryId === entryId ? res.student : s,
              ),
            }
          : prev,
      );
      setCorrectionTarget(null);
      setNotice(
        `${res.student.name} ${en.attendance.correction.savedNoticeMiddle} ${getAttendanceStatusDisplay(res.student.status).label}.`,
      );
      return;
    }

    if (res.code === 'STATUS_UNCHANGED') {
      setCorrectionError(en.attendance.correction.statusUnchangedError);
    } else {
      setCorrectionError(
        res.message ?? en.attendance.correction.saveErrorFallback,
      );
    }
  }

  async function handleUndoCorrection(entryId: string) {
    setCorrectionError(null);
    setActionError(null);
    setNotice(null);
    setCorrectionSaving(true);

    const res = await undoAttendanceCorrectionApi(classroomId, entryId);
    setCorrectionSaving(false);

    if (res.status === 'ok') {
      setAttendance((prev) =>
        prev
          ? {
              ...prev,
              students: prev.students.map((s) =>
                s.rosterEntryId === entryId ? res.student : s,
              ),
            }
          : prev,
      );
      setCorrectionTarget(null);
      setNotice(
        `${res.student.name} ${en.attendance.correction.undoneNoticeMiddle} ${getAttendanceStatusDisplay(res.student.status).label}.`,
      );
      return;
    }

    setCorrectionError(
      res.message ?? en.attendance.correction.saveErrorFallback,
    );
  }

  async function handleConfirmFinalise() {
    setActionError(null);
    setNotice(null);
    setFinalising(true);

    const res = await finaliseAttendanceApi(classroomId);
    setFinalising(false);

    if (res.status === 'ok') {
      setAttendance(res.attendance);
      setFinaliseOpen(false);
      setNotice(copy.finalisedNotice);
      return;
    }

    setFinaliseOpen(false);
    if (res.code === 'CLASS_NOT_ENDED') {
      setActionError(copy.errors.classNotEnded);
    } else if (res.code === 'CLASS_CANCELLED') {
      setActionError(copy.errors.classCancelled);
    } else {
      setActionError(res.message ?? copy.errors.genericAction);
    }
  }

  const classStatusChip = classroom
    ? getClassStatusDisplay(classroom.classroomState)
    : attendance?.classState === 'OPEN'
      ? { label: en.status.class.open, tone: 'success' as const }
      : attendance?.classState === 'ENDED'
        ? { label: en.status.class.ended, tone: 'neutral' as const }
        : { label: en.status.class.created, tone: 'neutral' as const };

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            <Link
              className="inline-flex items-center gap-1 text-indigo normal-case hover:text-indigo-strong"
              to={`/teacher/classes/${classroomId}`}
            >
              <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
              {classroom?.title ?? copy.backToClass}
            </Link>
            {attendance?.openedAt ? (
              <span className="font-mono normal-case">
                · {copy.startedPrefix}{' '}
                {formatAttendanceTime(attendance.openedAt)}
              </span>
            ) : null}
          </div>

          <h1 className="text-[26px] leading-[34px] font-bold text-ink">
            {copy.title}
          </h1>

          <div className="flex flex-wrap items-center gap-2">
            {attendance ? (
              <StatusChip
                label={
                  finalised
                    ? `${copy.finalisedChipPrefix} ${formatAttendanceTime(attendance.finalisedAt)}`
                    : copy.liveChip
                }
                tone={finalised ? 'success' : 'info'}
              />
            ) : null}
            <StatusChip
              label={classStatusChip.label}
              tone={classStatusChip.tone}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            disabled={refreshing || loadState === 'loading'}
            onClick={() => void fetchAttendance('refresh')}
            type="button"
            variant="secondary"
          >
            <RefreshCw
              aria-hidden="true"
              className={cn('h-4 w-4', refreshing && 'animate-spin')}
            />
            {copy.refreshButton}
          </Button>
          <Button asChild variant="secondary">
            <Link to={`/teacher/classes/${classroomId}/roster`}>
              <Users aria-hidden="true" className="h-4 w-4" />
              {copy.expectedStudentsButton}
            </Link>
          </Button>
          <Button
            disabled={!canFinalise}
            onClick={() => setFinaliseOpen(true)}
            type="button"
            variant="hero"
          >
            <ClipboardCheck aria-hidden="true" className="h-4 w-4" />
            {copy.finaliseButton}
          </Button>
        </div>
      </header>

      {/* Class switcher when teacher has multiple classes */}
      {classrooms.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
          <span className="font-semibold text-ink">
            {copy.switchClassLabel}
          </span>
          {classrooms.map((item) => (
            <Link
              className={cn(
                'rounded-pill border px-3 py-1 font-medium transition-colors',
                item.id === classroomId
                  ? 'border-indigo bg-indigo-soft text-indigo'
                  : 'border-line bg-surface text-ink-2 hover:bg-sand',
              )}
              key={item.id}
              to={`/teacher/classes/${item.id}/attendance`}
            >
              {item.title}
            </Link>
          ))}
        </div>
      ) : null}

      {attendance && !canFinalise ? (
        <p className="text-xs text-ink-3">
          {finalised
            ? copy.finalisedHint
            : !attendance.openedAt
              ? copy.notStartedFinaliseHint
              : copy.openClassFinaliseHint}
        </p>
      ) : null}

      {notice ? (
        <div
          className="rounded-[10px] border border-success/30 bg-success-soft px-4 py-3 text-sm font-semibold text-success"
          role="status"
        >
          {notice}
        </div>
      ) : null}

      {actionError ? (
        <div
          className="rounded-[10px] border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-semibold text-danger"
          role="alert"
        >
          {actionError}
        </div>
      ) : null}

      {loadState === 'loading' ? (
        <Card>
          <CardContent className="text-sm text-ink-2">
            {copy.loading}
          </CardContent>
        </Card>
      ) : null}

      {loadState === 'forbidden' ? (
        <Card variant="alert">
          <CardContent
            className="text-sm font-semibold text-danger"
            role="alert"
          >
            {copy.errors.forbidden}
          </CardContent>
        </Card>
      ) : null}

      {loadState === 'not_found' ? (
        <Card variant="alert">
          <CardContent
            className="text-sm font-semibold text-danger"
            role="alert"
          >
            {copy.errors.notFound}
          </CardContent>
        </Card>
      ) : null}

      {loadState === 'error' ? (
        <Card variant="alert">
          <CardContent
            className="text-sm font-semibold text-danger"
            role="alert"
          >
            {copy.errors.loadFailed}
          </CardContent>
        </Card>
      ) : null}

      {loadState === 'ready' && attendance && summary ? (
        <>
          <AttendanceSummaryCards finalised={finalised} summary={summary} />

          {/* Attendance rule notice */}
          <div className="rounded-[12px] border border-info/25 bg-info-soft px-4 py-3 text-xs leading-relaxed text-ink">
            <strong>{copy.ruleHeading}</strong>{' '}
            {attendance.onTimeUntil ? (
              <>
                {copy.ruleWithTimePrefix}{' '}
                <span className="font-mono font-semibold">
                  {formatAttendanceTime(attendance.onTimeUntil)}
                </span>{' '}
                {copy.ruleWithTimeSuffix}
              </>
            ) : (
              copy.ruleBeforeStart
            )}
          </div>

          {/* Waiting students banner */}
          {summary.waiting > 0 && !isEnded ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-ink">
              <p className="min-w-[240px] flex-1">
                <strong>
                  {summary.waiting} {copy.waitingBannerHeadingSuffix}
                </strong>{' '}
                {copy.waitingBannerBody}
              </p>
              <Button asChild size="sm" variant="secondary">
                <Link to={`/teacher/classes/${classroomId}/participants`}>
                  {copy.reviewRequestsButton}
                </Link>
              </Button>
            </div>
          ) : null}

          {/* Unmatched admitted guests panel */}
          {attendance.unmatched.length > 0 ? (
            <Card>
              <CardContent className="flex flex-col gap-3">
                <div>
                  <h2 className="text-[17px] leading-6 font-semibold text-ink">
                    {copy.unmatchedTitle}
                  </h2>
                  <p className="mt-0.5 text-xs text-ink-2">
                    {copy.unmatchedSubtitle}
                  </p>
                </div>

                <div className="flex flex-col gap-2">
                  {attendance.unmatched.map((guest) => {
                    const selectedEntryId =
                      matchSelections[guest.participantId] ?? '';
                    const isMatching = matchingGuestId === guest.participantId;
                    return (
                      <div
                        className="flex flex-wrap items-center gap-3 rounded-[10px] bg-paper px-3.5 py-2.5"
                        key={guest.participantId}
                      >
                        <div className="min-w-[180px] flex-1">
                          <strong className="text-sm text-ink">
                            “{guest.displayName ?? copy.unnamedGuest}”
                          </strong>
                          {guest.studentReference ? (
                            <span className="ml-2 font-mono text-xs text-ink-2">
                              {guest.studentReference}
                            </span>
                          ) : null}
                          <span className="ml-2 text-xs text-ink-3">
                            {copy.askedAtPrefix}{' '}
                            <span className="font-mono">
                              {formatAttendanceTime(guest.requestedAt)}
                            </span>
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Label
                            className="text-xs font-medium text-ink-2"
                            htmlFor={`match-${guest.participantId}`}
                          >
                            {copy.matchToLabel}
                          </Label>
                          <select
                            className="min-h-[38px] max-w-[220px] rounded-[8px] border border-line bg-surface px-2.5 text-sm text-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron"
                            disabled={
                              isMatching || unmatchedRosterOptions.length === 0
                            }
                            id={`match-${guest.participantId}`}
                            onChange={(e) =>
                              setMatchSelections((prev) => ({
                                ...prev,
                                [guest.participantId]: e.target.value,
                              }))
                            }
                            value={selectedEntryId}
                          >
                            <option value="">{copy.chooseStudentOption}</option>
                            {unmatchedRosterOptions.map((option) => (
                              <option
                                key={option.rosterEntryId}
                                value={option.rosterEntryId}
                              >
                                {option.name}
                                {option.studentReference
                                  ? ` (${option.studentReference})`
                                  : ''}
                              </option>
                            ))}
                          </select>
                          <Button
                            disabled={!selectedEntryId || isMatching}
                            onClick={() =>
                              void handleMatch(guest.participantId)
                            }
                            size="sm"
                            type="button"
                            variant="primary"
                          >
                            {isMatching
                              ? copy.matchingButton
                              : copy.matchButton}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          ) : null}

          {/* Empty roster CTA */}
          {attendance.students.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-start gap-3 py-6">
                <h2 className="text-[17px] leading-6 font-semibold text-ink">
                  {copy.emptyRosterTitle}
                </h2>
                <p className="max-w-xl text-sm text-ink-2">
                  {copy.emptyRosterBody}
                </p>
                <div className="flex flex-wrap gap-2.5">
                  <Button asChild variant="primary">
                    <Link to={`/teacher/classes/${classroomId}/roster`}>
                      <Users aria-hidden="true" className="h-4 w-4" />
                      {copy.addStudentsButton}
                    </Link>
                  </Button>
                  <Button asChild variant="secondary">
                    <Link to={`/teacher/classes/${classroomId}/roster/import`}>
                      <Upload aria-hidden="true" className="h-4 w-4" />
                      {copy.importCsvButton}
                    </Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* Search & filter bar */}
              <Card>
                <CardContent className="flex flex-wrap items-end gap-3 py-3.5">
                  <div className="min-w-[220px] flex-1">
                    <Label htmlFor="attendance-search">
                      {copy.searchLabel}
                    </Label>
                    <Input
                      id="attendance-search"
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder={copy.searchPlaceholder}
                      type="search"
                      value={search}
                    />
                  </div>
                  <div
                    aria-label={copy.filterAriaLabel}
                    className="flex flex-wrap gap-1.5"
                    role="group"
                  >
                    {(
                      [
                        ['ALL', `${copy.tabs.all} ${summary.expected}`],
                        ['PRESENT', `${copy.tabs.present} ${summary.present}`],
                        ['LATE', `${copy.tabs.late} ${summary.late}`],
                        [
                          finalised ? 'ABSENT' : 'PENDING',
                          finalised
                            ? `${copy.tabs.absent} ${summary.absent}`
                            : `${copy.tabs.pending} ${summary.pending}`,
                        ],
                        [
                          'CORRECTED',
                          `${copy.tabs.corrected} ${summary.corrected}`,
                        ],
                      ] as const
                    ).map(([key, label]) => (
                      <Button
                        aria-pressed={filterTab === key}
                        key={key}
                        onClick={() => setFilterTab(key)}
                        size="sm"
                        type="button"
                        variant={filterTab === key ? 'primary' : 'secondary'}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                </CardContent>
              </Card>

              {/* Attendance table (T16.33) */}
              <Card className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-line bg-paper text-xs font-semibold text-ink-3">
                        <th className="px-4 py-2.5" scope="col">
                          {copy.columns.student}
                        </th>
                        <th className="px-4 py-2.5" scope="col">
                          {copy.columns.reference}
                        </th>
                        <th className="px-4 py-2.5" scope="col">
                          {copy.columns.firstRequest}
                        </th>
                        <th className="px-4 py-2.5" scope="col">
                          {copy.columns.status}
                        </th>
                        <th className="px-4 py-2.5" scope="col">
                          {copy.columns.note}
                        </th>
                        <th className="px-4 py-2.5 text-right" scope="col">
                          {copy.columns.action}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredStudents.map((student) => {
                        const statusDisplay = getAttendanceStatusDisplay(
                          student.status,
                        );
                        const autoDisplay = getAttendanceStatusDisplay(
                          student.automaticStatus,
                        );
                        const noteParts: string[] = [];
                        if (student.correction) {
                          noteParts.push(
                            `${copy.correctedFromPrefix} ${autoDisplay.label}: “${student.correction.reason}”`,
                          );
                        } else if (student.waiting) {
                          noteParts.push(copy.waitingNote);
                        } else if (
                          student.joinedAs &&
                          student.joinedAs.trim().toLowerCase() !==
                            student.name.trim().toLowerCase()
                        ) {
                          noteParts.push(
                            `${copy.joinedAsPrefix} “${student.joinedAs}”`,
                          );
                        }

                        return (
                          <tr
                            className="border-b border-sand last:border-b-0"
                            key={student.rosterEntryId}
                          >
                            <td className="px-4 py-3 font-semibold text-ink">
                              {student.name}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-ink-2">
                              {student.studentReference ?? '—'}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-ink">
                              {formatAttendanceTime(student.firstRequestedAt)}
                            </td>
                            <td className="px-4 py-3">
                              <StatusChip
                                label={statusDisplay.label}
                                tone={statusDisplay.tone}
                              />
                            </td>
                            <td className="max-w-[280px] px-4 py-3 text-xs text-ink-2">
                              {noteParts.join(' · ') || '—'}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <Button
                                onClick={() => {
                                  setCorrectionError(null);
                                  setCorrectionTarget(student);
                                }}
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                {copy.correctButton}
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {filteredStudents.length === 0 ? (
                  <p className="p-6 text-center text-sm text-ink-3">
                    {copy.noMatches}
                  </p>
                ) : null}
              </Card>
            </>
          )}
        </>
      ) : null}

      <AttendanceCorrectionDialog
        errorMessage={correctionError}
        onClose={() => {
          setCorrectionError(null);
          setCorrectionTarget(null);
        }}
        onSave={handleSaveCorrection}
        onTimeUntil={attendance?.onTimeUntil ?? null}
        onUndo={handleUndoCorrection}
        openedAt={attendance?.openedAt ?? null}
        student={correctionTarget}
        submitting={correctionSaving}
      />

      <FinaliseAttendanceDialog
        onClose={() => setFinaliseOpen(false)}
        onConfirm={handleConfirmFinalise}
        open={finaliseOpen}
        pendingCount={summary?.pending ?? 0}
        submitting={finalising}
      />
    </div>
  );
}
