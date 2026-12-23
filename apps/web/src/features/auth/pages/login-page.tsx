import { Check, Radio } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router';
import { en } from '@/shared/i18n/en';
import { Button, Card, Input, Label, SilkBand } from '@/shared/ui';
import { useAuth } from '../auth-context';
import { canAccessPath, getDefaultPortalPath } from '../roles';

interface LoginLocationState {
  from?: { pathname?: string; search?: string; hash?: string };
  expired?: boolean;
  reauthenticate?: boolean;
}

type SubmitError = 'invalid' | 'rate_limited' | 'unavailable' | null;

function getLocalHostLabel(): string {
  if (typeof window !== 'undefined' && window.location.host) {
    return window.location.host;
  }
  return en.brand.localHostFallback;
}

/**
 * UI02 · Staff sign in (TeacherSignIn.dc.html).
 * Connects to POST /api/auth/login with validation, show/hide password,
 * and all prototype failure states (expired session, wrong credentials,
 * and unreachable local server).
 */
export function LoginPage() {
  const {
    state,
    status,
    user,
    sessionExpired,
    login,
    logout,
    refreshSession,
    clearSessionExpired,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [triedSubmit, setTriedSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<SubmitError>(null);
  const [retryAfterSeconds, setRetryAfterSeconds] = useState<number | null>(
    null,
  );
  const [retryingLogout, setRetryingLogout] = useState(false);

  const locationState = (location.state as LoginLocationState | null) ?? null;
  const isExpiredNotice =
    !submitError &&
    (sessionExpired ||
      Boolean(locationState?.expired) ||
      searchParams.get('reason') === 'expired');

  const hostLabel = getLocalHostLabel();

  if (
    (status === 'authenticated' || status === 'refreshing') &&
    user &&
    !locationState?.reauthenticate
  ) {
    const requestedPath = locationState?.from?.pathname;
    const destination =
      requestedPath && canAccessPath(user.roles, requestedPath)
        ? requestedPath
        : getDefaultPortalPath(user.roles);
    return <Navigate replace to={destination} />;
  }

  if (state.status === 'logout-pending') {
    async function retrySignOut() {
      setRetryingLogout(true);
      await logout();
      setRetryingLogout(false);
    }

    return (
      <div className="flex min-h-screen flex-col bg-paper text-ink">
        <SilkBand />
        <main className="mx-auto flex w-full max-w-[520px] flex-1 items-center px-5 py-12">
          <Card className="w-full px-5 py-5">
            <div className="flex flex-col gap-3">
              <h1 className="text-xl font-bold text-ink">
                {en.login.logoutPendingTitle}
              </h1>
              <p className="text-sm leading-relaxed text-ink-2">
                {state.failure === 'storage'
                  ? en.login.logoutStorageFailure
                  : en.login.logoutPendingBody}
              </p>
              {state.failure && state.failure !== 'storage' && (
                <p className="text-sm text-danger" role="alert">
                  {state.failure === 'unavailable'
                    ? en.login.logoutUnavailable
                    : en.login.logoutUnconfirmed}
                </p>
              )}
              <Button
                loading={retryingLogout}
                onClick={() => void retrySignOut()}
                variant="primary"
              >
                {retryingLogout
                  ? en.login.logoutRetryingButton
                  : en.login.logoutRetryButton}
              </Button>
            </div>
          </Card>
        </main>
      </div>
    );
  }

  const usernameError = triedSubmit && !username.trim();
  const passwordError = triedSubmit && !password;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTriedSubmit(true);
    setSubmitError(null);
    setRetryAfterSeconds(null);
    clearSessionExpired();

    const trimmedUsername = username.trim();
    if (!trimmedUsername || !password) {
      return;
    }

    setSubmitting(true);
    const result = await login({
      username: trimmedUsername,
      password,
    });
    setSubmitting(false);

    if (result.status === 'ok') {
      const requestedPath = locationState?.from?.pathname;
      const destination =
        requestedPath && canAccessPath(result.user.roles, requestedPath)
          ? requestedPath
          : getDefaultPortalPath(result.user.roles);
      void navigate(
        destination === requestedPath
          ? {
              pathname: destination,
              search: locationState?.from?.search,
              hash: locationState?.from?.hash,
            }
          : destination,
        { replace: true },
      );
      return;
    }

    if (result.status === 'rate_limited') {
      setRetryAfterSeconds(result.retryAfterSeconds);
      setSubmitError('rate_limited');
      return;
    }

    if (
      result.status === 'invalid_credentials' ||
      result.status === 'invalid_request'
    ) {
      setPassword('');
      setSubmitError('invalid');
      return;
    }

    setSubmitError('unavailable');
  }

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-indigo"
        href="#main-content"
      >
        {en.common.skipToContent}
      </a>

      <SilkBand />

      <div className="flex min-h-[calc(100vh-6px)] flex-wrap">
        {/* Left brand panel (TeacherSignIn.dc.html) */}
        <section
          aria-label={en.login.aboutLabel}
          className="flex flex-1 basis-[420px] flex-col justify-between gap-10 bg-indigo p-8 text-white sm:p-12 lg:p-14"
        >
          <Link
            className="flex items-center gap-3 self-start text-white no-underline"
            to="/"
          >
            <span
              aria-hidden="true"
              className="inline-flex rounded-[10px] bg-white/15 p-2 text-white"
            >
              <Radio className="size-6" strokeWidth={2} />
            </span>
            <span className="text-xl font-bold">{en.brand.name}</span>
          </Link>

          <div className="flex max-w-[520px] flex-col gap-5">
            <h1 className="text-[32px] leading-[1.15] font-bold sm:text-[44px]">
              {en.login.heroTitleLine1}
              <br />
              {en.login.heroTitleLine2}
            </h1>

            <p className="text-[17px] leading-[1.55] text-indigo-soft">
              {en.login.heroDescription}
            </p>

            <ul className="flex flex-col gap-3 text-[15px] font-medium">
              {en.login.heroPoints.map((point) => (
                <li className="flex items-center gap-2.5" key={point}>
                  <Check
                    aria-hidden="true"
                    className="size-[18px] shrink-0 text-saffron-light"
                    strokeWidth={2.5}
                  />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>

          <p className="font-mono text-xs text-saffron-light">
            {en.login.localServerLabel} · {hostLabel}
          </p>
        </section>

        {/* Right sign-in card */}
        <main
          className="flex flex-[999] basis-[480px] items-center justify-center px-5 py-10 sm:px-6"
          id="main-content"
        >
          <div className="flex w-full max-w-[440px] flex-col gap-[18px] rounded-xl border border-line bg-surface p-6 sm:p-10">
            <div className="flex flex-col gap-1.5">
              <h2 className="text-[26px] leading-[34px] font-bold text-ink">
                {en.login.cardTitle}
              </h2>
              <p className="text-sm leading-5 text-ink-2">
                {en.login.cardSubtitle}
              </p>
            </div>

            {isExpiredNotice && (
              <Card
                className="px-3.5 py-3 text-sm leading-relaxed"
                role="status"
                variant="info"
              >
                <strong className="font-semibold text-ink">
                  {en.login.expiredTitle}
                </strong>{' '}
                {en.login.expiredBody}
              </Card>
            )}

            {state.status === 'unauthenticated' &&
              state.notice === 'signed-out' && (
                <Card
                  className="px-3.5 py-3 text-sm leading-relaxed"
                  role="status"
                  variant="info"
                >
                  <strong className="font-semibold text-ink">
                    {en.login.logoutSuccessTitle}
                  </strong>{' '}
                  {en.login.logoutSuccessBody}
                </Card>
              )}

            {state.status === 'connection-unavailable' && (
              <Card
                className="flex flex-col gap-3 px-3.5 py-3 text-sm leading-relaxed"
                role="status"
                variant="alert"
              >
                <p>
                  {state.reason === 'browser-unsupported'
                    ? en.login.coordinationUnavailableBody
                    : en.login.unavailableBody}
                </p>
                {state.reason !== 'browser-unsupported' && (
                  <Button
                    onClick={() => void refreshSession()}
                    size="sm"
                    variant="secondary"
                  >
                    {en.common.tryAgain}
                  </Button>
                )}
              </Card>
            )}

            {submitError === 'invalid' && (
              <Card
                className="px-3.5 py-3 text-sm leading-relaxed"
                role="alert"
                variant="alert"
              >
                <strong className="font-semibold text-ink">
                  {en.login.invalidTitle}
                </strong>{' '}
                {en.login.invalidBody}
              </Card>
            )}

            {submitError === 'unavailable' && (
              <Card
                className="px-3.5 py-3 text-sm leading-relaxed"
                role="alert"
                variant="alert"
              >
                <strong className="font-semibold text-ink">
                  {en.login.unavailableTitle}
                </strong>{' '}
                {en.login.unavailableBody}
              </Card>
            )}

            {submitError === 'rate_limited' && (
              <Card
                className="px-3.5 py-3 text-sm leading-relaxed"
                role="alert"
                variant="alert"
              >
                <strong className="font-semibold text-ink">
                  {en.login.rateLimitedTitle}
                </strong>{' '}
                {retryAfterSeconds === null
                  ? en.login.rateLimitedFallbackBody
                  : en.login.rateLimitedBody.replace(
                      '{duration}',
                      retryAfterSeconds === 1
                        ? '1 second'
                        : `${retryAfterSeconds} seconds`,
                    )}
              </Card>
            )}

            <form
              className="flex flex-col gap-[18px]"
              noValidate
              onSubmit={handleSubmit}
            >
              <div>
                <Label className="mb-1.5" htmlFor="login-username">
                  {en.login.usernameLabel}
                </Label>
                <Input
                  aria-describedby={
                    usernameError ? 'login-username-error' : undefined
                  }
                  aria-invalid={usernameError}
                  autoComplete="username"
                  disabled={submitting}
                  id="login-username"
                  name="username"
                  onChange={(event) => {
                    setUsername(event.target.value);
                    if (submitError) setSubmitError(null);
                    setRetryAfterSeconds(null);
                  }}
                  value={username}
                />
                {usernameError && (
                  <p
                    className="mt-1.5 text-[13px] leading-[19px] font-semibold text-danger"
                    id="login-username-error"
                  >
                    {en.login.usernameRequired}
                  </p>
                )}
              </div>

              <div>
                <Label className="mb-1.5" htmlFor="login-password">
                  {en.login.passwordLabel}
                </Label>
                <div className="flex gap-2">
                  <Input
                    aria-describedby={
                      passwordError ? 'login-password-error' : undefined
                    }
                    aria-invalid={passwordError}
                    autoComplete="current-password"
                    disabled={submitting}
                    id="login-password"
                    name="password"
                    onChange={(event) => {
                      setPassword(event.target.value);
                      if (submitError) setSubmitError(null);
                      setRetryAfterSeconds(null);
                    }}
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                  />
                  <Button
                    aria-pressed={showPassword}
                    disabled={submitting}
                    onClick={() => setShowPassword((prev) => !prev)}
                    variant="secondary"
                  >
                    {showPassword
                      ? en.login.hidePassword
                      : en.login.showPassword}
                  </Button>
                </div>
                {passwordError && (
                  <p
                    className="mt-1.5 text-[13px] leading-[19px] font-semibold text-danger"
                    id="login-password-error"
                  >
                    {en.login.passwordRequired}
                  </p>
                )}
              </div>

              <Button
                className="w-full"
                loading={submitting}
                type="submit"
                variant="hero"
              >
                {submitting ? en.login.submittingButton : en.login.submitButton}
              </Button>
            </form>

            <div className="rounded-md bg-sand p-3 text-[13px] leading-[19px] text-ink-2">
              {en.login.studentNotePrefix}{' '}
              <Link
                className="font-mono text-indigo underline hover:text-indigo-strong"
                to="/join"
              >
                {hostLabel}/join
              </Link>{' '}
              {en.login.studentNoteSuffix}
            </div>

            <Link
              className="self-start text-[13px] font-medium text-indigo underline hover:text-indigo-strong"
              to="/"
            >
              {en.login.backToLanding}
            </Link>
          </div>
        </main>
      </div>
    </div>
  );
}
