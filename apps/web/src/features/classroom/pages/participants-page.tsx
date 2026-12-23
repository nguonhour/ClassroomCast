import type {
  AdmissionState,
  MediaAccessResult,
  ParticipantAction,
  ParticipantActionErrorCode,
  ParticipantSummary,
} from '@classroomcast/shared';
import { ArrowLeft, RefreshCw, Users } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAuth } from '@/features/auth/auth-context';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Card,
  CardContent,
  Input,
  Label,
  StatusChip,
} from '@/shared/ui';
import { useClassrooms } from '../classroom-context';
import { BlockParticipantDialog } from '../components/block-participant-dialog';
import { ParticipantDetailDialog } from '../components/participant-detail-dialog';
import { ParticipantStatusIndicator } from '../components/participant-status-indicator';
import { RemoveParticipantDialog } from '../components/remove-participant-dialog';
import {
  createParticipantOperationId,
  listParticipantsApi,
  revokeParticipantMediaApi,
} from '../participant-api';
import {
  formatTime24,
  getClassStatusDisplay,
  getConnectionCategory,
  type DerivedConnectionCategory,
} from '../status-helpers';

type AdmissionFilter = 'ALL' | AdmissionState;
type ConnectionFilter = 'ALL' | Exclude<DerivedConnectionCategory, 'NONE'>;

const ADMISSION_SORT_ORDER: Record<AdmissionState, number> = {
  PENDING: 0,
  ADMITTED: 1,
  REMOVED: 2,
  REJECTED: 3,
  BLOCKED: 4,
};

function mapConflictMessage(code: ParticipantActionErrorCode): string {
  const messages: Record<string, string> = en.classroom.live.conflictMessages;
  return messages[code] ?? en.classroom.live.conflictMessages.GENERIC;
}

function revocationKeyOf(participant: ParticipantSummary): string {
  return `${participant.participantId}:${participant.removedAt ?? participant.blockedAt ?? ''}`;
}

/**
 * UI08 · Participant management (ParticipantManage.dc.html) — T16.09–T16.13.
 * Connects directly to PR #53 (`GET /api/sessions/:id/participants`,
 * `GET /api/sessions/:id/participants/:pid`, `POST .../actions` with REMOVE/BLOCK)
 * and PR #54 (`POST .../media/revoke` for safe unresolved cleanup retries).
 *
 * Schema boundary: attendance and expected-roster columns remain omitted until
 * CR-01 (`docs/database/cr-01-roster-and-attendance.md`) is approved.
 */
