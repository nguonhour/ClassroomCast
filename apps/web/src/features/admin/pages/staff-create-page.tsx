import type {
  CreatedStaffRecord,
  InitialStaffRole,
} from '@classroomcast/shared';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, UserPlus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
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
import { AdminApiError, createStaffApi } from '../admin-api';
import { getRoleTone, isValidEmailAddress } from '../admin-helpers';

interface CreateFieldErrors {
  fullName?: string;
  username?: string;
  email?: string;
  password?: string;
  roles?: string;
}

const ASSIGNABLE_ROLES: readonly InitialStaffRole[] = ['TCH', 'NET'];

export function StaffCreatePage() {
  const copy = en.admin.createStaff;
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [roles, setRoles] = useState<InitialStaffRole[]>(['TCH']);
  const [fieldErrors, setFieldErrors] = useState<CreateFieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<CreatedStaffRecord | null>(null);

  function toggleRole(role: InitialStaffRole) {
    setRoles((prev) =>
      prev.includes(role)
        ? prev.filter((item) => item !== role)
        : [...prev, role],
    );
    setFieldErrors((prev) => ({ ...prev, roles: undefined }));
  }

  function validate(): CreateFieldErrors {
    const errors: CreateFieldErrors = {};
    const trimmedName = fullName.trim();
    const trimmedUsername = username.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      errors.fullName = copy.fullNameRequired;
    } else if (trimmedName.length > 200) {
      errors.fullName = copy.fullNameTooLong;
    }

    if (!trimmedUsername) {
      errors.username = copy.usernameRequired;
    } else if (trimmedUsername.length > 254) {
      errors.username = copy.usernameTooLong;
    }

    if (trimmedEmail && !isValidEmailAddress(trimmedEmail)) {
      errors.email = copy.emailInvalid;
    }

    if (!password) {
      errors.password = copy.passwordRequired;
    } else if (password.length < 12 || password.length > 128) {
      errors.password = copy.passwordLengthError;
    }

    if (roles.length === 0) {
      errors.roles = copy.rolesRequired;
    }

    return errors;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(null);
    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      const trimmedEmail = email.trim();
      const record = await createStaffApi({
        fullName: fullName.trim(),
        username: username.trim(),
        ...(trimmedEmail ? { email: trimmedEmail } : {}),
        password,
        roles,
      });
      setCreated(record);
      setPassword('');
    } catch (caught) {
      if (caught instanceof AdminApiError) {
        if (caught.code === 'STAFF_IDENTITY_EXISTS' || caught.status === 409) {
          setSubmitError(
            caught.code === 'STAFF_ROLE_UNAVAILABLE'
              ? copy.roleUnavailableError
              : copy.duplicateIdentityError,
          );
        } else if (caught.code === 'INVALID_REQUEST' || caught.status === 400) {
          setSubmitError(copy.invalidRequestError);
        } else if (caught.status === 403) {
          setSubmitError(en.admin.common.forbiddenBody);
        } else if (caught.status === 401) {
          setSubmitError(en.admin.common.sessionExpiredBody);
        } else {
          setSubmitError(copy.genericError);
        }
      } else {
        setSubmitError(copy.genericError);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function resetForAnother() {
    setCreated(null);
    setFullName('');
    setUsername('');
    setEmail('');
    setPassword('');
    setShowPassword(false);
    setRoles(['TCH']);
    setFieldErrors({});
    setSubmitError(null);
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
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
        <h1 className="text-[26px] leading-[34px] font-bold text-ink">
          {copy.title}
        </h1>
        <p className="text-sm leading-5 text-ink-2">{copy.subtitle}</p>
      </header>

      {created ? (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2.5 text-success">
              <CheckCircle2
                aria-hidden="true"
                className="size-5"
                strokeWidth={2}
              />
              <CardTitle>{copy.successTitle}</CardTitle>
            </div>
            <CardDescription>
              {copy.successBodyPrefix}{' '}
              <strong className="font-semibold text-ink">
                {created.fullName}
              </strong>{' '}
              (<span className="font-mono text-ink">{created.username}</span>).{' '}
              {copy.successBodySuffix}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5 pt-4">
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-paper p-4">
              <StatusChip label={en.admin.common.statusActive} tone="success" />
              {created.roles.map((role) => (
                <StatusChip key={role} label={role} tone={getRoleTone(role)} />
              ))}
              {created.email && (
                <span className="font-mono text-xs text-ink-2">
                  · {created.email}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button asChild variant="primary">
                <Link to={`/sys/users/${created.id}`}>
                  {copy.editCreatedButton}
                </Link>
              </Button>
              <Button
                onClick={resetForAnother}
                type="button"
                variant="secondary"
              >
                {copy.addAnotherButton}
              </Button>
              <Button asChild variant="ghost">
                <Link to="/sys/users">{copy.viewAllStaffButton}</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <form
          className="flex flex-col gap-6"
          noValidate
          onSubmit={(event) => void handleSubmit(event)}
        >
          {submitError && (
            <Card role="alert" variant="alert">
              <CardContent className="py-4 text-sm font-medium text-danger">
                {submitError}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>{copy.identitySection}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-5 pt-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="staff-full-name">{copy.fullNameLabel}</Label>
                <Input
                  aria-describedby={
                    fieldErrors.fullName
                      ? 'staff-full-name-error'
                      : 'staff-full-name-hint'
                  }
                  aria-invalid={Boolean(fieldErrors.fullName)}
                  autoComplete="name"
                  id="staff-full-name"
                  maxLength={200}
                  onChange={(event) => {
                    setFullName(event.target.value);
                    setFieldErrors((prev) => ({
                      ...prev,
                      fullName: undefined,
                    }));
                  }}
                  placeholder={copy.fullNamePlaceholder}
                  value={fullName}
                />
                {fieldErrors.fullName ? (
                  <p
                    className="text-[13px] font-medium text-danger"
                    id="staff-full-name-error"
                    role="alert"
                  >
                    {fieldErrors.fullName}
                  </p>
                ) : (
                  <p
                    className="text-[13px] text-ink-3"
                    id="staff-full-name-hint"
                  >
                    {copy.fullNameHint}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="staff-username">{copy.usernameLabel}</Label>
                <Input
                  aria-describedby={
                    fieldErrors.username
                      ? 'staff-username-error'
                      : 'staff-username-hint'
                  }
                  aria-invalid={Boolean(fieldErrors.username)}
                  autoComplete="username"
                  className="font-mono"
                  id="staff-username"
                  maxLength={254}
                  onChange={(event) => {
                    setUsername(event.target.value);
                    setFieldErrors((prev) => ({
                      ...prev,
                      username: undefined,
                    }));
                  }}
                  placeholder={copy.usernamePlaceholder}
                  value={username}
                />
                {fieldErrors.username ? (
                  <p
                    className="text-[13px] font-medium text-danger"
                    id="staff-username-error"
                    role="alert"
                  >
                    {fieldErrors.username}
                  </p>
                ) : (
                  <p
                    className="text-[13px] text-ink-3"
                    id="staff-username-hint"
                  >
                    {copy.usernameHint}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="staff-email">
                  {copy.emailLabel}{' '}
                  <span className="font-normal text-ink-3">
                    {copy.optionalTag}
                  </span>
                </Label>
                <Input
                  aria-describedby={
                    fieldErrors.email ? 'staff-email-error' : 'staff-email-hint'
                  }
                  aria-invalid={Boolean(fieldErrors.email)}
                  autoComplete="email"
                  className="font-mono"
                  id="staff-email"
                  maxLength={254}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setFieldErrors((prev) => ({ ...prev, email: undefined }));
                  }}
                  placeholder={copy.emailPlaceholder}
                  type="email"
                  value={email}
                />
                {fieldErrors.email ? (
                  <p
                    className="text-[13px] font-medium text-danger"
                    id="staff-email-error"
                    role="alert"
                  >
                    {fieldErrors.email}
                  </p>
                ) : (
                  <p className="text-[13px] text-ink-3" id="staff-email-hint">
                    {copy.emailHint}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="staff-password">{copy.passwordLabel}</Label>
                <div className="flex items-stretch gap-2">
                  <Input
                    aria-describedby={
                      fieldErrors.password
                        ? 'staff-password-error'
                        : 'staff-password-hint'
                    }
                    aria-invalid={Boolean(fieldErrors.password)}
                    autoComplete="new-password"
                    id="staff-password"
                    maxLength={128}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setFieldErrors((prev) => ({
                        ...prev,
                        password: undefined,
                      }));
                    }}
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                  />
                  <Button
                    aria-label={
                      showPassword
                        ? en.login.hidePassword
                        : en.login.showPassword
                    }
                    onClick={() => setShowPassword((prev) => !prev)}
                    type="button"
                    variant="secondary"
                  >
                    {showPassword ? (
                      <EyeOff
                        aria-hidden="true"
                        className="size-[18px]"
                        strokeWidth={2}
                      />
                    ) : (
                      <Eye
                        aria-hidden="true"
                        className="size-[18px]"
                        strokeWidth={2}
                      />
                    )}
                    <span>
                      {showPassword
                        ? en.login.hidePassword
                        : en.login.showPassword}
                    </span>
                  </Button>
                </div>
                {fieldErrors.password ? (
                  <p
                    className="text-[13px] font-medium text-danger"
                    id="staff-password-error"
                    role="alert"
                  >
                    {fieldErrors.password}
                  </p>
                ) : (
                  <p
                    className="text-[13px] text-ink-3"
                    id="staff-password-hint"
                  >
                    {copy.passwordHint}
                  </p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{copy.rolesSection}</CardTitle>
              <CardDescription>{copy.rolesHint}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 pt-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {ASSIGNABLE_ROLES.map((code) => {
                  const checked = roles.includes(code);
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

              {fieldErrors.roles && (
                <p className="text-[13px] font-medium text-danger" role="alert">
                  {fieldErrors.roles}
                </p>
              )}

              {roles.includes('NET') && (
                <div className="rounded-lg border border-info/30 bg-info-soft px-4 py-3 text-[13px] leading-[19px] text-ink">
                  {copy.netScopeWarning}
                </div>
              )}

              {/* TODO(D14): SYS role provisioning stays outside this form until governance is decided. */}
              <div className="rounded-lg bg-sand px-4 py-3 text-[13px] leading-[19px] text-ink-2">
                {copy.sysRoleNotice}
              </div>
            </CardContent>
          </Card>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <Button asChild variant="secondary">
              <Link to="/sys/users">{en.common.cancel}</Link>
            </Button>
            <Button loading={submitting} type="submit" variant="hero">
              {!submitting && (
                <UserPlus
                  aria-hidden="true"
                  className="size-[18px]"
                  strokeWidth={2}
                />
              )}
              {submitting ? copy.submittingButton : copy.submitButton}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
