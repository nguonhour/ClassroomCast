import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { StaffSessionRecord } from '@classroomcast/shared';
import { Link } from 'react-router';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  SilkBand,
} from '@/shared/ui';
import {
  subscribeToStaffAuthSignals,
  type StaffAuthSignal,
} from '../auth-coordination';
import { useAuth } from '../auth-context';
import { listStaffSessions, revokeStaffSession } from '../staff-session-api';
import { getDefaultPortalPath } from '../roles';

function formatDate(value: string): string {
  return new Date(value).toLocaleString();
}

function statusLabel(status: StaffSessionRecord['status']): string {
  switch (status) {
    case 'active':
      return en.sessionManagement.active;
    case 'expired':
      return en.sessionManagement.expired;
    case 'revoked':
      return en.sessionManagement.revoked;
  }
}

export function SessionManagementPage() {
  const { user } = useAuth();
  const [sessions, setSessions] = useState<StaffSessionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [revokeFailed, setRevokeFailed] = useState(false);
  const [selected, setSelected] = useState<StaffSessionRecord | null>(null);
  const [revoking, setRevoking] = useState(false);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    const result = await listStaffSessions();
    setLoading(false);
    setLoadFailed(result.status !== 'ok');
    if (result.status === 'ok') setSessions(result.sessions);
  }, []);

  useEffect(() => {
    let active = true;
    void listStaffSessions().then((result) => {
      if (!active) return;
      setLoading(false);
      setLoadFailed(result.status !== 'ok');
      if (result.status === 'ok') setSessions(result.sessions);
    });
    const onSignal = (signal: StaffAuthSignal) => {
      if (signal === 'sessions-updated') void loadSessions();
    };
    const unsubscribe = subscribeToStaffAuthSignals(onSignal);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadSessions]);

  async function confirmRevoke() {
    if (!selected) return;
    setRevoking(true);
    setRevokeFailed(false);
    const result = await revokeStaffSession(selected.id);
    setRevoking(false);
    if (result.status === 'ok') {
      setSelected(null);
      await loadSessions();
      return;
    }
    if (result.status === 'not_found') {
      setSelected(null);
      await loadSessions();
      return;
    }
    setRevokeFailed(true);
    if (result.status === 'current') {
      setSelected(null);
      await loadSessions();
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SilkBand />
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-5 py-10">
        <Link
          className="inline-flex items-center gap-1 text-sm font-semibold text-indigo no-underline hover:underline"
          to={getDefaultPortalPath(user?.roles ?? [])}
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          {en.sessionManagement.backToWorkspace}
        </Link>
        <header className="flex flex-col gap-1">
          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {en.sessionManagement.eyebrow}
          </p>
          <h1 className="text-[26px] leading-[34px] font-bold text-ink">
            {en.sessionManagement.title}
          </h1>
          <p className="max-w-3xl text-sm leading-relaxed text-ink-2">
            {en.sessionManagement.description}
          </p>
        </header>

        {loadFailed && (
          <Card role="alert" variant="alert">
            <CardContent className="flex flex-col items-start gap-3">
              <p>{en.sessionManagement.loadFailure}</p>
              <Button onClick={() => void loadSessions()} size="sm">
                {en.common.tryAgain}
              </Button>
            </CardContent>
          </Card>
        )}
        {revokeFailed && (
          <p className="text-sm text-danger" role="alert">
            {en.sessionManagement.revokeFailure}
          </p>
        )}
        {loading ? (
          <p aria-live="polite" role="status">
            {en.sessionManagement.loading}
          </p>
        ) : !loadFailed && sessions.length === 0 ? (
          <p>{en.sessionManagement.empty}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {sessions.map((session) => (
              <li key={session.id}>
                <Card>
                  <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-semibold text-ink">
                          {session.isCurrent
                            ? en.sessionManagement.current
                            : statusLabel(session.status)}
                        </h2>
                        <span className="rounded-pill bg-sand px-2 py-1 text-xs font-medium text-ink-2">
                          {statusLabel(session.status)}
                        </span>
                      </div>
                      <dl className="grid gap-x-6 gap-y-1 text-sm text-ink-2 sm:grid-cols-2">
                        <div>
                          <dt className="inline font-semibold">
                            {en.sessionManagement.created}:{' '}
                          </dt>
                          <dd className="inline">
                            {formatDate(session.createdAt)}
                          </dd>
                        </div>
                        <div>
                          <dt className="inline font-semibold">
                            {en.sessionManagement.lastActivity}:{' '}
                          </dt>
                          <dd className="inline">
                            {session.lastUsedAt
                              ? formatDate(session.lastUsedAt)
                              : en.sessionManagement.noActivity}
                          </dd>
                        </div>
                        <div>
                          <dt className="inline font-semibold">
                            {en.sessionManagement.expires}:{' '}
                          </dt>
                          <dd className="inline">
                            {formatDate(session.expiresAt)}
                          </dd>
                        </div>
                      </dl>
                    </div>
                    {session.status === 'active' && !session.isCurrent && (
                      <Button
                        onClick={() => setSelected(session)}
                        size="sm"
                        variant="danger"
                      >
                        {en.sessionManagement.revoke}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-ink-3">
          {en.sessionManagement.devicePrivacy}
        </p>
      </main>

      <Dialog
        onOpenChange={(open) => {
          if (!open && !revoking) setSelected(null);
        }}
        open={selected !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{en.sessionManagement.revokeTitle}</DialogTitle>
            <DialogDescription>
              {en.sessionManagement.revokeBody}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              disabled={revoking}
              onClick={() => setSelected(null)}
              variant="secondary"
            >
              {en.common.cancel}
            </Button>
            <Button
              loading={revoking}
              onClick={() => void confirmRevoke()}
              variant="dangerSolid"
            >
              {en.sessionManagement.confirmRevoke}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
