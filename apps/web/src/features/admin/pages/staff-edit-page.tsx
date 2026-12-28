import type {
  InitialStaffRole,
  StaffAccountRecord,
  UpdateStaffRequest,
} from '@classroomcast/shared';
import { ArrowLeft, Ban, Lock, Save, ShieldCheck } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAuth } from '@/features/auth/auth-context';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  StatusChip,
} from '@/shared/ui';
import {
  AdminApiError,
  assignStaffRolesApi,
  disableStaffApi,
  listStaffApi,
  updateStaffApi,
} from '../admin-api';
import { getRoleTone, isValidEmailAddress } from '../admin-helpers';
import { DisableStaffDialog } from '../components/disable-staff-dialog';

const ASSIGNABLE_ROLES: readonly InitialStaffRole[] = ['TCH', 'NET'];

function extractAssignableRoles(roles: readonly string[]): InitialStaffRole[] {
  return ASSIGNABLE_ROLES.filter((code) => roles.includes(code));
}

function sameRoleSet(
  a: readonly InitialStaffRole[],
  b: readonly InitialStaffRole[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every((role) => b.includes(role));
}

interface StaffAccountEditorProps {
  account: StaffAccountRecord;
  isSelf: boolean;
  onAccountUpdated: (updated: StaffAccountRecord) => void;
}

function StaffAccountEditor({
  account,
  isSelf,
  onAccountUpdated,
}: StaffAccountEditorProps) {
  const copy = en.admin.editStaff;
  const [fullName, setFullName] = useState(account.fullName);
  const [email, setEmail] = useState(account.email ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [savingDetails, setSavingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [detailsSaved, setDetailsSaved] = useState<string | null>(null);

  const [selectedRoles, setSelectedRoles] = useState<InitialStaffRole[]>(() =>
    extractAssignableRoles(account.roles),
  );
  const [savingRoles, setSavingRoles] = useState(false);
  const [rolesError, setRolesError] = useState<string | null>(null);
  const [rolesSaved, setRolesSaved] = useState<string | null>(null);

  const [disableOpen, setDisableOpen] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const [disableError, setDisableError] = useState<string | null>(null);
  const [disabledNotice, setDisabledNotice] = useState<string | null>(null);

  const isActive = account.accountStatus === 'ACTIVE';
  const hasSysRole = account.roles.includes('SYS');

  const detailsDirty =
    fullName.trim() !== account.fullName ||
    (email.trim() || null) !== account.email;
  const rolesDirty = !sameRoleSet(
    selectedRoles,
    extractAssignableRoles(account.roles),
  );

  async function handleSaveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDetailsError(null);
    setDetailsSaved(null);
    setNameError(null);
    setEmailError(null);

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    let hasError = false;
    if (!trimmedName) {
      setNameError(en.admin.createStaff.fullNameRequired);
      hasError = true;
    } else if (trimmedName.length > 200) {
      setNameError(en.admin.createStaff.fullNameTooLong);
      hasError = true;
    }
    if (trimmedEmail && !isValidEmailAddress(trimmedEmail)) {
      setEmailError(en.admin.createStaff.emailInvalid);
      hasError = true;
    }
    if (hasError) return;

    const patch: UpdateStaffRequest = {};
    if (trimmedName !== account.fullName) {
      patch.fullName = trimmedName;
    }
    const nextEmail = trimmedEmail || null;
    if (nextEmail !== account.email) {
      patch.email = nextEmail;
    }

    if (Object.keys(patch).length === 0) {
      setDetailsSaved(copy.detailsUnchangedNote);
      return;
    }

    setSavingDetails(true);
    try {
      const updated = await updateStaffApi(account.id, patch);
      onAccountUpdated(updated);
      setFullName(updated.fullName);
      setEmail(updated.email ?? '');
      setDetailsSaved(copy.detailsSavedNotice);
    } catch (caught) {
      if (caught instanceof AdminApiError) {
        if (caught.code === 'STAFF_IDENTITY_EXISTS' || caught.status === 409) {
          setDetailsError(copy.duplicateEmailError);
        } else if (caught.status === 403) {
          setDetailsError(en.admin.common.forbiddenBody);
        } else if (caught.status === 401) {
          setDetailsError(en.admin.common.sessionExpiredBody);
        } else {
          setDetailsError(copy.genericError);
        }
      } else {
        setDetailsError(copy.genericError);
      }
    } finally {
      setSavingDetails(false);
    }
  }

  function toggleRole(role: InitialStaffRole) {
    setSelectedRoles((prev) =>
      prev.includes(role)
        ? prev.filter((item) => item !== role)
        : [...prev, role],
    );
    setRolesSaved(null);
    setRolesError(null);
  }

  async function handleSaveRoles(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setRolesError(null);
    setRolesSaved(null);

    setSavingRoles(true);
    try {
      const updated = await assignStaffRolesApi(account.id, {
        roles: selectedRoles,
      });
      onAccountUpdated(updated);
      setSelectedRoles(extractAssignableRoles(updated.roles));
      setRolesSaved(copy.rolesSavedNotice);
    } catch (caught) {
      if (caught instanceof AdminApiError) {
        if (caught.code === 'ROLE_ASSIGNMENT_DENIED' || caught.status === 403) {
          setRolesError(copy.roleDeniedError);
        } else if (caught.status === 401) {
          setRolesError(en.admin.common.sessionExpiredBody);
        } else {
          setRolesError(copy.genericError);
        }
      } else {
        setRolesError(copy.genericError);
      }
    } finally {
      setSavingRoles(false);
    }
  }

  async function handleConfirmDisable() {
    setDisableError(null);
    setDisabling(true);
    try {
      const updated = await disableStaffApi(account.id);
      onAccountUpdated(updated);
      setDisableOpen(false);
      setDisabledNotice(copy.disabledNotice);
    } catch (caught) {
      if (caught instanceof AdminApiError) {
        if (caught.code === 'CANNOT_DISABLE_SELF') {
          setDisableError(copy.cannotDisableSelfError);
        } else if (caught.status === 403) {
          setDisableError(en.admin.common.forbiddenBody);
        } else if (caught.status === 401) {
          setDisableError(en.admin.common.sessionExpiredBody);
        } else {
          setDisableError(copy.genericError);
        }
      } else {
        setDisableError(copy.genericError);
      }
    } finally {
      setDisabling(false);
    }
  }

  return (
    <>
      {disabledNotice && (
        <div
          aria-live="polite"
          className="rounded-lg border border-line bg-sand px-4 py-3 text-sm font-medium text-ink"
        >
          {disabledNotice}
        </div>
      )}

      {/* Account details (UI26) */}
      <Card>
        <CardHeader>
          <CardTitle>{copy.detailsSectionTitle}</CardTitle>
          <CardDescription>{copy.detailsSectionSubtitle}</CardDescription>
        </CardHeader>
        <CardContent className="pt-4">
          <form
            className="flex flex-col gap-5"
            noValidate
            onSubmit={(event) => void handleSaveDetails(event)}
          >
            <div className="flex flex-col gap-1">
              <span className="text-sm font-semibold text-ink">
                {copy.usernameReadonlyLabel}
              </span>
              <span className="font-mono text-sm text-ink-2">
                {account.username ?? en.admin.common.noUsernameRecorded}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="edit-staff-name">{copy.fullNameLabel}</Label>
                <Input
                  aria-describedby={
                    nameError ? 'edit-staff-name-error' : undefined
                  }
                  aria-invalid={Boolean(nameError)}
                  id="edit-staff-name"
                  maxLength={200}
                  onChange={(event) => {
                    setFullName(event.target.value);
                    setNameError(null);
                    setDetailsSaved(null);
                  }}
                  value={fullName}
                />
                {nameError && (
                  <p
                    className="text-[13px] font-medium text-danger"
                    id="edit-staff-name-error"
                    role="alert"
                  >
                    {nameError}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="edit-staff-email">{copy.emailLabel}</Label>
                <Input
                  aria-describedby={
                    emailError
                      ? 'edit-staff-email-error'
                      : 'edit-staff-email-hint'
                  }
                  aria-invalid={Boolean(emailError)}
                  className="font-mono"
                  id="edit-staff-email"
                  maxLength={254}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setEmailError(null);
                    setDetailsSaved(null);
                  }}
                  placeholder={en.admin.createStaff.emailPlaceholder}
                  type="email"
                  value={email}
                />
                {emailError ? (
                  <p
                    className="text-[13px] font-medium text-danger"
                    id="edit-staff-email-error"
                    role="alert"
                  >
                    {emailError}
                  </p>
                ) : (
                  <p
                    className="text-[13px] text-ink-3"
                    id="edit-staff-email-hint"
                  >
                    {copy.emailHint}
                  </p>
                )}
              </div>
            </div>

            {detailsError && (
              <p
                className="rounded-lg border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
                role="alert"
              >
                {detailsError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                aria-live="polite"
                className="text-sm font-medium text-success"
              >
                {detailsSaved}
              </div>
              <Button
                disabled={!detailsDirty || savingDetails}
                loading={savingDetails}
                type="submit"
                variant="primary"
              >
                {!savingDetails && (
                  <Save
                    aria-hidden="true"
                    className="size-[18px]"
                    strokeWidth={2}
                  />
                )}
                {savingDetails
                  ? copy.savingDetailsButton
                  : copy.saveDetailsButton}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Assigned roles (UI27) */}
      <Card>
        <CardHeader>
          <CardTitle>{copy.rolesSectionTitle}</CardTitle>
          <CardDescription>{copy.rolesSectionSubtitle}</CardDescription>
        </CardHeader>
        <CardContent className="pt-4">
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => void handleSaveRoles(event)}
          >
            {!isActive && (
              <div className="rounded-lg bg-sand px-4 py-3 text-[13px] text-ink-2">
                {copy.rolesDisabledAccountNote}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {ASSIGNABLE_ROLES.map((code) => {
                const checked = selectedRoles.includes(code);
                const roleInfo = en.roles[code];
                return (
                  <label
                    className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors ${
                      checked
                        ? 'border-indigo bg-indigo-soft/60'
                        : 'border-line bg-surface hover:bg-paper'
                    }`}
                    key={code}
                  >
                    <input
                      checked={checked}
                      className="mt-1 size-4 accent-indigo"
                      onChange={() => toggleRole(code)}
                      type="checkbox"
                    />
                    <span className="flex flex-col gap-1">
                      <span className="flex items-center gap-2">
                        <StatusChip label={code} tone={getRoleTone(code)} />
                        <span className="text-sm font-semibold text-ink">
                          {roleInfo.name}
                        </span>
                      </span>
                      <span className="text-[13px] leading-[19px] text-ink-2">
                        {roleInfo.portalDescription}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>

            {/* TODO(D14): SYS role assignment/revocation stays read-only here until governance is settled. */}
            <div className="flex items-start gap-3 rounded-lg border border-line bg-paper p-3.5">
              <Lock
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-ink-3"
                strokeWidth={2}
              />
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusChip label="SYS" tone={getRoleTone('SYS')} />
                  <span className="text-sm font-semibold text-ink">
                    {copy.sysRoleLockedLabel}
                  </span>
                </div>
                <p className="text-[13px] leading-[19px] text-ink-2">
                  {hasSysRole
                    ? copy.sysRoleLockedActiveNote
                    : copy.sysRoleLockedInactiveNote}
                </p>
              </div>
            </div>

            <p className="text-[13px] leading-[19px] text-ink-3">
              {copy.netScopeNote}
            </p>

            {rolesError && (
              <p
                className="rounded-lg border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
                role="alert"
              >
                {rolesError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                aria-live="polite"
                className="text-sm font-medium text-success"
              >
                {rolesSaved}
              </div>
              <Button
                disabled={!rolesDirty || savingRoles}
                loading={savingRoles}
                type="submit"
                variant="primary"
              >
                {!savingRoles && (
                  <ShieldCheck
                    aria-hidden="true"
                    className="size-[18px]"
                    strokeWidth={2}
                  />
                )}
                {savingRoles ? copy.savingRolesButton : copy.saveRolesButton}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Disable account (UI26) */}
      <Card variant={isActive && !isSelf ? 'default' : 'quiet'}>
        <CardHeader>
          <CardTitle>{copy.dangerSectionTitle}</CardTitle>
          <CardDescription>
            {!isActive
              ? copy.dangerSectionAlreadyDisabledBody
              : isSelf
                ? copy.dangerSectionSelfBody
                : copy.dangerSectionActiveBody}
          </CardDescription>
        </CardHeader>
        {isActive && !isSelf && (
          <CardContent className="pt-4">
            <Button
              onClick={() => {
                setDisableError(null);
                setDisableOpen(true);
              }}
              type="button"
              variant="danger"
            >
              <Ban aria-hidden="true" className="size-[18px]" strokeWidth={2} />
              {copy.disableButton}
            </Button>
          </CardContent>
        )}
      </Card>

      <DisableStaffDialog
        account={account}
        error={disableError}
        onConfirm={() => void handleConfirmDisable()}
        onOpenChange={(open) => {
          if (!disabling) {
            setDisableOpen(open);
          }
        }}
        open={disableOpen}
        submitting={disabling}
      />
    </>
  );
}

export function StaffEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  const copy = en.admin.editStaff;

  const [accounts, setAccounts] = useState<StaffAccountRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const reloadDirectory = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await listStaffApi();
      setAccounts(list);
    } catch (caught) {
      if (caught instanceof AdminApiError && caught.status === 403) {
        setLoadError(en.admin.common.forbiddenBody);
      } else if (caught instanceof AdminApiError && caught.status === 401) {
        setLoadError(en.admin.common.sessionExpiredBody);
      } else {
        setLoadError(en.admin.common.loadErrorBody);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void listStaffApi()
      .then((list) => {
        if (cancelled) return;
        setAccounts(list);
        setLoadError(null);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        if (caught instanceof AdminApiError && caught.status === 403) {
          setLoadError(en.admin.common.forbiddenBody);
        } else if (caught instanceof AdminApiError && caught.status === 401) {
          setLoadError(en.admin.common.sessionExpiredBody);
        } else {
          setLoadError(en.admin.common.loadErrorBody);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const account = accounts.find((item) => item.id === id) ?? null;
  const isSelf = Boolean(
    account && currentUser && account.id === currentUser.id,
  );
  const isActive = account?.accountStatus === 'ACTIVE';

  function handleAccountUpdated(updated: StaffAccountRecord) {
    setAccounts((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item)),
    );
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Link
            className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-indigo hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-saffron"
            to="/sys/users"
          >
            <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={2} />
            {copy.backToUsers}
          </Link>
          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {en.admin.eyebrow}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-[26px] leading-[34px] font-bold text-ink">
              {account ? account.fullName : copy.title}
            </h1>
            {account && (
              <StatusChip
                label={
                  isActive
                    ? en.admin.common.statusActive
                    : en.admin.common.statusDisabled
                }
                tone={isActive ? 'success' : 'neutral'}
              />
            )}
          </div>
          <p className="text-sm leading-5 text-ink-2">{copy.subtitle}</p>
        </div>

        {accounts.length > 1 && account && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="staff-switcher">{copy.switcherLabel}</Label>
            <select
              className="h-11 rounded-lg border border-line bg-surface px-3 text-sm text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-saffron"
              id="staff-switcher"
              onChange={(event) => {
                void navigate(`/sys/users/${event.target.value}`);
              }}
              value={account.id}
            >
              {accounts.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.fullName}
                  {item.username ? ` (${item.username})` : ''}
                </option>
              ))}
            </select>
          </div>
        )}
      </header>

      {loadError && (
        <Card role="alert" variant="alert">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex flex-col gap-1">
              <p className="text-[15px] font-semibold text-ink">
                {en.admin.common.loadErrorTitle}
              </p>
              <p className="text-sm text-ink-2">{loadError}</p>
            </div>
            <Button
              onClick={() => void reloadDirectory()}
              size="sm"
              type="button"
              variant="secondary"
            >
              {en.common.tryAgain}
            </Button>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <Card>
          <CardContent className="py-6 text-sm text-ink-3">
            {en.common.loading}
          </CardContent>
        </Card>
      ) : !account ? (
        <Card>
          <CardHeader>
            <CardTitle>{copy.notFoundTitle}</CardTitle>
            <CardDescription>{copy.notFoundBody}</CardDescription>
          </CardHeader>
          <CardContent className="pt-4">
            <Button asChild variant="secondary">
              <Link to="/sys/users">{copy.backToUsers}</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <StaffAccountEditor
          account={account}
          isSelf={isSelf}
          key={account.id}
          onAccountUpdated={handleAccountUpdated}
        />
      )}
    </div>
  );
}
