import type { AppSettings, AppSettingsResponse } from '@classroomcast/shared';
import { RefreshCw, Save } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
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
  getAppSettingsApi,
  updateAppSettingsApi,
} from '../admin-api';
import { formatAdminDateTime } from '../admin-helpers';

export function AppSettingsPage() {
  const copy = en.admin.settings;
  const [saved, setSaved] = useState<AppSettingsResponse | null>(null);
  const [capacityInput, setCapacityInput] = useState('45');
  const [admissionMode, setAdmissionMode] =
    useState<AppSettings['defaultAdmissionMode']>('MANUAL');
  const [askStudentRef, setAskStudentRef] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [capacityError, setCapacityError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const applyResponse = useCallback((data: AppSettingsResponse) => {
    setSaved(data);
    setCapacityInput(String(data.defaultCapacity));
    setAdmissionMode(data.defaultAdmissionMode);
    setAskStudentRef(data.askStudentReference);
    setCapacityError(null);
  }, []);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setSaveError(null);
    try {
      const response = await getAppSettingsApi();
      applyResponse(response);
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
  }, [applyResponse]);

  useEffect(() => {
    let cancelled = false;
    void getAppSettingsApi()
      .then((response) => {
        if (cancelled) return;
        applyResponse(response);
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
  }, [applyResponse]);

  const parsedCapacity = Number(capacityInput.trim());
  const isDirty = Boolean(
    saved &&
    (capacityInput.trim() !== String(saved.defaultCapacity) ||
      admissionMode !== saved.defaultAdmissionMode ||
      askStudentRef !== saved.askStudentReference),
  );

  function handleDiscard() {
    if (!saved) return;
    applyResponse(saved);
    setSaveError(null);
    setSavedBanner(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!saved) return;
    setSaveError(null);
    setSavedBanner(null);
    setCapacityError(null);

    if (
      !capacityInput.trim() ||
      !Number.isInteger(parsedCapacity) ||
      parsedCapacity < 1 ||
      parsedCapacity > 150
    ) {
      setCapacityError(copy.capacityError);
      return;
    }

    setSaving(true);
    try {
      const updated = await updateAppSettingsApi({
        defaultCapacity: parsedCapacity,
        defaultAdmissionMode: admissionMode,
        askStudentReference: askStudentRef,
      });
      applyResponse(updated);
      setSavedBanner(copy.savedNotice);
    } catch (caught) {
      if (caught instanceof AdminApiError && caught.status === 403) {
        setSaveError(en.admin.common.forbiddenBody);
      } else if (caught instanceof AdminApiError && caught.status === 401) {
        setSaveError(en.admin.common.sessionExpiredBody);
      } else {
        setSaveError(copy.saveError);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase">
            {en.admin.eyebrow}
          </p>
          <h1 className="text-[26px] leading-[34px] font-bold text-ink">
            {copy.title}
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-5 text-ink-2">
            {copy.subtitle}
          </p>
        </div>

        <Button
          disabled={loading}
          onClick={() => void loadSettings()}
          type="button"
          variant="secondary"
        >
          <RefreshCw
            aria-hidden="true"
            className="size-[18px]"
            strokeWidth={2}
          />
          {en.admin.common.refreshButton}
        </Button>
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
              onClick={() => void loadSettings()}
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
      ) : saved ? (
        <form
          className="flex flex-col gap-6"
          noValidate
          onSubmit={(event) => void handleSubmit(event)}
        >
          {saveError && (
            <Card role="alert" variant="alert">
              <CardContent className="py-4 text-sm font-medium text-danger">
                {saveError}
              </CardContent>
            </Card>
          )}

          {savedBanner && (
            <div
              aria-live="polite"
              className="rounded-lg border border-success/30 bg-success-soft px-4 py-3 text-sm font-medium text-success"
            >
              {savedBanner}
            </div>
          )}

          <Card>
            <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <CardTitle>{copy.defaultsSectionTitle}</CardTitle>
                <CardDescription>
                  {copy.defaultsSectionSubtitle}
                </CardDescription>
              </div>
              {isDirty && (
                <StatusChip label={copy.unsavedNotice} tone="warning" />
              )}
            </CardHeader>

            <CardContent className="flex flex-col gap-6 pt-4">
              <div className="flex max-w-xs flex-col gap-1.5">
                <Label htmlFor="settings-default-capacity">
                  {copy.capacityLabel}
                </Label>
                <Input
                  aria-describedby={
                    capacityError
                      ? 'settings-capacity-error'
                      : 'settings-capacity-hint'
                  }
                  aria-invalid={Boolean(capacityError)}
                  className="font-mono"
                  id="settings-default-capacity"
                  inputMode="numeric"
                  max={150}
                  min={1}
                  onChange={(event) => {
                    setCapacityInput(event.target.value);
                    setCapacityError(null);
                    setSavedBanner(null);
                  }}
                  type="number"
                  value={capacityInput}
                />
                {capacityError ? (
                  <p
                    className="text-[13px] font-medium text-danger"
                    id="settings-capacity-error"
                    role="alert"
                  >
                    {capacityError}
                  </p>
                ) : (
                  <p
                    className="text-[13px] text-ink-3"
                    id="settings-capacity-hint"
                  >
                    {copy.capacityHint}
                  </p>
                )}
              </div>

              <fieldset className="flex flex-col gap-2.5">
                <legend className="text-sm font-semibold text-ink">
                  {copy.admissionLabel}
                </legend>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {(
                    [
                      {
                        value: 'MANUAL',
                        title: copy.admissionManualTitle,
                        hint: copy.admissionManualHint,
                      },
                      {
                        value: 'AUTO',
                        title: copy.admissionAutoTitle,
                        hint: copy.admissionAutoHint,
                      },
                    ] as const
                  ).map((option) => {
                    const checked = admissionMode === option.value;
                    return (
                      <label
                        className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors ${
                          checked
                            ? 'border-indigo bg-indigo-soft/60'
                            : 'border-line bg-surface hover:bg-paper'
                        }`}
                        key={option.value}
                      >
                        <input
                          checked={checked}
                          className="mt-1 size-4 accent-indigo"
                          name="defaultAdmissionMode"
                          onChange={() => {
                            setAdmissionMode(option.value);
                            setSavedBanner(null);
                          }}
                          type="radio"
                          value={option.value}
                        />
                        <span className="flex flex-col gap-1">
                          <span className="text-sm font-semibold text-ink">
                            {option.title}
                          </span>
                          <span className="text-[13px] leading-[19px] text-ink-2">
                            {option.hint}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-line bg-paper p-3.5">
                <input
                  checked={askStudentRef}
                  className="mt-1 size-4 accent-indigo"
                  onChange={(event) => {
                    setAskStudentRef(event.target.checked);
                    setSavedBanner(null);
                  }}
                  type="checkbox"
                />
                <span className="flex flex-col gap-1">
                  <span className="text-sm font-semibold text-ink">
                    {copy.studentRefLabel}
                  </span>
                  <span className="text-[13px] leading-[19px] text-ink-2">
                    {copy.studentRefHint}
                  </span>
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-sand pt-4">
                <p className="text-xs text-ink-3">
                  {saved.updatedBy
                    ? `${copy.lastUpdatedPrefix} ${formatAdminDateTime(saved.updatedAt)} ${copy.lastUpdatedByPrefix} ${saved.updatedBy.fullName}`
                    : copy.neverUpdatedNote}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    disabled={!isDirty || saving}
                    onClick={handleDiscard}
                    type="button"
                    variant="secondary"
                  >
                    {copy.discardButton}
                  </Button>
                  <Button
                    disabled={!isDirty || saving}
                    loading={saving}
                    type="submit"
                    variant="hero"
                  >
                    {!saving && (
                      <Save
                        aria-hidden="true"
                        className="size-[18px]"
                        strokeWidth={2}
                      />
                    )}
                    {saving ? copy.savingButton : copy.saveButton}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{copy.fixedRulesTitle}</CardTitle>
              <CardDescription>{copy.fixedRulesSubtitle}</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3 pt-4 md:grid-cols-3">
              {copy.fixedRules.map((rule) => (
                <div
                  className="flex flex-col gap-1 rounded-lg bg-paper p-4"
                  key={rule.label}
                >
                  <span className="text-xs font-semibold text-ink-3">
                    {rule.label}
                  </span>
                  <span className="text-[15px] font-bold text-ink">
                    {rule.value}
                  </span>
                  <p className="mt-0.5 text-[13px] leading-[19px] text-ink-2">
                    {rule.note}
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* TODO(D13): Audit log retention window is undecided and configured on the server. */}
          <Card variant="quiet">
            <CardHeader>
              <CardTitle>{copy.recordsNoticeTitle}</CardTitle>
              <CardDescription>{copy.recordsNoticeBody}</CardDescription>
            </CardHeader>
            <CardContent className="pt-2" />
          </Card>
        </form>
      ) : null}
    </div>
  );
}
