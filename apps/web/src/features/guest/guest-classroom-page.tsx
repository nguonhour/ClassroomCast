import { connectRealtime } from '@/shared/lib/realtime';
import type { AdmissionState, ClassState } from '@classroomcast/shared';
import { Monitor } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { en } from '@/shared/i18n/en';
import { Button, Card, CardContent, StatusChip } from '@/shared/ui';
import {
  exchangeParticipantSessionApi,
  getAdmissionStatusApi,
  loadGuestJoinMetadata,
} from './guest-api';
import { GuestOutcomeCard } from './guest-outcome-card';
import { GuestShell } from './guest-shell';

type GuardStatus =
  | { kind: 'checking' }
  | { kind: 'admitted' }
  | { kind: 'outcome'; admissionState: AdmissionState; classState: ClassState }
  | { kind: 'missing' }
  | { kind: 'unavailable' };

/**
 * UI13 · Admitted student classroom shell (StudentViewer.dc.html).
 * Strictly verifies `ADMITTED` + `OPEN` state from `GET /api/sessions/:id/admission`
 * before displaying classroom content (T13.59), leaving the silk band off per SKILL.md §5.
 */
export function GuestClassroomPage() {
  const { classroomId } = useParams<{ classroomId: string }>();
  const navigate = useNavigate();
  const savedMeta = classroomId ? loadGuestJoinMetadata(classroomId) : null;

  const [guard, setGuard] = useState<GuardStatus>(
    classroomId ? { kind: 'checking' } : { kind: 'missing' },
  );

  useEffect(() => {
    if (!classroomId) return;
    let active = true;
    let disconnect: (() => void) | undefined;

    async function verify() {
      const status = await getAdmissionStatusApi(classroomId!);
      if (!active) return;

      if (
        status.status === 'credential_required' ||
        status.status === 'not_found' ||
        status.status === 'invalid_request'
      ) {
        setGuard({ kind: 'missing' });
        return;
      }

      if (status.status === 'unavailable') {
        setGuard({ kind: 'unavailable' });
        return;
      }

      const { admissionState, classState } = status.data;
      if (
        classState === 'ENDED' ||
        classState === 'NOT_STARTED' ||
        admissionState !== 'ADMITTED'
      ) {
        if (
          classState !== 'ENDED' &&
          (admissionState === 'PENDING' || classState === 'NOT_STARTED')
        ) {
          void navigate(`/join/${classroomId}/waiting`, { replace: true });
          return;
        }
        setGuard({ kind: 'outcome', admissionState, classState });
        return;
      }

      // Ensure the admitted browser has an active student_session cookie.
      const exchange = await exchangeParticipantSessionApi(classroomId!);
      if (!active) return;
      if (exchange.status === 'ok') {
        disconnect?.();
        disconnect = connectRealtime(
          { kind: 'guest', classroomId: classroomId! },
          {
            'session:expired': () => {
              if (active) void verify();
            },
          },
        );
        setGuard({ kind: 'admitted' });
      } else if (exchange.status === 'not_admitted') {
        const refreshed = await getAdmissionStatusApi(classroomId!);
        if (!active) return;
        if (refreshed.status === 'ok') {
          if (
            refreshed.data.admissionState === 'PENDING' &&
            refreshed.data.classState !== 'ENDED'
          ) {
            void navigate(`/join/${classroomId}/waiting`, { replace: true });
            return;
          }
          setGuard({
            kind: 'outcome',
            admissionState: refreshed.data.admissionState,
            classState: refreshed.data.classState,
          });
        } else {
          setGuard({
            kind: 'outcome',
            admissionState: 'REJECTED',
            classState,
          });
        }
      } else if (
        exchange.status === 'credential_required' ||
        exchange.status === 'not_found'
      ) {
        setGuard({ kind: 'missing' });
      } else {
        setGuard({ kind: 'unavailable' });
      }
    }

    void verify();
    return () => {
      active = false;
      disconnect?.();
    };
  }, [classroomId, navigate]);

  if (guard.kind === 'checking') {
    return (
      <GuestShell hideSilkBand>
        <Card aria-busy="true" role="status">
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <span
              aria-hidden="true"
              className="size-10 rounded-full border-4 border-indigo-soft border-t-indigo motion-safe:animate-spin"
            />
            <p className="text-sm text-ink-2">
              {en.guestWaiting.checkingStatus}
            </p>
          </CardContent>
        </Card>
      </GuestShell>
    );
  }

  if (guard.kind === 'missing') {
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

  if (guard.kind === 'unavailable') {
    return (
      <GuestShell>
        <Card role="alert" variant="alert">
          <CardContent className="flex flex-col items-center gap-3 px-6 py-8 text-center">
            <h1 className="text-xl font-bold text-ink">
              {en.guestJoin.unavailableTitle}
            </h1>
            <p className="text-sm leading-relaxed text-ink-2">
              {en.guestJoin.unavailableBody}
            </p>
            <Button
              onClick={() => window.location.reload()}
              variant="secondary"
            >
              {en.common.tryAgain}
            </Button>
          </CardContent>
        </Card>
      </GuestShell>
    );
  }

  if (guard.kind === 'outcome') {
    const outcomeKind =
      guard.classState === 'ENDED'
        ? 'ended'
        : guard.admissionState === 'BLOCKED'
          ? 'blocked'
          : guard.admissionState === 'REMOVED'
            ? 'removed'
            : 'rejected';
    return (
      <GuestShell>
        <GuestOutcomeCard kind={outcomeKind} />
      </GuestShell>
    );
  }

  return (
    <GuestShell hideSilkBand maxWidthClass="max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <StatusChip label={en.status.student.inClass} tone="success" />
          <h1 className="text-[22px] leading-7 font-bold text-ink">
            {en.guestClass.heading}
            {savedMeta?.displayName ? ` · ${savedMeta.displayName}` : ''}
          </h1>
        </div>

        <Button asChild variant="secondary">
          <Link to="/">{en.guestClass.leaveButton}</Link>
        </Button>
      </div>

      {/* Dark #0D1117 student stage ready for the LiveKit stream subscriber (T13.82/T13.83) */}
      <div
        aria-live="polite"
        className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-[14px] bg-stage px-6 text-center text-stage-ink"
        role="status"
      >
        <Monitor
          aria-hidden="true"
          className="size-10 opacity-75"
          strokeWidth={2}
        />
        <p className="text-lg font-semibold text-white">
          {en.guestClass.waitingForScreenTitle}
        </p>
        <p className="max-w-md text-sm leading-relaxed text-stage-ink">
          {en.guestClass.waitingForScreenBody}
        </p>
      </div>

      <p className="text-xs text-ink-3">{en.guestClass.sessionNote}</p>
    </GuestShell>
  );
}
