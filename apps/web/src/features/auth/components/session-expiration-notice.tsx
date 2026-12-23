import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { en } from '@/shared/i18n/en';
import { Button } from '@/shared/ui';
import { getEstimatedStaffServerTime } from '@/shared/lib/api-client';
import { useAuth } from '../auth-context';

const SESSION_WARNING_MS = 5 * 60 * 1000;

function formatRemaining(milliseconds: number): string {
  const totalSeconds = Math.ceil(milliseconds / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function SessionExpirationNotice() {
  const { metadata, user, logoutPending } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!metadata || !user || logoutPending) return;

    let warningTimer: number | undefined;
    let countdown: number | undefined;
    const updateNow = () => {
      const currentTime = Date.now();
      setNow(currentTime);
      if (
        Date.parse(metadata.sessionExpiresAt) -
          getEstimatedStaffServerTime(metadata, currentTime) <=
          SESSION_WARNING_MS &&
        countdown === undefined
      ) {
        if (warningTimer !== undefined) window.clearTimeout(warningTimer);
        countdown = window.setInterval(() => setNow(Date.now()), 1000);
      }
    };
    const remaining =
      Date.parse(metadata.sessionExpiresAt) -
      getEstimatedStaffServerTime(metadata, Date.now());
    if (remaining <= SESSION_WARNING_MS) {
      countdown = window.setInterval(() => setNow(Date.now()), 1000);
    } else {
      warningTimer = window.setTimeout(
        updateNow,
        remaining - SESSION_WARNING_MS,
      );
    }
    document.addEventListener('visibilitychange', updateNow);
    window.addEventListener('focus', updateNow);
    window.addEventListener('online', updateNow);
    window.addEventListener('pageshow', updateNow);

    return () => {
      if (warningTimer !== undefined) window.clearTimeout(warningTimer);
      if (countdown !== undefined) window.clearInterval(countdown);
      document.removeEventListener('visibilitychange', updateNow);
      window.removeEventListener('focus', updateNow);
      window.removeEventListener('online', updateNow);
      window.removeEventListener('pageshow', updateNow);
    };
  }, [metadata, user, logoutPending]);

  const remaining =
    metadata && user && !logoutPending
      ? Date.parse(metadata.sessionExpiresAt) -
        getEstimatedStaffServerTime(metadata, now)
      : null;
  if (remaining === null || remaining <= 0 || remaining > SESSION_WARNING_MS) {
    return null;
  }

  return (
    <section
      aria-label={en.sessionWarning.title}
      className="fixed inset-x-3 top-3 z-40 mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 rounded-lg border border-warning bg-surface px-4 py-3 shadow-dialog sm:inset-x-6"
      role="region"
    >
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-ink">{en.sessionWarning.title}</p>
        <p className="text-sm text-ink-2">
          {en.sessionWarning.remaining.replace(
            '{duration}',
            formatRemaining(remaining),
          )}{' '}
          {en.sessionWarning.body}
        </p>
      </div>
      <Button
        onClick={() =>
          void navigate('/login', {
            state: { from: location, reauthenticate: true },
          })
        }
        size="sm"
        variant="secondary"
      >
        {en.sessionWarning.reauthenticate}
      </Button>
    </section>
  );
}
