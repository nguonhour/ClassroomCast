import type {
  PolicyDefaultMode,
  PolicyProfileDetailResponse,
  PolicyRuleValidationIssue,
} from '@classroomcast/shared';
import { Archive, ArrowLeft, ShieldCheck, X } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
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
import { ArchiveProfileDialog } from '../components/archive-profile-dialog';
import { DomainRuleListInput } from '../components/domain-rule-list-input';
import {
  getRuntimeProtectedHosts,
  RESERVED_LOCAL_SUFFIXES,
} from '../policy-rule-validation';
import {
  formatDateShort,
  formatRuleSummary,
  formatTime24,
} from '../policy-status-helpers';
import {
  approvePolicyVersionApi,
  archivePolicyProfileApi,
  createPolicyProfileApi,
  getPolicyProfileDetailApi,
  updatePolicyProfileApi,
} from '../restrictions-api';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AdminProfileEditorPageProps {
  portal: 'sys' | 'net';
}

interface EditorDraft {
  name: string;
  description: string;
  defaultMode: PolicyDefaultMode;
  blockedDomains: string[];
  allowedDomains: string[];
  scopeIds: string[];
}

function emptyDraft(): EditorDraft {
  return {
    name: '',
    description: '',
    defaultMode: 'ALLOW_ALL',
    blockedDomains: [],
    allowedDomains: [],
    scopeIds: [],
  };
}

function draftFromProfile(profile: PolicyProfileDetailResponse): EditorDraft {
  return {
    name: profile.name,
    description: profile.description ?? '',
    defaultMode: profile.latestVersion.content.defaultMode,
    blockedDomains: [...profile.latestVersion.content.blockedDomains],
    allowedDomains: [...profile.latestVersion.content.allowedDomains],
    scopeIds: [],
  };
}

function draftsEqual(a: EditorDraft, b: EditorDraft): boolean {
  return (
    a.name === b.name &&
    a.description === b.description &&
    a.defaultMode === b.defaultMode &&
    a.blockedDomains.length === b.blockedDomains.length &&
    a.blockedDomains.every((v, i) => v === b.blockedDomains[i]) &&
    a.allowedDomains.length === b.allowedDomains.length &&
    a.allowedDomains.every((v, i) => v === b.allowedDomains[i])
  );
}

/**
 * UI11 · Restriction profile editor (AdminProfileEditor.dc.html) —
 * T16.66, T16.67, T16.68, T16.69.
 * Creates version 1 or saves edits as a new immutable version (vN+1) without
 * altering active network enforcement (BR09).
 */
export function AdminProfileEditorPage({
  portal,
}: AdminProfileEditorPageProps) {
  const { id } = useParams<{ id: string }>();
  return (
    <AdminProfileEditorInner key={id ?? 'new'} portal={portal} profileId={id} />
  );
}

