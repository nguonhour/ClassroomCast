import type { AdmissionMode, ClassroomRecord } from '@classroomcast/shared';
import { ArrowLeft } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ProfileSelectorPreview } from '@/features/restrictions/components/profile-selector-preview';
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
import { useClassrooms } from '../classroom-context';

/**
 * UI04 · New class (TeacherCreate.dc.html) — T13.24, T13.25, T13.26, T13.27.
 * Includes capacity validation (1–150), admission mode radio cards (MANUAL/AUTO),
 * live API scope/profile lists, and Summary panel.
 */
export function CreateClassroomPage() {
  const { classrooms, scopes, profiles, optionsAvailable, createClassroom } =
    useClassrooms();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selectedScopeId, setSelectedScopeId] = useState<string>('');
  const [capacityText, setCapacityText] = useState('45');
  const [admissionMode, setAdmissionMode] = useState<AdmissionMode>('MANUAL');
  const [policyProfileId, setPolicyProfileId] = useState<string>('none');

  const [triedSubmit, setTriedSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [createdClassroom, setCreatedClassroom] =
    useState<ClassroomRecord | null>(null);

  const effectiveScopeId =
    selectedScopeId && scopes.some((s) => s.id === selectedScopeId)
      ? selectedScopeId
      : (scopes[0]?.id ?? '');
  const selectedScope =
    scopes.find((s) => s.id === effectiveScopeId) ?? scopes[0] ?? null;

  const parsedCapacity = Number(capacityText);
  const isValidCapacity =
    capacityText.trim() !== '' &&
    Number.isInteger(parsedCapacity) &&
    parsedCapacity >= 1 &&
    parsedCapacity <= 150;

  const titleError = triedSubmit && !title.trim();
  const capacityError = triedSubmit && !isValidCapacity;
  const errorCount = (titleError ? 1 : 0) + (capacityError ? 1 : 0);

  const activeOnSelectedScope = effectiveScopeId
    ? classrooms.find(
        (c) =>
          c.scopeId === effectiveScopeId &&
          (c.classroomState === 'CREATED' ||
            c.classroomState === 'OPEN' ||
            c.classroomState === 'ENDING'),
      )
    : undefined;

  const selectedProfile =
    policyProfileId === 'none'
      ? null
      : (profiles.find((p) => p.id === policyProfileId) ?? null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTriedSubmit(true);
    setSubmitError(null);

    if (!title.trim() || !isValidCapacity) {
      return;
    }

    if (!effectiveScopeId) {
      setSubmitError(
        optionsAvailable
          ? en.classroom.form.allKitsBusyBody
          : en.classroom.actionNotAvailableNote,
      );
      return;
    }

    setSubmitting(true);
    const result = await createClassroom({
      title: title.trim(),
      description: description.trim() || undefined,
      capacity: parsedCapacity,
      scopeId: effectiveScopeId,
      policyProfileId: selectedProfile?.id ?? null,
      admissionMode,
    });
    setSubmitting(false);

    if (result.status === 'ok') {
      setCreatedClassroom(result.classroom);
      return;
    }
    if (result.status === 'not_implemented') {
      setSubmitError(en.classroom.actionNotAvailableNote);
      return;
    }
    if (result.status === 'unauthorized') {
      setSubmitError(en.classroom.unauthorizedNote);
      return;
    }
    setSubmitError(result.message);
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex flex-col gap-1">
        <Link
          className="inline-flex items-center gap-1.5 self-start text-[13px] font-medium text-indigo no-underline hover:underline"
          to="/teacher"
        >
          <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={2} />
          {en.classroom.backToMyClasses}
        </Link>
        <h1 className="text-[26px] leading-[34px] font-bold text-ink">
          {en.classroom.form.createTitle}
        </h1>
        <p className="text-sm text-ink-2">{en.classroom.form.createSubtitle}</p>
      </header>

      {createdClassroom ? (
        <Card className="max-w-3xl" role="status" variant="success">
          <CardContent className="flex flex-col items-start gap-3">
            <StatusChip label={en.classroom.form.createdBadge} tone="success" />
            <h2 className="text-lg font-bold text-ink">
              {createdClassroom.title}
            </h2>
            <p className="text-sm leading-relaxed text-ink-2">
              {createdClassroom.scopeName} · {createdClassroom.capacity} seats ·{' '}
              {createdClassroom.admissionMode === 'MANUAL'
                ? en.classroom.admissionManualLabel
                : en.classroom.admissionAutoLabel}{' '}
              ·{' '}
              {createdClassroom.policyProfileName ??
                en.classroom.noRestrictionsOption}
              . {en.classroom.form.createdNote}
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Button asChild variant="primary">
                <Link to={`/teacher/classes/${createdClassroom.id}`}>
                  {en.classroom.form.seeJoinInfo}
                </Link>
              </Button>
              <Button asChild variant="secondary">
                <Link to="/teacher">{en.classroom.backToMyClasses}</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <form
          className="flex flex-col gap-5"
          noValidate
          onSubmit={handleSubmit}
        >
          {!optionsAvailable && (
            <Card className="max-w-3xl" role="status" variant="info">
              <CardContent className="flex flex-col gap-1">
                <p className="text-sm font-semibold text-ink">
                  {en.classroom.form.scopesNotReadyTitle}
                </p>
                <p className="text-sm leading-relaxed text-ink-2">
                  {en.classroom.form.scopesNotReadyBody}
                </p>
              </CardContent>
            </Card>
          )}

          {optionsAvailable && scopes.length === 0 && (
            <Card className="max-w-3xl" role="status" variant="info">
              <CardContent className="flex flex-col gap-1">
                <p className="text-sm font-semibold text-ink">
                  {en.classroom.form.allKitsBusyTitle}
                </p>
                <p className="text-sm leading-relaxed text-ink-2">
                  {en.classroom.form.allKitsBusyBody}
                </p>
              </CardContent>
            </Card>
          )}

          {errorCount > 0 && (
            <Card
              className="max-w-3xl px-4 py-3 text-sm"
              role="alert"
              variant="alert"
            >
              <strong className="font-semibold text-ink">
                {en.classroom.form.fixErrorsPrefix} {errorCount}{' '}
                {en.classroom.form.fixErrorsSuffix}
              </strong>
            </Card>
          )}

          {submitError && (
            <Card
              className="max-w-3xl px-4 py-3 text-sm"
              role="alert"
              variant="alert"
            >
              <strong className="font-semibold text-ink">{submitError}</strong>
            </Card>
          )}

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="flex flex-col gap-5">
              {/* About the class */}
              <Card>
                <CardContent className="flex flex-col gap-4">
                  <h2 className="text-[17px] leading-6 font-semibold text-ink">
                    {en.classroom.form.aboutSection}
                  </h2>

                  <div>
                    <Label className="mb-1.5" htmlFor="class-title">
                      {en.classroom.form.titleLabel}
                    </Label>
                    <Input
                      aria-describedby={
                        titleError ? 'class-title-error' : undefined
                      }
                      aria-invalid={titleError}
                      id="class-title"
                      maxLength={200}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={en.classroom.form.titlePlaceholder}
                      value={title}
                    />
                    {titleError && (
                      <p
                        className="mt-1.5 text-[13px] font-semibold text-danger"
                        id="class-title-error"
                      >
                        {en.classroom.form.titleRequired}
                      </p>
                    )}
                  </div>

                  <div>
                    <Label className="mb-1.5" htmlFor="class-description">
                      {en.classroom.form.descriptionLabel}{' '}
                      <span className="font-normal text-ink-3">
                        {en.classroom.form.optionalTag}
                      </span>
                    </Label>
                    <textarea
                      className="min-h-[88px] w-full resize-y rounded-md border border-line bg-surface px-3 py-2.5 text-[15px] leading-[22px] text-ink placeholder:text-ink-3"
                      id="class-description"
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={en.classroom.form.descriptionPlaceholder}
                      value={description}
                    />
                  </div>
                </CardContent>
              </Card>

              {/* Scope and capacity (T13.25) */}
              <Card>
                <CardContent className="flex flex-col gap-4">
                  <h2 className="text-[17px] leading-6 font-semibold text-ink">
                    {en.classroom.form.whereSection}
                  </h2>

                  <div>
                    <Label className="mb-1.5" htmlFor="class-scope">
                      {en.classroom.form.scopeLabel}
                    </Label>
                    <select
                      className="min-h-[44px] w-full rounded-md border border-line bg-surface px-3 text-[15px] text-ink disabled:bg-sand disabled:text-ink-3"
                      disabled={scopes.length === 0}
                      id="class-scope"
                      onChange={(e) => {
                        setSelectedScopeId(e.target.value);
                        setSubmitError(null);
                      }}
                      value={effectiveScopeId}
                    >
                      {scopes.length === 0 ? (
                        <option value="">
                          {optionsAvailable
                            ? en.classroom.form.allKitsBusyOption
                            : en.classroom.form.noKitsOption}
                        </option>
                      ) : (
                        scopes.map((scope) => (
                          <option key={scope.id} value={scope.id}>
                            {scope.name} · {scope.networkSelector}
                          </option>
                        ))
                      )}
                    </select>
                    {activeOnSelectedScope && selectedScope ? (
                      <p className="mt-1.5 text-[13px] font-semibold text-warning">
                        {selectedScope.name} currently has an active class (“
                        {activeOnSelectedScope.title}”). End or cancel it before
                        creating another on this kit.
                      </p>
                    ) : (
                      <p className="mt-1.5 text-[13px] text-ink-3">
                        {en.classroom.form.scopeHint}
                      </p>
                    )}
                  </div>

                  <div>
                    <Label className="mb-1.5" htmlFor="class-capacity">
                      {en.classroom.form.capacityLabel}
                    </Label>
                    <Input
                      aria-describedby={
                        capacityError
                          ? 'class-capacity-error'
                          : 'class-capacity-hint'
                      }
                      aria-invalid={capacityError}
                      className="max-w-[160px]"
                      id="class-capacity"
                      inputMode="numeric"
                      max={150}
                      min={1}
                      onChange={(e) => setCapacityText(e.target.value)}
                      type="number"
                      value={capacityText}
                    />
                    {capacityError ? (
                      <p
                        className="mt-1.5 text-[13px] font-semibold text-danger"
                        id="class-capacity-error"
                      >
                        {en.classroom.form.capacityError}
                      </p>
                    ) : (
                      <p
                        className="mt-1.5 text-[13px] text-ink-3"
                        id="class-capacity-hint"
                      >
                        {en.classroom.form.capacityHint}
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Admission mode selector (T13.26) */}
              <Card>
                <CardContent className="flex flex-col gap-3.5">
                  <h2
                    className="text-[17px] leading-6 font-semibold text-ink"
                    id="admission-mode-heading"
                  >
                    {en.classroom.form.admissionSection}
                  </h2>

                  <div
                    aria-labelledby="admission-mode-heading"
                    className="grid grid-cols-1 gap-3 sm:grid-cols-2"
                    role="radiogroup"
                  >
                    <button
                      aria-checked={admissionMode === 'MANUAL'}
                      className={cn(
                        'flex min-h-[44px] flex-col gap-1 rounded-[10px] border p-4 text-left transition-colors',
                        admissionMode === 'MANUAL'
                          ? 'border-2 border-indigo bg-indigo-soft'
                          : 'border-line bg-surface hover:bg-sand',
                      )}
                      onClick={() => setAdmissionMode('MANUAL')}
                      role="radio"
                      type="button"
                    >
                      <strong className="text-[15px] font-semibold text-ink">
                        {en.classroom.admissionManualLabel}
                      </strong>
                      <span className="text-[13px] leading-[19px] text-ink-2">
                        {en.classroom.admissionManualHint}
                      </span>
                    </button>

                    <button
                      aria-checked={admissionMode === 'AUTO'}
                      className={cn(
                        'flex min-h-[44px] flex-col gap-1 rounded-[10px] border p-4 text-left transition-colors',
                        admissionMode === 'AUTO'
                          ? 'border-2 border-indigo bg-indigo-soft'
                          : 'border-line bg-surface hover:bg-sand',
                      )}
                      onClick={() => setAdmissionMode('AUTO')}
                      role="radio"
                      type="button"
                    >
                      <strong className="text-[15px] font-semibold text-ink">
                        {en.classroom.admissionAutoLabel}
                      </strong>
                      <span className="text-[13px] leading-[19px] text-ink-2">
                        {en.classroom.admissionAutoHint}
                      </span>
                    </button>
                  </div>

                  <p className="text-[13px] text-ink-3">
                    {en.classroom.admissionRuleNote}
                  </p>
                </CardContent>
              </Card>

              {/* Website restrictions (optional) */}
              <Card>
                <CardContent className="flex flex-col gap-3.5">
                  <h2 className="text-[17px] leading-6 font-semibold text-ink">
                    {en.classroom.form.restrictionsSection}{' '}
                    <span className="text-sm font-normal text-ink-3">
                      {en.classroom.form.optionalTag}
                    </span>
                  </h2>

                  <div>
                    <Label className="mb-1.5" htmlFor="class-profile">
                      {en.classroom.form.profileLabel}
                    </Label>
                    <select
                      className="min-h-[44px] w-full rounded-md border border-line bg-surface px-3 text-[15px] text-ink"
                      id="class-profile"
                      onChange={(e) => setPolicyProfileId(e.target.value)}
                      value={policyProfileId}
                    >
                      <option value="none">
                        {en.classroom.noRestrictionsOption}
                      </option>
                      {profiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.name} (v{profile.versionNumber})
                        </option>
                      ))}
                    </select>
                    <p className="mt-1.5 text-[13px] text-ink-3">
                      {en.classroom.form.profileHint}{' '}
                      <Link
                        className="font-medium text-indigo underline-offset-2 hover:underline"
                        to="/teacher/restrictions"
                      >
                        {en.restrictions.selector.viewAllLink}
                      </Link>
                    </p>
                    <ProfileSelectorPreview profile={selectedProfile} />
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Summary sidebar */}
            <aside aria-label={en.classroom.form.summaryEyebrow}>
              <Card>
                <CardContent className="flex flex-col gap-3.5">
                  <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
                    {en.classroom.form.summaryEyebrow}
                  </p>
                  <p className="text-base font-bold text-ink">
                    {title.trim() || en.classroom.form.untitledPreview}
                  </p>

                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
                    <dt className="text-ink-3">
                      {en.classroom.form.summaryNetwork}
                    </dt>
                    <dd className="text-ink">{selectedScope?.name ?? '—'}</dd>

                    <dt className="text-ink-3">
                      {en.classroom.form.summarySeats}
                    </dt>
                    <dd className="text-ink">
                      {isValidCapacity ? parsedCapacity : '—'}
                    </dd>

                    <dt className="text-ink-3">
                      {en.classroom.form.summaryAdmission}
                    </dt>
                    <dd className="text-ink">
                      {admissionMode === 'MANUAL'
                        ? en.classroom.admissionManualLabel
                        : en.classroom.admissionAutoLabel}
                    </dd>

                    <dt className="text-ink-3">
                      {en.classroom.form.summaryRestrictions}
                    </dt>
                    <dd className="text-ink">
                      {selectedProfile?.name ??
                        en.classroom.noRestrictionsOption}
                    </dd>
                  </dl>

                  <div className="rounded-lg bg-sand p-3 text-[13px] leading-[19px] text-ink-2">
                    <strong className="font-semibold text-ink">
                      {en.classroom.form.whatNextTitle}
                    </strong>
                    <ol className="mt-1.5 flex list-decimal flex-col gap-1 pl-4">
                      {en.classroom.form.whatNextSteps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  </div>

                  <Button
                    className="w-full"
                    loading={submitting}
                    type="submit"
                    variant="hero"
                  >
                    {submitting
                      ? en.classroom.form.submittingCreate
                      : en.classroom.form.submitCreate}
                  </Button>

                  <Button asChild className="w-full" variant="ghost">
                    <Link to="/teacher">{en.common.cancel}</Link>
                  </Button>
                </CardContent>
              </Card>
            </aside>
          </div>
        </form>
      )}
    </div>
  );
}
