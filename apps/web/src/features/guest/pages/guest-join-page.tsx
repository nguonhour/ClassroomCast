import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Card,
  CardContent,
  Input,
  Label,
  StatusChip,
} from '@/shared/ui';
import {
  activeGuestClass,
  getAdmissionStatusApi,
  rememberGuestClass,
  createJoinRequestKey,
  exchangeParticipantSessionApi,
  joinClassroomApi,
  saveGuestJoinMetadata,
} from '../guest-api';
import {
  GuestOutcomeCard,
  type GuestOutcomeKind,
} from '../components/guest-outcome-card';
import { GuestShell } from '../layouts/guest-shell';

type BannerState = {
  variant: 'warning' | 'alert' | 'info';
  title: string;
  body: string;
} | null;

interface AdmittedReadyState {
  classroomSessionId: string;
  sessionReady: boolean;
  activationError: boolean;
}

const STUDENT_REFERENCE_PATTERN = /^[A-Za-z]{2,4}-?[0-9]{3}$/;

function normalizeCodeLength(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * UI12 · Student guest join page (StudentJoin.dc.html) — T13.55, T13.56, T13.57,
 * T13.60 (full), T13.61 (invalid/expired code), T13.62 (ended).
 * Supports `?code=` prefill from QR codes and sends a stable `requestKey` UUID
 * across retries so a lost network response never takes a second seat (T13.49).
 */
export function GuestJoinPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialCode = searchParams.get('code')?.trim() ?? '';
  const fromQrPrompt = searchParams.get('qr') === '1' && !initialCode;
  const prefilledFromQr = initialCode.length > 0;

  const [code, setCode] = useState(initialCode.toUpperCase());
  const [displayName, setDisplayName] = useState('');
  const [studentReference, setStudentReference] = useState('');
  const [triedSubmit, setTriedSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [codeServerError, setCodeServerError] = useState<string | null>(null);
  const [nameServerError, setNameServerError] = useState<string | null>(null);
  const [refServerError, setRefServerError] = useState<string | null>(null);
  const [banner, setBanner] = useState<BannerState>(null);
  const [terminalOutcome, setTerminalOutcome] =
    useState<GuestOutcomeKind | null>(null);
  const [admittedState, setAdmittedState] = useState<AdmittedReadyState | null>(
    null,
  );
  const [openingClass, setOpeningClass] = useState(false);

  // Kept across network-error retries for the same input; cleared when the
  // student edits the code, name, or student number, or once the server answers.
  const requestKeyRef = useRef<string | null>(null);

  const normalizedCode = normalizeCodeLength(code);
  const trimmedName = displayName.trim();
  const trimmedReference = studentReference.trim();

  const clientCodeError =
    triedSubmit && normalizedCode.length !== 6
      ? en.guestJoin.codeFormatError
      : null;
  const clientNameError = !triedSubmit
    ? null
    : trimmedName.length < 2
      ? en.guestJoin.nameTooShortError
      : trimmedName.length > 200
        ? en.guestJoin.nameTooLongError
        : null;
  const clientRefError =
    triedSubmit &&
    trimmedReference.length > 0 &&
    !STUDENT_REFERENCE_PATTERN.test(trimmedReference)
      ? en.guestJoin.studentRefFormatError
      : null;

  const codeError = codeServerError ?? clientCodeError;
  const nameError = nameServerError ?? clientNameError;
  const refError = refServerError ?? clientRefError;

  function handleCodeChange(nextValue: string) {
    setCode(nextValue);
    setCodeServerError(null);
    setBanner(null);
    requestKeyRef.current = null;
  }

  function handleNameChange(nextValue: string) {
    setDisplayName(nextValue);
    setNameServerError(null);
    setBanner(null);
    requestKeyRef.current = null;
  }

  function handleReferenceChange(nextValue: string) {
    setStudentReference(nextValue);
    setRefServerError(null);
    setBanner(null);
    requestKeyRef.current = null;
  }

  function handleResetToJoinForm() {
    setTerminalOutcome(null);
    setAdmittedState(null);
    setBanner(null);
    setCodeServerError(null);
    setNameServerError(null);
    setRefServerError(null);
    setTriedSubmit(false);
    setCode('');
    requestKeyRef.current = null;
    if (searchParams.has('code') || searchParams.has('qr')) {
      setSearchParams({}, { replace: true });
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTriedSubmit(true);
    setCodeServerError(null);
    setNameServerError(null);
    setRefServerError(null);
    setBanner(null);

    if (
      normalizedCode.length !== 6 ||
      trimmedName.length < 2 ||
      trimmedName.length > 200 ||
      (trimmedReference.length > 0 &&
        !STUDENT_REFERENCE_PATTERN.test(trimmedReference))
    ) {
      return;
    }

    const requestKey = requestKeyRef.current ?? createJoinRequestKey();
    requestKeyRef.current = requestKey;

    setSubmitting(true);
    const result = await joinClassroomApi({
      code: code.trim(),
      displayName: trimmedName,
      ...(trimmedReference ? { studentReference: trimmedReference } : {}),
      requestKey,
    });
    setSubmitting(false);

    if (result.status === 'unavailable') {
      // Preserve requestKeyRef so pressing "Join class" again retries idempotently.
      setBanner({
        variant: 'alert',
        title: en.guestJoin.unavailableTitle,
        body: en.guestJoin.unavailableBody,
      });
      return;
    }

    // Server responded definitively; next fresh attempt gets a new requestKey.
    requestKeyRef.current = null;

    if (result.status === 'rate_limited') {
      setBanner({
        variant: 'warning',
        title: en.guestJoin.rateLimitedTitle,
        body: en.guestJoin.rateLimitedBody,
      });
      return;
    }

    if (result.status === 'rejected') {
      switch (result.code) {
        case 'CODE_NOT_FOUND':
          setCodeServerError(en.guestJoin.codeNotFoundError);
          return;
        case 'CODE_EXPIRED':
          setCodeServerError(en.guestJoin.codeExpiredFieldError);
          setBanner({
            variant: 'warning',
            title: en.guestJoin.codeExpiredTitle,
            body: en.guestJoin.codeExpiredBody,
          });
          return;
        case 'INVALID_NAME':
          setNameServerError(en.guestJoin.nameTooShortError);
          return;
        case 'CLASS_FULL':
          setBanner({
            variant: 'warning',
            title: en.guestJoin.fullTitle,
            body: en.guestJoin.fullBody,
          });
          return;
        case 'CLASS_ENDED':
          setTerminalOutcome('ended');
          return;
        case 'BLOCKED':
          setTerminalOutcome('blocked');
          return;
        case 'INVALID_REFERENCE':
          setRefServerError(en.guestJoin.studentRefFormatError);
          return;
        case 'INVALID_REQUEST':
          setCodeServerError(en.guestJoin.codeFormatError);
          return;
      }
    }

    const data = result.data;
    saveGuestJoinMetadata(data.classroomSessionId, {
      displayName: trimmedName,
      requestedAt:
        data.admissionState === 'PENDING' ? data.requestedAt : data.admittedAt,
      classState: data.classState,
    });

    if (data.admissionState === 'PENDING') {
      void navigate(`/join/${data.classroomSessionId}/waiting`, {
        state: {
          displayName: trimmedName,
          requestedAt: data.requestedAt,
          classState: data.classState,
        },
      });
      return;
    }

    // Automatic admission: exchange pending credential for participant session cookie.
    const exchange = await exchangeParticipantSessionApi(
      data.classroomSessionId,
    );
    setAdmittedState({
      classroomSessionId: data.classroomSessionId,
      sessionReady: exchange.status === 'ok',
      activationError: exchange.status !== 'ok',
    });
  }

  async function handleOpenAdmittedClass() {
    if (!admittedState) return;
    if (admittedState.sessionReady) {
      void navigate(`/join/${admittedState.classroomSessionId}/class`);
      return;
    }
    setOpeningClass(true);
    const exchange = await exchangeParticipantSessionApi(
      admittedState.classroomSessionId,
    );
    setOpeningClass(false);
    if (exchange.status === 'ok') {
      void navigate(`/join/${admittedState.classroomSessionId}/class`);
      return;
    }
    setAdmittedState({
      ...admittedState,
      sessionReady: false,
      activationError: true,
    });
  }

  const [resume, setResume] = useState<'checking' | 'failed' | 'form'>(() =>
    activeGuestClass() ? 'checking' : 'form',
  );
  useEffect(() => {
    if (resume !== 'checking') return;
    const id = activeGuestClass();
    let cancelled = false;
    async function check() {
      if (!id) return setResume('form');
      const status = await getAdmissionStatusApi(id);
      if (cancelled) return;
      if (status.status === 'unavailable') return setResume('failed');
      if (
        status.status === 'ok' &&
        status.data.admissionState === 'ADMITTED' &&
        status.data.classState === 'OPEN'
      ) {
        void navigate('/join/' + encodeURIComponent(id) + '/class', {
          replace: true,
        });
        return;
      }
      if (status.status !== 'ok' || status.data.admissionState !== 'PENDING')
        rememberGuestClass(null);
      setResume('form');
    }
    void check();
    return () => {
      cancelled = true;
    };
  }, [resume, navigate]);

  if (resume !== 'form')
    return (
      <GuestShell>
        {resume === 'checking' ? (
          <p role="status">{en.guestWaiting.checkingStatus}</p>
        ) : (
          <>
            <p role="alert">{en.guestJoin.unavailableTitle}</p>
            <Button onClick={() => setResume('checking')}>
              {en.common.tryAgain}
            </Button>
          </>
        )}
      </GuestShell>
    );

  return (
    <GuestShell>
      {terminalOutcome ? (
        <GuestOutcomeCard
          kind={terminalOutcome}
          onAction={
            terminalOutcome === 'ended' ? handleResetToJoinForm : undefined
          }
        />
      ) : admittedState ? (
        <Card role="status" variant="success">
          <CardContent className="flex flex-col items-center gap-3.5 px-6 py-8 text-center">
            <StatusChip label={en.status.student.inClass} tone="success" />
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {en.guestWaiting.admittedTitle}
            </h1>
            <p className="text-[15px] leading-[22px] text-ink-2">
              {en.guestWaiting.admittedAutoBody}
            </p>
            {admittedState.activationError && (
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
              loading={openingClass}
              onClick={() => void handleOpenAdmittedClass()}
              variant="primary"
            >
              {openingClass
                ? en.guestWaiting.activatingButton
                : en.guestWaiting.openLessonButton}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <h1 className="text-[28px] leading-[36px] font-bold text-ink sm:text-[30px]">
              {en.guestJoin.title}
            </h1>
            <p className="text-[15px] leading-[22px] text-ink-2">
              {en.guestJoin.subtitle}
            </p>
          </div>

          {fromQrPrompt && (
            <Card role="status" variant="info">
              <CardContent className="flex flex-col gap-1 p-4 text-sm">
                <strong className="font-semibold text-ink">
                  {en.guestJoin.qrTipTitle}
                </strong>
                <p className="leading-relaxed text-ink-2">
                  {en.guestJoin.qrTipBody}
                </p>
              </CardContent>
            </Card>
          )}

          <Card aria-label={en.guestJoin.eyebrow}>
            <CardContent className="p-6">
              <form
                className="flex flex-col gap-5"
                noValidate
                onSubmit={handleSubmit}
              >
                {banner && (
                  <Card
                    className="px-4 py-3 text-sm leading-relaxed"
                    role="alert"
                    variant={banner.variant}
                  >
                    <strong className="font-semibold text-ink">
                      {banner.title}
                    </strong>{' '}
                    <span className="text-ink-2">{banner.body}</span>
                  </Card>
                )}

                <div>
                  <Label className="mb-1.5" htmlFor="guest-join-code">
                    {en.guestJoin.codeLabel}
                  </Label>
                  <Input
                    aria-describedby={
                      codeError
                        ? 'guest-join-code-error guest-join-code-hint'
                        : 'guest-join-code-hint'
                    }
                    aria-invalid={Boolean(codeError)}
                    autoCapitalize="characters"
                    autoComplete="off"
                    className="font-mono text-[22px] tracking-[0.08em] uppercase"
                    id="guest-join-code"
                    maxLength={12}
                    onChange={(e) => handleCodeChange(e.target.value)}
                    placeholder={en.guestJoin.codePlaceholder}
                    spellCheck={false}
                    value={code}
                  />
                  {codeError && (
                    <p
                      className="mt-1.5 text-[13px] font-semibold text-danger"
                      id="guest-join-code-error"
                    >
                      {codeError}
                    </p>
                  )}
                  <p
                    className="mt-1.5 text-[13px] leading-[19px] text-ink-3"
                    id="guest-join-code-hint"
                  >
                    {prefilledFromQr && code === initialCode.toUpperCase()
                      ? en.guestJoin.prefilledCodeHint
                      : en.guestJoin.codeHint}
                  </p>
                </div>

                <div>
                  <Label className="mb-1.5" htmlFor="guest-display-name">
                    {en.guestJoin.nameLabel}
                  </Label>
                  <Input
                    aria-describedby={
                      nameError
                        ? 'guest-display-name-error guest-display-name-hint'
                        : 'guest-display-name-hint'
                    }
                    aria-invalid={Boolean(nameError)}
                    autoComplete="name"
                    id="guest-display-name"
                    maxLength={200}
                    onChange={(e) => handleNameChange(e.target.value)}
                    placeholder={en.guestJoin.namePlaceholder}
                    value={displayName}
                  />
                  {nameError && (
                    <p
                      className="mt-1.5 text-[13px] font-semibold text-danger"
                      id="guest-display-name-error"
                    >
                      {nameError}
                    </p>
                  )}
                  <p
                    className="mt-1.5 text-[13px] leading-[19px] text-ink-3"
                    id="guest-display-name-hint"
                  >
                    {en.guestJoin.nameHint}
                  </p>
                </div>

                <div>
                  <Label className="mb-1.5" htmlFor="guest-student-reference">
                    {en.guestJoin.studentRefLabel}{' '}
                    <span className="font-normal text-ink-3">
                      {en.guestJoin.studentRefOptionalTag}
                    </span>
                  </Label>
                  <Input
                    aria-describedby={
                      refError
                        ? 'guest-student-reference-error guest-student-reference-hint'
                        : 'guest-student-reference-hint'
                    }
                    aria-invalid={Boolean(refError)}
                    autoCapitalize="characters"
                    autoComplete="off"
                    className="font-mono uppercase"
                    id="guest-student-reference"
                    maxLength={12}
                    onChange={(e) => handleReferenceChange(e.target.value)}
                    placeholder={en.guestJoin.studentRefPlaceholder}
                    spellCheck={false}
                    value={studentReference}
                  />
                  {refError && (
                    <p
                      className="mt-1.5 text-[13px] font-semibold text-danger"
                      id="guest-student-reference-error"
                    >
                      {refError}
                    </p>
                  )}
                  <p
                    className="mt-1.5 text-[13px] leading-[19px] text-ink-3"
                    id="guest-student-reference-hint"
                  >
                    {en.guestJoin.studentRefHint}
                  </p>
                </div>

                <Button
                  className="min-h-[52px] w-full text-[17px]"
                  loading={submitting}
                  type="submit"
                  variant="hero"
                >
                  {submitting
                    ? en.guestJoin.submittingButton
                    : en.guestJoin.submitButton}
                </Button>
              </form>
            </CardContent>
          </Card>

          <p className="text-[13px] leading-[20px] text-ink-3">
            {en.guestJoin.footerNote}
          </p>

          <p className="text-[13px] text-ink-3">
            <Link
              className="font-semibold text-indigo underline hover:text-indigo-strong"
              to="/"
            >
              {en.common.backToHome}
            </Link>
          </p>
        </>
      )}
    </GuestShell>
  );
}