function AdminProfileEditorInner({
  portal,
  profileId: id,
}: AdminProfileEditorPageProps & { profileId?: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const initialToast =
    typeof (location.state as { savedToast?: unknown } | null)?.savedToast ===
    'string'
      ? (location.state as { savedToast: string }).savedToast
      : null;
  const basePath = portal === 'net' ? '/net/profiles' : '/sys/profiles';
  const isSysPortal = portal === 'sys';
  const isNew = !id;

  const [loadState, setLoadState] = useState<
    'loading' | 'ready' | 'not_found' | 'forbidden' | 'error'
  >(isNew ? 'ready' : 'loading');
  const [profile, setProfile] = useState<PolicyProfileDetailResponse | null>(
    null,
  );
  const [draft, setDraft] = useState<EditorDraft>(() => emptyDraft());
  const [scopeDraft, setScopeDraft] = useState('');
  const [scopeInputError, setScopeInputError] = useState<string | null>(null);
  const [approveVersionId, setApproveVersionId] = useState('');
  const [approveScopeId, setApproveScopeId] = useState('');
  const [approveError, setApproveError] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [triedSave, setTriedSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverIssues, setServerIssues] = useState<PolicyRuleValidationIssue[]>(
    [],
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(initialToast);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);

  useEffect(() => {
    if (!id) return;

    let active = true;
    void getPolicyProfileDetailApi(id).then((result) => {
      if (!active) return;
      if (result.status === 'ok') {
        setProfile(result.profile);
        setDraft(draftFromProfile(result.profile));
        setLoadState('ready');
      } else if (result.status === 'not_found') {
        setLoadState('not_found');
      } else if (result.status === 'forbidden') {
        setLoadState('forbidden');
      } else {
        setLoadState('error');
      }
    });
    return () => {
      active = false;
    };
  }, [id]);

  const protectedDisplayList = useMemo(() => {
    const runtimeHosts = getRuntimeProtectedHosts();
    return [
      ...new Set([
        ...runtimeHosts,
        'localhost',
        ...RESERVED_LOCAL_SUFFIXES.slice(0, 3),
      ]),
    ];
  }, []);

  const baseDraft = useMemo(
    () => (profile ? draftFromProfile(profile) : emptyDraft()),
    [profile],
  );
  const isClean = !isNew && draftsEqual(draft, baseDraft);
  const isArchived = Boolean(profile?.archived);
  const isReadOnly = !isSysPortal || isArchived;

  const trimmedName = draft.name.trim();
  const nameError = triedSave
    ? !trimmedName
      ? en.restrictions.editor.nameRequiredError
      : trimmedName.length > 200
        ? en.restrictions.editor.nameTooLongError
        : null
    : null;
  const descriptionError =
    triedSave && draft.description.trim().length > 1000
      ? en.restrictions.editor.descriptionTooLongError
      : null;
  const scopesRequiredError =
    triedSave && isNew && draft.scopeIds.length === 0
      ? en.restrictions.editor.scopesRequiredError
      : null;

  function updateDraft(updater: (prev: EditorDraft) => EditorDraft) {
    setDraft((prev) => updater(prev));
    setSavedToast(null);
    setSaveError(null);
  }

  function handleAddScope() {
    if (isReadOnly) return;
    const normalized = scopeDraft.trim().toLowerCase();
    if (!UUID_PATTERN.test(normalized)) {
      setScopeInputError(en.restrictions.editor.scopeInvalidUuidError);
      return;
    }
    if (draft.scopeIds.includes(normalized)) {
      setScopeInputError(en.restrictions.editor.scopeDuplicateError);
      return;
    }
    setScopeInputError(null);
    setScopeDraft('');
    updateDraft((prev) => ({
      ...prev,
      scopeIds: [...prev.scopeIds, normalized],
    }));
  }

  function handleScopeKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleAddScope();
    }
  }

  async function handleApproveVersion() {
    if (!profile || isSysPortal || isArchived) return;
    setApproveError(null);
    setSavedToast(null);

    const targetVersionId = approveVersionId || profile.latestVersion.id;
    const normalizedScopeId = approveScopeId.trim().toLowerCase();
    if (!UUID_PATTERN.test(normalizedScopeId)) {
      setApproveError(en.restrictions.editor.scopeInvalidUuidError);
      return;
    }

    setApproving(true);
    const result = await approvePolicyVersionApi({
      profileId: profile.id,
      scopeId: normalizedScopeId,
      versionId: targetVersionId,
    });
    setApproving(false);

    if (result.status === 'ok') {
      try {
        window.sessionStorage.setItem(
          'classroomcast:netScopeId',
          normalizedScopeId,
        );
      } catch {
        // Ignore storage errors in restricted browsing modes.
      }
      const matchedVersion = profile.versions.find(
        (v) => v.id === targetVersionId,
      );
      const versionNum = matchedVersion?.versionNumber ?? profile.versionNumber;
      setSavedToast(
        `${en.restrictions.editor.approvedToastPrefix} ${versionNum} ${en.restrictions.editor.approvedToastSuffix}`,
      );
      return;
    }
    if (result.status === 'not_found' || result.status === 'forbidden') {
      setApproveError(en.restrictions.editor.approveNotFoundError);
      return;
    }
    setApproveError(
      result.message ?? en.restrictions.editor.approveErrorFallback,
    );
  }

  function handleDiscard() {
    setDraft(baseDraft);
    setScopeDraft('');
    setScopeInputError(null);
    setTriedSave(false);
    setServerIssues([]);
    setSaveError(null);
    setSavedToast(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isReadOnly) return;

    setTriedSave(true);
    setSaveError(null);
    setSavedToast(null);
    setServerIssues([]);

    if (
      !trimmedName ||
      trimmedName.length > 200 ||
      draft.description.trim().length > 1000 ||
      (isNew && draft.scopeIds.length === 0)
    ) {
      return;
    }

    const effectiveBlocked =
      draft.defaultMode === 'BLOCK_ALL' ? [] : draft.blockedDomains;

    setSaving(true);
    const result = isNew
      ? await createPolicyProfileApi({
          scopeIds: draft.scopeIds,
          name: trimmedName,
          description: draft.description.trim() || null,
          defaultMode: draft.defaultMode,
          blockedDomains: effectiveBlocked,
          allowedDomains: draft.allowedDomains,
        })
      : await updatePolicyProfileApi(profile!.id, {
          name: trimmedName,
          description: draft.description.trim() || null,
          defaultMode: draft.defaultMode,
          blockedDomains: effectiveBlocked,
          allowedDomains: draft.allowedDomains,
        });
    setSaving(false);

    if (result.status === 'ok') {
      const saved = result.profile;
      const toastMsg = `${en.restrictions.editor.savedToastPrefix} ${saved.versionNumber}${en.restrictions.editor.savedToastSuffix}`;

      if (isNew) {
        void navigate(`${basePath}/${saved.id}`, {
          replace: true,
          state: { savedToast: toastMsg },
        });
        return;
      }

      const refreshed = await getPolicyProfileDetailApi(saved.id);
      if (refreshed.status === 'ok') {
        setProfile(refreshed.profile);
        setDraft(draftFromProfile(refreshed.profile));
      } else {
        const nextDetail: PolicyProfileDetailResponse = {
          ...saved,
          versions: [
            saved.latestVersion,
            ...(profile?.versions ?? []).filter(
              (v) => v.id !== saved.latestVersion.id,
            ),
          ],
        };
        setProfile(nextDetail);
        setDraft(draftFromProfile(nextDetail));
      }
      setTriedSave(false);
      setSavedToast(toastMsg);
      return;
    }

    if (result.status === 'validation_error') {
      setServerIssues(result.issues);
      setSaveError(en.restrictions.editor.validationSummaryTitle);
      return;
    }

    if (result.status === 'archived') {
      setSaveError(en.restrictions.editor.alreadyArchivedError);
      return;
    }

    if (result.status === 'forbidden') {
      setSaveError(
        result.message ?? en.restrictions.editor.scopeGrantForbiddenError,
      );
      return;
    }

    setSaveError(result.message ?? en.restrictions.editor.saveErrorFallback);
  }

  async function handleConfirmArchive() {
    if (!profile) return;
    setArchiving(true);
    setSaveError(null);
    const result = await archivePolicyProfileApi(profile.id);
    setArchiving(false);
    setArchiveOpen(false);

    if (result.status === 'ok') {
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              ...result.profile,
            }
          : null,
      );
      setSavedToast(
        `${result.profile.name} ${en.restrictions.list.archivedToastSuffix}`,
      );
      return;
    }

    setSaveError(result.message ?? en.restrictions.list.archiveErrorFallback);
  }

  if (loadState === 'loading') {
    return (
      <div className="mx-auto max-w-6xl">
        <Card aria-busy="true">
          <CardContent className="flex flex-col gap-3">
            <div className="h-5 w-52 rounded bg-sand" />
            <div className="h-4 w-full rounded bg-sand" />
            <div className="h-4 w-2/3 rounded bg-sand" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (loadState === 'not_found') {
    return (
      <div className="mx-auto max-w-lg py-10">
        <Card>
          <CardContent className="flex flex-col items-start gap-4">
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {en.restrictions.editor.notFoundTitle}
            </h1>
            <p className="text-[15px] text-ink-2">
              {en.restrictions.editor.notFoundBody}
            </p>
            <Button asChild variant="primary">
              <Link to={basePath}>{en.restrictions.editor.backToProfiles}</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (loadState === 'forbidden' || loadState === 'error') {
    return (
      <div className="mx-auto max-w-lg py-10">
        <Card role="alert" variant="alert">
          <CardContent className="flex flex-col items-start gap-4">
            <p className="text-sm font-semibold text-ink">
              {loadState === 'forbidden'
                ? en.restrictions.list.forbiddenError
                : en.restrictions.list.loadErrorBody}
            </p>
            <Button asChild variant="secondary">
              <Link to={basePath}>{en.restrictions.editor.backToProfiles}</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const saveLabel = isNew
    ? en.restrictions.editor.saveNewButton
    : `${en.restrictions.editor.saveNextPrefix} ${(profile?.versionNumber ?? 0) + 1}`;

  return (
    <form
      className="mx-auto flex max-w-6xl flex-col gap-5"
      noValidate
      onSubmit={handleSubmit}
    >
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-[260px] flex-1 flex-col gap-2">
          <Link
            className="inline-flex items-center gap-1.5 self-start text-[13px] font-medium text-indigo no-underline hover:underline"
            to={basePath}
          >
            <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={2} />
            {en.restrictions.editor.backToProfiles}
          </Link>

          <h1 className="sr-only">
            {isNew ? en.restrictions.editor.newTitle : draft.name}
          </h1>

          <div className="max-w-lg">
            <Label
              className="mb-1 text-xs text-ink-3"
              htmlFor="profile-name-input"
            >
              {en.restrictions.editor.profileNameLabel}
            </Label>
            <Input
              aria-describedby={nameError ? 'profile-name-error' : undefined}
              aria-invalid={Boolean(nameError)}
              className="text-[20px] font-bold"
              disabled={isReadOnly}
              id="profile-name-input"
              maxLength={200}
              onChange={(event) =>
                updateDraft((prev) => ({ ...prev, name: event.target.value }))
              }
              placeholder={en.restrictions.editor.profileNamePlaceholder}
              value={draft.name}
            />
            {nameError && (
              <p
                className="mt-1.5 text-[13px] font-semibold text-danger"
                id="profile-name-error"
                role="alert"
              >
                {nameError}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <StatusChip
              label={
                isNew
                  ? en.restrictions.editor.statusNew
                  : isArchived
                    ? en.restrictions.editor.statusArchived
                    : `${en.restrictions.editor.statusVersionPrefix} ${profile?.versionNumber ?? 1}`
              }
              tone={isNew || isArchived ? 'neutral' : 'success'}
            />
            {!isArchived && (
              <span className="text-[13px] text-ink-2">
                {isNew
                  ? en.restrictions.editor.unsavedChanges
                  : isClean && profile
                    ? `${en.restrictions.list.updatedPrefix} ${formatDateShort(profile.updatedAt)}`
                    : en.restrictions.editor.unsavedChanges}
              </span>
            )}
          </div>
        </div>

        {!isReadOnly && (
          <div className="flex flex-wrap items-center gap-2.5">
            {!isNew && (
              <Button
                disabled={saving}
                onClick={() => setArchiveOpen(true)}
                type="button"
                variant="danger"
              >
                <Archive
                  aria-hidden="true"
                  className="size-4"
                  strokeWidth={2}
                />
                {en.restrictions.editor.archiveButton}
              </Button>
            )}
            <Button
              disabled={isClean || saving}
              onClick={handleDiscard}
              type="button"
              variant="ghost"
            >
              {en.restrictions.editor.discardButton}
            </Button>
            <Button
              disabled={isClean}
              loading={saving}
              type="submit"
              variant="hero"
            >
              {saving ? en.restrictions.editor.savingButton : saveLabel}
            </Button>
          </div>
        )}
      </header>

      {!isSysPortal && !isArchived && (
        <Card className="px-4 py-3 text-sm" role="status" variant="info">
          <strong className="font-semibold text-ink">
            {en.restrictions.editor.netReadOnlyBannerTitle}
          </strong>{' '}
          <span className="text-ink-2">
            {en.restrictions.editor.netReadOnlyBannerBody}
          </span>
        </Card>
      )}

      {isArchived && (
        <Card className="px-4 py-3 text-sm" role="status" variant="quiet">
          <strong className="font-semibold text-ink">
            {en.restrictions.editor.archivedBannerTitle}
          </strong>{' '}
          <span className="text-ink-2">
            {en.restrictions.editor.archivedBannerBody}
          </span>
        </Card>
      )}

      {savedToast && (
        <Card
          aria-live="polite"
          className="px-4 py-3 text-sm leading-relaxed"
          role="status"
          variant="success"
        >
          {savedToast}
        </Card>
      )}

      {saveError && (
        <Card className="px-4 py-3 text-sm" role="alert" variant="alert">
          <strong className="font-semibold text-ink">{saveError}</strong>
        </Card>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-5">
          {/* Optional description */}
          <Card>
            <CardContent className="flex flex-col gap-2">
              <Label htmlFor="profile-description-input">
                {en.restrictions.editor.descriptionLabel}{' '}
                <span className="font-normal text-ink-3">
                  {en.restrictions.editor.optionalTag}
                </span>
              </Label>
              <textarea
                aria-describedby={
                  descriptionError ? 'profile-description-error' : undefined
                }
                aria-invalid={Boolean(descriptionError)}
                className="min-h-[80px] w-full resize-y rounded-md border border-line bg-surface px-3 py-2 text-[15px] leading-[22px] text-ink placeholder:text-ink-3 disabled:bg-sand disabled:text-ink-3"
                disabled={isReadOnly}
                id="profile-description-input"
                maxLength={1000}
                onChange={(event) =>
                  updateDraft((prev) => ({
                    ...prev,
                    description: event.target.value,
                  }))
                }
                placeholder={en.restrictions.editor.descriptionPlaceholder}
                value={draft.description}
              />
              {descriptionError && (
                <p
                  className="text-[13px] font-semibold text-danger"
                  id="profile-description-error"
                  role="alert"
                >
                  {descriptionError}
                </p>
              )}
            </CardContent>
          </Card>

          {/* Required network scope assignment on create (PR #80, T16.63) */}
          {isNew && isSysPortal && (
            <Card aria-labelledby="assigned-scopes-heading">
              <CardContent className="flex flex-col gap-3.5">
                <h2
                  className="text-[17px] leading-6 font-semibold text-ink"
                  id="assigned-scopes-heading"
                >
                  {en.restrictions.editor.scopesHeading}
                </h2>
                <p className="text-[13px] text-ink-2">
                  {en.restrictions.editor.scopesHint}
                </p>

                {draft.scopeIds.length > 0 && (
                  <ul
                    aria-label={en.restrictions.editor.scopesHeading}
                    className="flex flex-wrap gap-2"
                    role="list"
                  >
                    {draft.scopeIds.map((scopeId) => (
                      <li key={scopeId}>
                        <span className="inline-flex items-center gap-1.5 rounded-pill border border-indigo/25 bg-indigo-soft py-1 pr-1.5 pl-3 font-mono text-[13px] font-medium text-indigo">
                          <span>{scopeId}</span>
                          <button
                            aria-label={`${en.restrictions.editor.removeScopeAriaPrefix} ${scopeId}`}
                            className="inline-flex size-7 items-center justify-center rounded-pill text-current hover:bg-surface/60"
                            onClick={() =>
                              updateDraft((prev) => ({
                                ...prev,
                                scopeIds: prev.scopeIds.filter(
                                  (s) => s !== scopeId,
                                ),
                              }))
                            }
                            type="button"
                          >
                            <X
                              aria-hidden="true"
                              className="size-3.5"
                              strokeWidth={2.2}
                            />
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="flex flex-wrap items-start gap-2.5">
                  <div className="min-w-[240px] flex-1">
                    <Label className="mb-1.5" htmlFor="profile-scope-input">
                      {en.restrictions.editor.scopeInputLabel}
                    </Label>
                    <Input
                      aria-describedby={
                        scopeInputError || scopesRequiredError
                          ? 'profile-scope-error'
                          : undefined
                      }
                      aria-invalid={Boolean(
                        scopeInputError || scopesRequiredError,
                      )}
                      className="font-mono"
                      id="profile-scope-input"
                      onChange={(event) => {
                        setScopeDraft(event.target.value);
                        if (scopeInputError) setScopeInputError(null);
                      }}
                      onKeyDown={handleScopeKeyDown}
                      placeholder={en.restrictions.editor.scopeInputPlaceholder}
                      value={scopeDraft}
                    />
                    {(scopeInputError || scopesRequiredError) && (
                      <p
                        className="mt-1.5 text-[13px] font-semibold text-danger"
                        id="profile-scope-error"
                        role="alert"
                      >
                        {scopeInputError ?? scopesRequiredError}
                      </p>
                    )}
                  </div>
                  <Button
                    className="mt-[26px]"
                    onClick={handleAddScope}
                    type="button"
                    variant="secondary"
                  >
                    {en.restrictions.editor.addScopeButton}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* NET scope version approval section (PR #80, T16.63) */}
          {!isSysPortal && !isNew && profile && !isArchived && (
            <Card aria-labelledby="approve-version-heading">
              <CardContent className="flex flex-col gap-3.5">
                <h2
                  className="text-[17px] leading-6 font-semibold text-ink"
                  id="approve-version-heading"
                >
                  {en.restrictions.editor.approveSectionHeading}
                </h2>
                <p className="text-[13px] text-ink-2">
                  {en.restrictions.editor.approveSectionBody}
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Label className="mb-1.5" htmlFor="approve-version-select">
                      {en.restrictions.editor.approveVersionLabel}
                    </Label>
                    <select
                      className="min-h-[44px] w-full rounded-md border border-line bg-surface px-3 text-[15px] text-ink"
                      id="approve-version-select"
                      onChange={(event) =>
                        setApproveVersionId(event.target.value)
                      }
                      value={approveVersionId || profile.latestVersion.id}
                    >
                      {profile.versions.map((ver) => (
                        <option key={ver.id} value={ver.id}>
                          v{ver.versionNumber} ·{' '}
                          {formatDateShort(ver.createdAt)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <Label className="mb-1.5" htmlFor="approve-scope-input">
                      {en.restrictions.editor.approveScopeLabel}
                    </Label>
                    <Input
                      aria-describedby={
                        approveError ? 'approve-scope-error' : undefined
                      }
                      aria-invalid={Boolean(approveError)}
                      className="font-mono"
                      id="approve-scope-input"
                      onChange={(event) => {
                        setApproveScopeId(event.target.value);
                        if (approveError) setApproveError(null);
                      }}
                      placeholder={en.restrictions.editor.scopeInputPlaceholder}
                      value={approveScopeId}
                    />
                  </div>
                </div>

                {approveError && (
                  <p
                    className="text-[13px] font-semibold text-danger"
                    id="approve-scope-error"
                    role="alert"
                  >
                    {approveError}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    loading={approving}
                    onClick={() => void handleApproveVersion()}
                    type="button"
                    variant="hero"
                  >
                    <ShieldCheck
                      aria-hidden="true"
                      className="size-4"
                      strokeWidth={2}
                    />
                    {approving
                      ? en.restrictions.editor.approvingButton
                      : en.restrictions.editor.approveButton}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Default mode selector */}
          <Card aria-labelledby="default-mode-heading">
            <CardContent className="flex flex-col gap-3">
              <h2
                className="text-[17px] leading-6 font-semibold text-ink"
                id="default-mode-heading"
              >
                {en.restrictions.editor.defaultModeHeading}
              </h2>

              <div
                aria-labelledby="default-mode-heading"
                className="grid grid-cols-1 gap-3 sm:grid-cols-2"
                role="radiogroup"
              >
                <button
                  aria-checked={draft.defaultMode === 'ALLOW_ALL'}
                  className={cn(
                    'flex min-h-[44px] flex-col gap-1 rounded-[10px] border p-4 text-left transition-colors',
                    draft.defaultMode === 'ALLOW_ALL'
                      ? 'border-2 border-indigo bg-indigo-soft'
                      : 'border-line bg-surface hover:bg-sand',
                    isReadOnly && 'cursor-not-allowed opacity-80',
                  )}
                  disabled={isReadOnly}
                  onClick={() =>
                    updateDraft((prev) => ({
                      ...prev,
                      defaultMode: 'ALLOW_ALL',
                    }))
                  }
                  role="radio"
                  type="button"
                >
                  <strong className="text-[15px] font-semibold text-ink">
                    {en.restrictions.editor.modeAllowTitle}
                  </strong>
                  <span className="text-[13px] leading-[19px] text-ink-2">
                    {en.restrictions.editor.modeAllowHint}
                  </span>
                </button>

                <button
                  aria-checked={draft.defaultMode === 'BLOCK_ALL'}
                  className={cn(
                    'flex min-h-[44px] flex-col gap-1 rounded-[10px] border p-4 text-left transition-colors',
                    draft.defaultMode === 'BLOCK_ALL'
                      ? 'border-2 border-indigo bg-indigo-soft'
                      : 'border-line bg-surface hover:bg-sand',
                    isReadOnly && 'cursor-not-allowed opacity-80',
                  )}
                  disabled={isReadOnly}
                  onClick={() =>
                    updateDraft((prev) => ({
                      ...prev,
                      defaultMode: 'BLOCK_ALL',
                    }))
                  }
                  role="radio"
                  type="button"
                >
                  <strong className="text-[15px] font-semibold text-ink">
                    {en.restrictions.editor.modeBlockTitle}
                  </strong>
                  <span className="text-[13px] leading-[19px] text-ink-2">
                    {en.restrictions.editor.modeBlockHint}
                  </span>
                </button>
              </div>
            </CardContent>
          </Card>

          {/* Blocked sites input (T16.67) */}
          {draft.defaultMode === 'ALLOW_ALL' && (
            <DomainRuleListInput
              domains={draft.blockedDomains}
              emptyText={en.restrictions.editor.blockedEmpty}
              field="blockedDomains"
              heading={en.restrictions.editor.blockedHeading}
              headingHint={en.restrictions.editor.blockedSubdomainHint}
              idPrefix="blocked-sites"
              inputLabel={en.restrictions.editor.blockedInputLabel}
              onAdd={(domain) => {
                setServerIssues((prev) =>
                  prev.filter((i) => i.field !== 'blockedDomains'),
                );
                updateDraft((prev) => ({
                  ...prev,
                  blockedDomains: [...prev.blockedDomains, domain],
                }));
              }}
              onRemove={(domain) => {
                setServerIssues((prev) =>
                  prev.filter(
                    (i) =>
                      i.field !== 'blockedDomains' ||
                      (i.normalizedValue ?? i.value).toLowerCase() !== domain,
                  ),
                );
                updateDraft((prev) => ({
                  ...prev,
                  blockedDomains: prev.blockedDomains.filter(
                    (d) => d !== domain,
                  ),
                }));
              }}
              otherDomains={draft.allowedDomains}
              placeholder={en.restrictions.editor.blockedInputPlaceholder}
              readOnly={isReadOnly}
              serverIssues={serverIssues}
              tone="danger"
            />
          )}

          {/* Allowed exceptions / allow-list input (T16.68) */}
          <DomainRuleListInput
            domains={draft.allowedDomains}
            emptyText={en.restrictions.editor.allowedEmpty}
            field="allowedDomains"
            heading={
              draft.defaultMode === 'ALLOW_ALL'
                ? en.restrictions.editor.allowedHeadingAllowMode
                : en.restrictions.editor.allowedHeadingBlockMode
            }
            idPrefix="allowed-sites"
            inputLabel={en.restrictions.editor.allowedInputLabel}
            onAdd={(domain) => {
              setServerIssues((prev) =>
                prev.filter((i) => i.field !== 'allowedDomains'),
              );
              updateDraft((prev) => ({
                ...prev,
                allowedDomains: [...prev.allowedDomains, domain],
              }));
            }}
            onRemove={(domain) => {
              setServerIssues((prev) =>
                prev.filter(
                  (i) =>
                    i.field !== 'allowedDomains' ||
                    (i.normalizedValue ?? i.value).toLowerCase() !== domain,
                ),
              );
              updateDraft((prev) => ({
                ...prev,
                allowedDomains: prev.allowedDomains.filter((d) => d !== domain),
              }));
            }}
            otherDomains={
              draft.defaultMode === 'BLOCK_ALL' ? [] : draft.blockedDomains
            }
            placeholder={en.restrictions.editor.allowedInputPlaceholder}
            readOnly={isReadOnly}
            serverIssues={serverIssues}
            tone="success"
          />
        </div>

        {/* Right notes sidebar matching AdminProfileEditor.dc.html */}
        <aside
          aria-label={en.restrictions.editor.notesAsideAriaLabel}
          className="flex flex-col gap-4"
        >
          <Card>
            <CardContent className="flex flex-col gap-2">
              <h2 className="text-[15px] font-semibold text-ink">
                {en.restrictions.editor.alwaysReachableHeading}
              </h2>
              <p className="text-[13px] leading-relaxed text-ink-2">
                {en.restrictions.editor.alwaysReachableBody}
              </p>
              <ul className="list-disc pl-5 font-mono text-[13px] text-ink">
                {protectedDisplayList.map((host) => (
                  <li key={host}>{host}</li>
                ))}
              </ul>
            </CardContent>
          </Card>

          {!isNew && profile && (
            <Card>
              <CardContent className="flex flex-col gap-2.5">
                <h2 className="text-[15px] font-semibold text-ink">
                  {en.restrictions.editor.versionHistoryHeading}
                </h2>
                {profile.versions.length === 0 ? (
                  <p className="text-[13px] text-ink-3">
                    {en.restrictions.editor.versionHistoryEmpty}
                  </p>
                ) : (
                  <ol className="flex flex-col gap-2">
                    {profile.versions.map((ver) => (
                      <li
                        className="rounded-md bg-paper px-3 py-2 text-xs"
                        key={ver.id}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <strong className="font-mono font-semibold text-ink">
                            v{ver.versionNumber}
                          </strong>
                          <span className="font-mono text-ink-3">
                            {formatDateShort(ver.createdAt)}{' '}
                            {formatTime24(ver.createdAt)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-ink-2">
                          {formatRuleSummary({
                            defaultMode: ver.content.defaultMode,
                            blockedCount: ver.content.blockedDomains.length,
                            allowedCount: ver.content.allowedDomains.length,
                          })}
                        </p>
                      </li>
                    ))}
                  </ol>
                )}
              </CardContent>
            </Card>
          )}

          <Card
            className="px-4 py-3.5 text-[13px] leading-relaxed"
            variant="info"
          >
            <strong className="font-semibold text-ink">
              {en.restrictions.editor.saveNeverAppliesTitle}
            </strong>{' '}
            {en.restrictions.editor.saveNeverAppliesBody}
          </Card>

          <Card
            className="px-4 py-3.5 text-[13px] leading-relaxed"
            variant="quiet"
          >
            <strong className="font-semibold text-ink">
              {en.restrictions.list.knownLimitsTitle}
            </strong>{' '}
            {en.restrictions.list.knownLimitsBody}
          </Card>
        </aside>
      </div>

      <ArchiveProfileDialog
        onConfirm={handleConfirmArchive}
        onOpenChange={setArchiveOpen}
        open={archiveOpen}
        profileName={profile?.name ?? null}
        submitting={archiving}
      />
    </form>
  );
}
