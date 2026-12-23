import { connectRealtime } from '@/shared/lib/realtime';
import type {
  AdmissionNotice,
  AdmissionState,
  ClassState,
} from '@classroomcast/shared';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import {
  exchangeParticipantSessionApi,
  formatGuestTime24,
  getAdmissionStatusApi,
  loadGuestJoinMetadata,
} from '../guest-api';
import { GuestOutcomeCard } from '../components/guest-outcome-card';
import { GuestShell } from '../layouts/guest-shell';

interface WaitingLocationState {
  displayName?: string;
  requestedAt?: string;
  classState?: ClassState;
}

export interface GuestWaitingPageProps {
  /** Polling interval in milliseconds while waiting; set 0 to disable auto-poll. */
  pollIntervalMs?: number;
}

/**
 * UI31 · Waiting for approval (StudentWaiting.dc.html) — T13.58, T13.59, T13.62.
 * Polls live `GET /api/sessions/:id/admission` via the `student_pending` cookie
 * and automatically exchanges for `student_session` when approved.
 */
export function GuestWaitingPage({
  pollIntervalMs = 3000,
}: GuestWaitingPageProps) {
  const { classroomId } = useParams<{ classroomId: string }>();
  const location = useLocation();
  const navigate = useNavigate();

  const navState = (location.state ?? null) as WaitingLocationState | null;
  const savedMeta = classroomId ? loadGuestJoinMetadata(classroomId) : null;

  const displayName = navState?.displayName ?? savedMeta?.displayName ?? '';
  const initialRequestedAt =
    navState?.requestedAt ?? savedMeta?.requestedAt ?? '';
  const initialClassState =
    navState?.classState ?? savedMeta?.classState ?? 'NOT_STARTED';

  const [admissionState, setAdmissionState] =
    useState<AdmissionState>('PENDING');
  const [classState, setClassState] = useState<ClassState>(initialClassState);
  const [requestedAt, setRequestedAt] = useState<string>(initialRequestedAt);
  const [checking, setChecking] = useState(false);
  const [retryingConnection, setRetryingConnection] = useState(false);
  const [missingRequest, setMissingRequest] = useState(!classroomId);
  const [sessionReady, setSessionReady] = useState(false);
  const [activationError, setActivationError] = useState(false);
  const [openingClass, setOpeningClass] = useState(false);

  // A decision may arrive while an earlier status request is still in flight.
  const requests = useRef({ latest: 0, pending: false });
  const checkStatus = useCallback(() => {
    if (!classroomId) return;
    const state = requests.current;
    const check = ++state.latest;
    state.pending = true;
    void getAdmissionStatusApi(classroomId).then((result) => {
      if (check !== state.latest) return;
      state.pending = false;
      setChecking(false);

      if (result.status === 'ok') {
        setRetryingConnection(false);
        setMissingRequest(false);
        setAdmissionState(result.data.admissionState);
        setClassState(result.data.classState);
        setRequestedAt(result.data.requestedAt);
        return;
      }

      if (
        result.status === 'credential_required' ||
        result.status === 'not_found' ||
        result.status === 'invalid_request'
      ) {
        setMissingRequest(true);
        return;
      }

      // Transient server/Wi-Fi blip: stay on waiting screen and keep retrying.
      setRetryingConnection(true);
    });
  }, [classroomId]);

  useEffect(() => {
    const state = requests.current;
    checkStatus();
    return () => {
      state.latest++;
    };
  }, [checkStatus]);

  const waiting =
    !missingRequest && admissionState === 'PENDING' && classState !== 'ENDED';
  useEffect(() => {
    if (!classroomId || !waiting) return;
    const refresh = ({ classroomSessionId }: AdmissionNotice) => {
      if (classroomSessionId === classroomId) checkStatus();
    };
    return connectRealtime(
      { kind: 'pending', classroomId },
      {
        // Recover changes missed between the initial read and connecting.
        'session:ready': () => void checkStatus(),
        'admission:approved': refresh,
        'admission:rejected': refresh,
      },
    );
  }, [classroomId, waiting, checkStatus]);

  // Keep a fallback for missed notifications and unavailable sockets.
  useEffect(() => {
    if (!waiting || checking || pollIntervalMs <= 0) return;
    const timer = window.setInterval(() => {
      if (!requests.current.pending) checkStatus();
    }, pollIntervalMs);
    return () => window.clearInterval(timer);
  }, [waiting, checking, pollIntervalMs, checkStatus]);

  // Automatically exchange pending credential for student_session once admitted.
  useEffect(() => {
    if (
      !classroomId ||
      admissionState !== 'ADMITTED' ||
      classState === 'ENDED' ||
      sessionReady
    ) {
      return;
    }
    let active = true;
    void exchangeParticipantSessionApi(classroomId).then((exchange) => {
      if (!active) return;
      if (exchange.status === 'ok') {
        setSessionReady(true);
        setActivationError(false);
      } else if (exchange.status === 'not_admitted') {
        setActivationError(true);
        checkStatus();
      } else {
        setActivationError(true);
      }
    });
    return () => {
      active = false;
    };
  }, [classroomId, admissionState, classState, sessionReady, checkStatus]);

  async function handleOpenLesson() {
    if (!classroomId) return;
    if (sessionReady) {
      void navigate(`/join/${classroomId}/class`);
      return;
    }
    setOpeningClass(true);
    const exchange = await exchangeParticipantSessionApi(classroomId);
    setOpeningClass(false);
    if (exchange.status === 'ok') {
      setSessionReady(true);
      setActivationError(false);
      void navigate(`/join/${classroomId}/class`);
      return;
    }
    if (exchange.status === 'not_admitted') {
      checkStatus();
      return;
    }
    setActivationError(true);
  }

  if (missingRequest) {
    return (
      <GuestShell>
        <Card role="status">
          <CardContent className="flex flex-col items-center gap-4 px-6 py-8 text-center">
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {en.guestWaiting.noRequestTitle}
            </h1>
            <p className="max-w-[420px] text-[15px] leading-[22px] text-ink-2">
              {en.guestWaiting.noRequestBody}
            </p>
            <Button asChild variant="hero">
              <Link to="/join">{en.guestWaiting.goToJoinButton}</Link>
            </Button>
          </CardContent>
        </Card>
      </GuestShell>
    );
  }

  if (classState === 'ENDED') {
    return (
      <GuestShell>
        <GuestOutcomeCard kind="ended" />
      </GuestShell>
    );
  }

  if (admissionState === 'REJECTED') {
    return (
      <GuestShell>
        <GuestOutcomeCard kind="rejected" />
      </GuestShell>
    );
  }

  if (admissionState === 'BLOCKED') {
    return (
      <GuestShell>
        <GuestOutcomeCard kind="blocked" />
      </GuestShell>
    );
  }

  if (admissionState === 'REMOVED') {
    return (
      <GuestShell>
        <GuestOutcomeCard kind="removed" />
      </GuestShell>
    );
  }

  if (admissionState === 'ADMITTED') {
    return (
      <GuestShell>
        <Card aria-live="polite" role="status" variant="success">
          <CardContent className="flex flex-col items-center gap-3.5 px-6 py-8 text-center">
            <StatusChip label={en.status.student.inClass} tone="success" />
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {en.guestWaiting.admittedTitle}
            </h1>
            <p className="text-[15px] leading-[22px] text-ink-2">
              {en.guestWaiting.admittedBody}
            </p>
            {activationError && (
              <div
                className="w-full rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-left text-sm text-ink"
                role="alert"
              >
                <strong className="font-semibold">
                  {en.guestWaiting.activationErrorTitle}
                </strong>{' '}
                {en.guestWaiting.activationErrorBody}
              </div>
            )}
            <Button
              className="mt-1 min-h-[48px] px-7 text-base"
              disabled={!sessionReady && !activationError}
              loading={openingClass}
              onClick={() => void handleOpenLesson()}
              variant="primary"
            >
              {openingClass
                ? en.guestWaiting.activatingButton
                : en.guestWaiting.openLessonButton}
            </Button>
          </CardContent>
        </Card>
      </GuestShell>
    );
  }

  const isNotStarted = classState === 'NOT_STARTED';

  return (
    <GuestShell maxWidthClass="max-w-[560px]">
      <Card aria-labelledby="guest-waiting-heading">
        <CardContent className="flex flex-col items-center gap-4 px-6 py-8 text-center">
          <span
            aria-hidden="true"
            className="size-14 rounded-full border-[5px] border-indigo-soft border-t-indigo motion-safe:animate-spin"
          />

          <StatusChip label={en.status.student.waiting} tone="warning" />

          <h1
            className="text-[26px] leading-[34px] font-bold text-ink"
            id="guest-waiting-heading"
          >
            {isNotStarted
              ? en.guestWaiting.notStartedTitle
              : en.guestWaiting.waitingTitle}
          </h1>

          {(displayName || requestedAt) && (
            <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1.5 text-left text-sm">
              {displayName && (
                <>
                  <dt className="text-ink-3">{en.guestWaiting.nameLabel}</dt>
                  <dd className="font-semibold text-ink">{displayName}</dd>
                </>
              )}
              {requestedAt && (
                <>
                  <dt className="text-ink-3">{en.guestWaiting.askedAtLabel}</dt>
                  <dd className="font-mono text-ink">
                    {formatGuestTime24(requestedAt)}
                  </dd>
                </>
              )}
            </dl>
          )}

          <p
            aria-live="polite"
            className="max-w-[440px] text-sm leading-relaxed text-ink-2"
            role="status"
          >
            {isNotStarted
              ? en.guestWaiting.notStartedBody
              : en.guestWaiting.waitingBody}
          </p>

          {retryingConnection && (
            <div
              className="w-full rounded-lg bg-warning-soft px-4 py-2.5 text-sm text-warning"
              role="status"
            >
              {en.guestWaiting.retryingNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <Button
              loading={checking}
              onClick={() => {
                setChecking(true);
                checkStatus();
              }}
              variant="secondary"
            >
              {!checking && (
                <RefreshCw
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={2}
                />
              )}
              {checking
                ? en.guestWaiting.checkingButton
                : en.guestWaiting.checkNowButton}
            </Button>

            <Button asChild variant="ghost">
              <Link to="/join">{en.guestWaiting.useAnotherCodeButton}</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </GuestShell>
  );
}