export function ParticipantsPage() {
  const { id: routeClassroomId } = useParams<{ id?: string }>();
  const { classrooms, loadStatus } = useClassrooms();

  const activeOpenClass = classrooms.find((c) => c.classroomState === 'OPEN');
  const resolvedClassroomId = routeClassroomId ?? activeOpenClass?.id;
  const copy = en.classroom.participants;

  if (!resolvedClassroomId) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
              {copy.chooseClassEyebrow}
            </p>
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {classrooms.length > 0
                ? copy.chooseClassTitle
                : copy.noClassesTitle}
            </h1>
            <p className="text-sm text-ink-2">
              {classrooms.length > 0
                ? copy.chooseClassBody
                : copy.noClassesBody}
            </p>
          </div>
          <Button asChild variant="secondary">
            <Link to="/teacher">{en.classroom.backToMyClasses}</Link>
          </Button>
        </header>

        {loadStatus === 'loading' ? (
          <Card aria-busy="true" role="status">
            <CardContent className="text-sm text-ink-2">
              {copy.loading}
            </CardContent>
          </Card>
        ) : classrooms.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-start gap-4 py-8">
              <span
                aria-hidden="true"
                className="inline-flex size-10 items-center justify-center rounded-lg bg-sand text-ink-2"
              >
                <Users className="size-5" strokeWidth={2} />
              </span>
              <p className="text-sm text-ink-2">{copy.noClassesBody}</p>
              <Button asChild variant="hero">
                <Link to="/teacher/classes/new">
                  {en.classroom.newClassButton}
                </Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {classrooms.map((item) => {
              const status = getClassStatusDisplay(
                item.classroomState,
                item.mediaClosureUnresolved,
              );
              return (
                <Card key={item.id}>
                  <CardContent className="flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h2 className="truncate text-[17px] leading-6 font-semibold text-ink">
                          {item.title}
                        </h2>
                        <p className="text-xs text-ink-3">{item.scopeName}</p>
                      </div>
                      <StatusChip label={status.label} tone={status.tone} />
                    </div>
                    <div>
                      <Button asChild size="sm" variant="secondary">
                        <Link to={`/teacher/classes/${item.id}/participants`}>
                          {copy.openParticipantsButton}
                        </Link>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <ParticipantsWorkspace
      classroomId={resolvedClassroomId}
      key={resolvedClassroomId}
    />
  );
}

function ParticipantsWorkspace({ classroomId }: { classroomId: string }) {
  const { subscribeRealtime } = useAuth();
  const { getClassroomById, loadClassroomById, performParticipantAction } =
    useClassrooms();

  const classroom = getClassroomById(classroomId);

  const [lookupDoneId, setLookupDoneId] = useState<string | null>(null);
  const [directoryParticipants, setDirectoryParticipants] = useState<
    ParticipantSummary[]
  >([]);
  const [directoryState, setDirectoryState] = useState<
    'loading' | 'ready' | 'forbidden' | 'not_found' | 'unauthorized' | 'error'
  >('loading');
  const [refreshing, setRefreshing] = useState(false);

  // Filters matching ParticipantManage.dc.html
  const [searchQuery, setSearchQuery] = useState('');
  const [admissionFilter, setAdmissionFilter] =
    useState<AdmissionFilter>('ALL');
  const [connectionFilter, setConnectionFilter] =
    useState<ConnectionFilter>('ALL');

  // Action state, detail modal & polite status announcements (SKILL.md §8)
  const [busyParticipantId, setBusyParticipantId] = useState<string | null>(
    null,
  );
  const [pendingRevocationIds, setPendingRevocationIds] = useState<
    Record<string, boolean>
  >({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dialogTarget, setDialogTarget] = useState<{
    kind: 'remove' | 'block';
    participant: ParticipantSummary;
  } | null>(null);
  const [detailParticipantId, setDetailParticipantId] = useState<string | null>(
    null,
  );

  const loadSeqRef = useRef(0);
  // Preserves confirmed media revocation retries (POST .../media/revoke) across
  // in-session list refreshes for the exact removal/block timestamp.
  const confirmedRevocationsRef = useRef<Set<string>>(new Set());

  const reconcileWithConfirmedRetries = useCallback(
    (items: ParticipantSummary[]): ParticipantSummary[] =>
      items.map((item) => {
        if (
          item.mediaAccess === 'UNRESOLVED' &&
          confirmedRevocationsRef.current.has(revocationKeyOf(item))
        ) {
          return {
            ...item,
            mediaAccess: 'ENDED',
            connectionState: 'DISCONNECTED',
          };
        }
        return item;
      }),
    [],
  );

  const applyDirectoryResult = useCallback(
    (dirResult: Awaited<ReturnType<typeof listParticipantsApi>>) => {
      if (dirResult.status === 'ok') {
        setDirectoryParticipants(
          reconcileWithConfirmedRetries(dirResult.participants),
        );
        setDirectoryState('ready');
        return;
      }

      if (dirResult.status === 'forbidden') {
        setDirectoryParticipants([]);
        setDirectoryState('forbidden');
        return;
      }

      if (dirResult.status === 'not_found') {
        setDirectoryParticipants([]);
        setDirectoryState('not_found');
        return;
      }

      if (dirResult.status === 'unauthorized') {
        setDirectoryState('unauthorized');
        return;
      }

      setDirectoryState('error');
    },
    [reconcileWithConfirmedRetries],
  );

  const fetchParticipants = useCallback(
    async (targetClassroomId: string) => {
      const seq = ++loadSeqRef.current;

      const [dirResult] = await Promise.all([
        listParticipantsApi(targetClassroomId),
        loadClassroomById(targetClassroomId),
      ]);
      if (loadSeqRef.current !== seq) return;
      applyDirectoryResult(dirResult);
    },
    [loadClassroomById, applyDirectoryResult],
  );

  // Initial load for this classroom
  useEffect(() => {
    let active = true;
    const seq = ++loadSeqRef.current;

    async function load() {
      const [dirResult] = await Promise.all([
        listParticipantsApi(classroomId),
        loadClassroomById(classroomId),
      ]);
      if (!active || loadSeqRef.current !== seq) return;
      applyDirectoryResult(dirResult);
      setLookupDoneId(classroomId);
    }

    void load();
    return () => {
      active = false;
    };
  }, [classroomId, loadClassroomById, applyDirectoryResult]);

  // Keep UI08 live via staff Socket.IO admission events + reconnect recovery
  useEffect(() => {
    const onNotice = (notice: { classroomSessionId: string }) => {
      if (notice.classroomSessionId === classroomId) {
        void fetchParticipants(classroomId);
      }
    };
    return subscribeRealtime({
      'session:ready': () => {
        void fetchParticipants(classroomId);
      },
      'admission:requested': onNotice,
      'admission:approved': onNotice,
      'admission:rejected': onNotice,
    });
  }, [classroomId, subscribeRealtime, fetchParticipants]);

  const sharingState = classroom?.sharingState ?? 'NOT_SHARING';

  const counts = useMemo(() => {
    let admitted = 0;
    let pending = 0;
    let rejected = 0;
    let removed = 0;
    let blocked = 0;
    for (const p of directoryParticipants) {
      if (p.admissionState === 'ADMITTED') admitted++;
      else if (p.admissionState === 'PENDING') pending++;
      else if (p.admissionState === 'REJECTED') rejected++;
      else if (p.admissionState === 'REMOVED') removed++;
      else if (p.admissionState === 'BLOCKED') blocked++;
    }
    return { admitted, pending, rejected, removed, blocked };
  }, [directoryParticipants]);

  const query = searchQuery.trim().toLowerCase();
  const filteredParticipants = directoryParticipants
    .filter((p) => {
      const name = (
        p.displayName ?? en.classroom.participants.unnamedStudent
      ).toLowerCase();
      if (query && !name.includes(query)) return false;
      if (admissionFilter !== 'ALL' && p.admissionState !== admissionFilter) {
        return false;
      }
      if (connectionFilter !== 'ALL') {
        const category = getConnectionCategory(
          p.admissionState,
          p.connectionState,
          sharingState,
          p.mediaAccess,
        );
        if (category !== connectionFilter) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const orderDiff =
        ADMISSION_SORT_ORDER[a.admissionState] -
        ADMISSION_SORT_ORDER[b.admissionState];
      if (orderDiff !== 0) return orderDiff;
      return a.requestedAt.localeCompare(b.requestedAt);
    });

  const hasUnresolvedMedia = useMemo(
    () => directoryParticipants.some((p) => p.mediaAccess === 'UNRESOLVED'),
    [directoryParticipants],
  );

  const selectedDetailParticipant = useMemo(
    () =>
      detailParticipantId
        ? (directoryParticipants.find(
            (p) => p.participantId === detailParticipantId,
          ) ?? null)
        : null,
    [directoryParticipants, detailParticipantId],
  );

  const copy = en.classroom.participants;

  async function handleManualRefresh() {
    setRefreshing(true);
    setErrorMessage(null);
    try {
      await fetchParticipants(classroomId);
    } finally {
      setRefreshing(false);
    }
  }

  const applyLocalParticipantPatch = useCallback(
    (participantId: string, patch: Partial<ParticipantSummary>) => {
      setDirectoryParticipants((prev) =>
        prev.map((item) =>
          item.participantId === participantId ? { ...item, ...patch } : item,
        ),
      );
    },
    [],
  );

  const handleDetailLoaded = useCallback(
    (loaded: ParticipantSummary) => {
      const reconciled = reconcileWithConfirmedRetries([loaded])[0];
      if (!reconciled) return;
      setDirectoryParticipants((prev) =>
        prev.map((item) =>
          item.participantId === reconciled.participantId ? reconciled : item,
        ),
      );
    },
    [reconcileWithConfirmedRetries],
  );

  async function runParticipantAction(
    participant: ParticipantSummary,
    action: ParticipantAction,
  ) {
    const displayName = participant.displayName?.trim() || copy.unnamedStudent;
    const isRemovalOrBlock = action === 'REMOVE' || action === 'BLOCK';

    setBusyParticipantId(participant.participantId);
    setErrorMessage(null);
    setStatusMessage(null);
    if (isRemovalOrBlock) {
      setPendingRevocationIds((prev) => ({
        ...prev,
        [participant.participantId]: true,
      }));
    }

    try {
      const result = await performParticipantAction(
        classroomId,
        participant.participantId,
        action,
      );

      if (result.status === 'ok') {
        const res = result.response;
        if (res.admissionState === 'ADMITTED') {
          applyLocalParticipantPatch(participant.participantId, {
            admissionState: 'ADMITTED',
            connectionState: 'CONNECTED',
            admittedAt: res.admittedAt,
          });
          setStatusMessage(
            `${displayName} ${en.classroom.live.admittedToastSuffix}`,
          );
        } else if (res.admissionState === 'REJECTED') {
          applyLocalParticipantPatch(participant.participantId, {
            admissionState: 'REJECTED',
            connectionState: 'DISCONNECTED',
            rejectedAt: res.rejectedAt,
          });
          setStatusMessage(
            `${displayName} ${en.classroom.live.rejectedToastSuffix}`,
          );
        } else if (res.admissionState === 'REMOVED') {
          applyLocalParticipantPatch(participant.participantId, {
            admissionState: 'REMOVED',
            connectionState:
              res.mediaAccess === 'UNRESOLVED'
                ? participant.connectionState
                : 'DISCONNECTED',
            removedAt: res.removedAt,
            mediaAccess: res.mediaAccess,
          });
          setStatusMessage(
            formatRemovalAnnouncement(displayName, 'REMOVED', res.mediaAccess),
          );
        } else if (res.admissionState === 'BLOCKED') {
          applyLocalParticipantPatch(participant.participantId, {
            admissionState: 'BLOCKED',
            connectionState:
              res.mediaAccess === 'UNRESOLVED'
                ? participant.connectionState
                : 'DISCONNECTED',
            blockedAt: res.blockedAt,
            mediaAccess: res.mediaAccess,
          });
          setStatusMessage(
            formatRemovalAnnouncement(displayName, 'BLOCKED', res.mediaAccess),
          );
        }
        setDialogTarget(null);
        return;
      }

      if (result.status === 'conflict') {
        setErrorMessage(mapConflictMessage(result.code));
        setDialogTarget(null);
        if (result.code === 'NOT_PENDING' || result.code === 'NOT_ALLOWED') {
          void fetchParticipants(classroomId);
        }
        return;
      }

      if (result.status === 'unauthorized') {
        setErrorMessage(en.classroom.unauthorizedNote);
      } else if (result.status === 'forbidden') {
        setErrorMessage(en.classroom.live.conflictMessages.ACCESS_DENIED);
      } else if (result.status === 'not_found') {
        setErrorMessage(en.classroom.live.conflictMessages.NOT_FOUND);
      } else {
        setErrorMessage(en.classroom.actionErrorNote);
      }
      setDialogTarget(null);
    } finally {
      setBusyParticipantId(null);
      if (isRemovalOrBlock) {
        setPendingRevocationIds((prev) => {
          const next = { ...prev };
          delete next[participant.participantId];
          return next;
        });
      }
    }
  }

  async function handleRetryCleanup(participant: ParticipantSummary) {
    const displayName = participant.displayName?.trim() || copy.unnamedStudent;

    setBusyParticipantId(participant.participantId);
    setPendingRevocationIds((prev) => ({
      ...prev,
      [participant.participantId]: true,
    }));
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const result = await revokeParticipantMediaApi({
        classroomId,
        participantId: participant.participantId,
        operationId: createParticipantOperationId(),
      });

      if (result.status === 'ok') {
        const confirmed = result.response.revocationStatus === 'CONFIRMED';
        const nextMedia: MediaAccessResult = confirmed ? 'ENDED' : 'UNRESOLVED';
        if (confirmed) {
          confirmedRevocationsRef.current.add(revocationKeyOf(participant));
        }
        applyLocalParticipantPatch(participant.participantId, {
          mediaAccess: nextMedia,
          connectionState:
            result.response.connectionState === 'DISCONNECTED'
              ? 'DISCONNECTED'
              : participant.connectionState,
        });
        setStatusMessage(
          formatRemovalAnnouncement(
            displayName,
            participant.admissionState === 'BLOCKED' ? 'BLOCKED' : 'REMOVED',
            nextMedia,
          ),
        );
        return;
      }

      if (result.status === 'unauthorized') {
        setErrorMessage(en.classroom.unauthorizedNote);
      } else if (result.status === 'forbidden') {
        setErrorMessage(en.classroom.live.conflictMessages.ACCESS_DENIED);
      } else if (result.status === 'not_found') {
        setErrorMessage(en.classroom.live.conflictMessages.NOT_FOUND);
      } else if (result.status === 'conflict') {
        setErrorMessage(en.classroom.live.conflictMessages.NOT_ALLOWED);
        void fetchParticipants(classroomId);
      } else {
        setErrorMessage(en.classroom.actionErrorNote);
      }
    } finally {
      setBusyParticipantId(null);
      setPendingRevocationIds((prev) => {
        const next = { ...prev };
        delete next[participant.participantId];
        return next;
      });
    }
  }

  const fetchingDirect = !classroom && lookupDoneId !== classroomId;

  if (fetchingDirect || (directoryState === 'loading' && !classroom)) {
    return (
      <div className="mx-auto flex max-w-6xl flex-col gap-5">
        <Card aria-busy="true" role="status">
          <CardContent className="text-sm text-ink-2">
            {copy.loading}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (directoryState === 'forbidden') {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        <Card>
          <CardContent className="flex flex-col items-start gap-3">
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {en.accessDenied.title}
            </h1>
            <p className="text-sm text-ink-2">{copy.forbiddenError}</p>
            <Button asChild variant="secondary">
              <Link to="/teacher">{en.classroom.backToMyClasses}</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!classroom || directoryState === 'not_found') {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        <Card>
          <CardContent className="flex flex-col items-start gap-3">
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {en.classroom.detail.notFoundTitle}
            </h1>
            <p className="text-sm text-ink-2">
              {en.classroom.detail.notFoundBody}
            </p>
            <Button asChild variant="secondary">
              <Link to="/teacher">{en.classroom.backToMyClasses}</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const classIsOpen = classroom.classroomState === 'OPEN';
  const canRemoveOrBlock =
    classroom.classroomState === 'OPEN' ||
    classroom.classroomState === 'CREATED';
  const classStatus = getClassStatusDisplay(
    classroom.classroomState,
    classroom.mediaClosureUnresolved,
  );
  const backTarget = classIsOpen
    ? `/teacher/classes/${classroom.id}/live`
    : `/teacher/classes/${classroom.id}`;
  const backLabel = classIsOpen ? copy.backToLive : copy.backToDetails;
  const hasFilters =
    searchQuery.trim().length > 0 ||
    admissionFilter !== 'ALL' ||
    connectionFilter !== 'ALL';

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Link
            className="inline-flex items-center gap-1.5 self-start text-[13px] font-medium text-indigo no-underline hover:underline"
            to={backTarget}
          >
            <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={2} />
            {backLabel}
          </Link>
          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {classroom.title} · {classroom.scopeName}
            {classroom.openedAt
              ? ` · started ${formatTime24(classroom.openedAt)}`
              : ''}
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {copy.title}
            </h1>
            <StatusChip label={classStatus.label} tone={classStatus.tone} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={refreshing}
            onClick={() => {
              void handleManualRefresh();
            }}
            variant="secondary"
          >
            <RefreshCw
              aria-hidden="true"
              className={refreshing ? 'size-4 animate-spin' : 'size-4'}
              strokeWidth={2}
            />
            {refreshing ? copy.refreshingButton : copy.refreshButton}
          </Button>
          <Button asChild variant="secondary">
            <Link to={backTarget}>{backLabel}</Link>
          </Button>
        </div>
      </header>

      {/* Summary stat cards (exact model counts; no CR-01 attendance counts) */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <div className="flex flex-col gap-0.5 rounded-[10px] border border-line bg-surface px-3.5 py-3">
          <strong className="text-[22px] leading-7 font-bold text-ink">
            {counts.admitted} / {classroom.capacity}
          </strong>
          <span className="text-xs text-ink-2">{copy.statInClass}</span>
        </div>
        <div className="flex flex-col gap-0.5 rounded-[10px] border border-line bg-surface px-3.5 py-3">
          <strong className="text-[22px] leading-7 font-bold text-ink">
            {counts.pending}
          </strong>
          <span className="text-xs text-ink-2">{copy.statWaiting}</span>
        </div>
        <div className="flex flex-col gap-0.5 rounded-[10px] border border-line bg-surface px-3.5 py-3">
          <strong className="text-[22px] leading-7 font-bold text-ink">
            {counts.rejected}
          </strong>
          <span className="text-xs text-ink-2">{copy.statRejected}</span>
        </div>
        <div className="flex flex-col gap-0.5 rounded-[10px] border border-line bg-surface px-3.5 py-3">
          <strong className="text-[22px] leading-7 font-bold text-ink">
            {counts.removed}
          </strong>
          <span className="text-xs text-ink-2">{copy.statRemoved}</span>
        </div>
        <div className="flex flex-col gap-0.5 rounded-[10px] border border-line bg-surface px-3.5 py-3">
          <strong className="text-[22px] leading-7 font-bold text-ink">
            {counts.blocked}
          </strong>
          <span className="text-xs text-ink-2">{copy.statBlocked}</span>
        </div>
      </div>

      {/* Filter toolbar (ParticipantManage.dc.html) */}
      <Card aria-label={copy.filtersAriaLabel} role="region">
        <CardContent className="flex flex-wrap items-end gap-3 px-4 py-3.5">
          <div className="min-w-[200px] flex-[2_1_220px]">
            <Label className="mb-1.5 block" htmlFor="participant-search">
              {copy.searchLabel}
            </Label>
            <Input
              id="participant-search"
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={copy.searchPlaceholder}
              type="search"
              value={searchQuery}
            />
          </div>

          <div className="min-w-[160px] flex-[1_1_170px]">
            <Label className="mb-1.5 block" htmlFor="participant-admission">
              {copy.admissionFilterLabel}
            </Label>
            <select
              className="min-h-[44px] w-full rounded-md border border-line bg-surface px-3 text-[15px] text-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron"
              id="participant-admission"
              onChange={(e) =>
                setAdmissionFilter(e.target.value as AdmissionFilter)
              }
              value={admissionFilter}
            >
              <option value="ALL">{copy.filterAll}</option>
              <option value="PENDING">{en.status.student.waiting}</option>
              <option value="ADMITTED">{en.status.student.inClass}</option>
              <option value="REJECTED">{en.status.student.rejected}</option>
              <option value="REMOVED">{en.status.student.removed}</option>
              <option value="BLOCKED">{en.status.student.blocked}</option>
            </select>
          </div>

          <div className="min-w-[160px] flex-[1_1_170px]">
            <Label className="mb-1.5 block" htmlFor="participant-connection">
              {copy.connectionFilterLabel}
            </Label>
            <select
              className="min-h-[44px] w-full rounded-md border border-line bg-surface px-3 text-[15px] text-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron"
              id="participant-connection"
              onChange={(e) =>
                setConnectionFilter(e.target.value as ConnectionFilter)
              }
              value={connectionFilter}
            >
              <option value="ALL">{copy.filterAny}</option>
              <option value="CONNECTED">{copy.connectionConnected}</option>
              <option value="RECONNECTING">
                {copy.connectionReconnecting}
              </option>
              <option value="DISCONNECTED">
                {copy.connectionDisconnected}
              </option>
            </select>
          </div>

          <span
            aria-live="polite"
            className="pb-2.5 text-[13px] font-medium text-ink-3"
          >
            {filteredParticipants.length} {copy.shownSuffix}
          </span>
        </CardContent>
      </Card>

      {directoryState === 'unauthorized' && (
        <div
          className="rounded-lg border border-danger/30 bg-danger-soft px-4 py-2.5 text-sm font-medium text-danger"
          role="alert"
        >
          {en.classroom.unauthorizedNote}
        </div>
      )}

      {directoryState === 'error' && (
        <div
          className="rounded-lg border border-danger/30 bg-danger-soft px-4 py-2.5 text-sm font-medium text-danger"
          role="alert"
        >
          {copy.loadError}
        </div>
      )}

      {!canRemoveOrBlock && (
        <div
          className="rounded-lg bg-sand px-4 py-2.5 text-sm text-ink-2"
          role="status"
        >
          {copy.classClosedNote}
        </div>
      )}

      {statusMessage && (
        <div
          aria-live="polite"
          className="rounded-lg border border-info/30 bg-info-soft px-4 py-2.5 text-sm text-ink"
          role="status"
        >
          {statusMessage}
        </div>
      )}

      {errorMessage && (
        <div
          className="rounded-lg border border-danger/30 bg-danger-soft px-4 py-2.5 text-sm font-medium text-danger"
          role="alert"
        >
          {errorMessage}
        </div>
      )}

      {hasUnresolvedMedia && (
        <div
          className="rounded-lg border border-danger/30 bg-danger-soft px-4 py-2.5 text-sm text-ink"
          role="status"
        >
          {copy.retrySafeHint}
        </div>
      )}

      {/* Participant table (UI08 without CR-01 attendance columns) */}
      <Card aria-label={copy.listAriaLabel} role="region">
        {directoryState === 'loading' ? (
          <CardContent
            aria-busy="true"
            className="py-8 text-center text-sm text-ink-2"
          >
            {copy.loading}
          </CardContent>
        ) : filteredParticipants.length === 0 ? (
          <CardContent className="flex flex-wrap items-center justify-center gap-2 py-8 text-center text-sm text-ink-3">
            <span>{hasFilters ? copy.emptyFiltered : copy.emptyAll}</span>
            {hasFilters && (
              <Button
                onClick={() => {
                  setSearchQuery('');
                  setAdmissionFilter('ALL');
                  setConnectionFilter('ALL');
                }}
                size="sm"
                variant="ghost"
              >
                {copy.clearFiltersButton}
              </Button>
            )}
          </CardContent>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-paper text-xs font-semibold text-ink-3">
                  <th className="px-4 py-2.5" scope="col">
                    {copy.colName}
                  </th>
                  <th className="px-4 py-2.5" scope="col">
                    {copy.colAdmission}
                  </th>
                  <th className="px-4 py-2.5" scope="col">
                    {copy.colConnection}
                  </th>
                  <th className="px-4 py-2.5" scope="col">
                    {copy.colRequested}
                  </th>
                  <th className="px-4 py-2.5" scope="col">
                    {copy.colAdmitted}
                  </th>
                  <th className="px-4 py-2.5" scope="col">
                    {copy.colVideoAccess}
                  </th>
                  <th className="px-4 py-2.5" scope="col">
                    <span className="text-xs font-semibold tracking-[0.06em] uppercase">
                      {copy.colActions}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredParticipants.map((participant) => {
                  const displayName =
                    participant.displayName?.trim() || copy.unnamedStudent;
                  const isBusy =
                    busyParticipantId === participant.participantId;
                  const isPendingRevocation = Boolean(
                    pendingRevocationIds[participant.participantId],
                  );
                  const canAdmitReject =
                    classIsOpen && participant.admissionState === 'PENDING';
                  const canRemove =
                    canRemoveOrBlock &&
                    participant.admissionState === 'ADMITTED';
                  const canBlock =
                    canRemoveOrBlock &&
                    (participant.admissionState === 'ADMITTED' ||
                      participant.admissionState === 'REMOVED' ||
                      participant.admissionState === 'REJECTED');
                  const canRetryCleanup =
                    (participant.admissionState === 'REMOVED' ||
                      participant.admissionState === 'BLOCKED') &&
                    participant.mediaAccess === 'UNRESOLVED';

                  return (
                    <tr
                      className="border-b border-sand last:border-b-0"
                      key={participant.participantId}
                    >
                      <td className="px-4 py-3 font-semibold text-ink">
                        <button
                          aria-label={`${copy.detailOpenAriaPrefix}${displayName}`}
                          className="cursor-pointer rounded text-left font-semibold text-ink underline-offset-2 hover:text-indigo hover:underline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron"
                          onClick={() =>
                            setDetailParticipantId(participant.participantId)
                          }
                          type="button"
                        >
                          {displayName}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <ParticipantStatusIndicator
                          admissionState={participant.admissionState}
                          connectionState={participant.connectionState}
                          mediaAccess={participant.mediaAccess}
                          sharingState={sharingState}
                          variant="admission"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <ParticipantStatusIndicator
                          admissionState={participant.admissionState}
                          connectionState={participant.connectionState}
                          mediaAccess={participant.mediaAccess}
                          sharingState={sharingState}
                          variant="connection"
                        />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ink-2">
                        {formatTime24(participant.requestedAt)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ink-2">
                        {participant.admittedAt
                          ? formatTime24(participant.admittedAt)
                          : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <ParticipantStatusIndicator
                          admissionState={participant.admissionState}
                          connectionState={participant.connectionState}
                          mediaAccess={participant.mediaAccess}
                          pendingRevocation={isPendingRevocation}
                          sharingState={sharingState}
                          variant="video"
                        />
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {canAdmitReject && (
                            <>
                              <Button
                                disabled={isBusy}
                                onClick={() => {
                                  void runParticipantAction(
                                    participant,
                                    'APPROVE',
                                  );
                                }}
                                size="sm"
                                variant="primary"
                              >
                                {copy.admitButton}
                              </Button>
                              <Button
                                disabled={isBusy}
                                onClick={() => {
                                  void runParticipantAction(
                                    participant,
                                    'REJECT',
                                  );
                                }}
                                size="sm"
                                variant="secondary"
                              >
                                {copy.rejectButton}
                              </Button>
                            </>
                          )}
                          {canRemove && (
                            <Button
                              disabled={isBusy}
                              onClick={() =>
                                setDialogTarget({
                                  kind: 'remove',
                                  participant,
                                })
                              }
                              size="sm"
                              variant="ghost"
                            >
                              {copy.removeButton}
                            </Button>
                          )}
                          {canBlock && (
                            <Button
                              disabled={isBusy}
                              onClick={() =>
                                setDialogTarget({
                                  kind: 'block',
                                  participant,
                                })
                              }
                              size="sm"
                              variant="ghost"
                            >
                              {copy.blockButton}
                            </Button>
                          )}
                          {canRetryCleanup && (
                            <Button
                              disabled={isBusy}
                              loading={isBusy}
                              onClick={() => {
                                void handleRetryCleanup(participant);
                              }}
                              size="sm"
                              variant="danger"
                            >
                              {isBusy
                                ? copy.retryingCleanupButton
                                : copy.retryCleanupButton}
                            </Button>
                          )}
                          {!canAdmitReject &&
                            !canRemove &&
                            !canBlock &&
                            !canRetryCleanup && (
                              <span className="text-xs text-ink-3">—</span>
                            )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Honest single-browser guest blocking note (ParticipantManage.dc.html, TODO(D03)) */}
      <Card variant="quiet">
        <CardContent className="px-4 py-3.5 text-[13px] leading-5 text-ink-2">
          <strong className="font-semibold text-ink">
            {copy.aboutBlockingTitle}.
          </strong>{' '}
          {copy.aboutBlockingBody}
        </CardContent>
      </Card>

      <RemoveParticipantDialog
        admissionMode={classroom.admissionMode}
        onConfirm={() => {
          if (dialogTarget?.kind === 'remove') {
            return runParticipantAction(dialogTarget.participant, 'REMOVE');
          }
        }}
        onOpenChange={(open) => {
          if (!open) setDialogTarget(null);
        }}
        open={dialogTarget?.kind === 'remove'}
        participantName={dialogTarget?.participant.displayName ?? null}
        submitting={
          dialogTarget?.kind === 'remove' &&
          busyParticipantId === dialogTarget.participant.participantId
        }
      />

      <BlockParticipantDialog
        onConfirm={() => {
          if (dialogTarget?.kind === 'block') {
            return runParticipantAction(dialogTarget.participant, 'BLOCK');
          }
        }}
        onOpenChange={(open) => {
          if (!open) setDialogTarget(null);
        }}
        open={dialogTarget?.kind === 'block'}
        participantName={dialogTarget?.participant.displayName ?? null}
        submitting={
          dialogTarget?.kind === 'block' &&
          busyParticipantId === dialogTarget.participant.participantId
        }
      />

      <ParticipantDetailDialog
        classroomId={classroomId}
        onOpenChange={(open) => {
          if (!open) setDetailParticipantId(null);
        }}
        onParticipantLoaded={handleDetailLoaded}
        open={Boolean(selectedDetailParticipant)}
        participant={selectedDetailParticipant}
        pendingRevocation={
          selectedDetailParticipant
            ? Boolean(
                pendingRevocationIds[selectedDetailParticipant.participantId],
              )
            : false
        }
        sharingState={sharingState}
      />
    </div>
  );
}

function formatRemovalAnnouncement(
  displayName: string,
  state: 'REMOVED' | 'BLOCKED',
  mediaAccess: MediaAccessResult,
): string {
  const copy = en.classroom.participants;
  if (state === 'REMOVED') {
    if (mediaAccess === 'ENDED') {
      return `${displayName} ${copy.removedEndedSuffix}`;
    }
    if (mediaAccess === 'UNRESOLVED') {
      return `${displayName} ${copy.removedUnresolvedSuffix}`;
    }
    return `${displayName} ${copy.removedNoneSuffix}`;
  }
  if (mediaAccess === 'ENDED') {
    return `${displayName} ${copy.blockedEndedSuffix}`;
  }
  if (mediaAccess === 'UNRESOLVED') {
    return `${displayName} ${copy.blockedUnresolvedSuffix}`;
  }
  return `${displayName} ${copy.blockedNoneSuffix}`;
}
