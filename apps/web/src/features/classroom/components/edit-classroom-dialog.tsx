import type {
  AdmissionMode,
  ClassroomRecord,
  PolicyProfileOption,
  UpdateClassroomRequest,
} from '@classroomcast/shared';
import { useState, type FormEvent } from 'react';
import { ProfileSelectorPreview } from '@/features/restrictions/components/profile-selector-preview';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@/shared/ui';

export interface EditClassroomDialogProps {
  classroom: ClassroomRecord;
  profiles: readonly PolicyProfileOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (patch: UpdateClassroomRequest) => Promise<string | null>;
}

/**
 * Edit classroom form dialog (T13.29).
 * Validates title and seat capacity (1–150 and >= current admitted count).
 */
export function EditClassroomDialog({
  classroom,
  profiles,
  open,
  onOpenChange,
  onSave,
}: EditClassroomDialogProps) {
  const [title, setTitle] = useState(classroom.title);
  const [description, setDescription] = useState(classroom.description ?? '');
  const [capacityText, setCapacityText] = useState(String(classroom.capacity));
  const [admissionMode, setAdmissionMode] = useState<AdmissionMode>(
    classroom.admissionMode,
  );
  const [policyProfileId, setPolicyProfileId] = useState<string>(
    classroom.policyProfileId ?? 'none',
  );
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const admittedCount = classroom.participants.filter(
    (p) => p.admissionState === 'ADMITTED',
  ).length;
  const parsedCapacity = Number(capacityText);
  const capacityRangeInvalid =
    capacityText.trim() === '' ||
    !Number.isInteger(parsedCapacity) ||
    parsedCapacity < 1 ||
    parsedCapacity > 150;
  const capacityBelowAdmitted =
    !capacityRangeInvalid && parsedCapacity < admittedCount;

  const titleError = tried && !title.trim();
  const capacityError =
    tried && (capacityRangeInvalid || capacityBelowAdmitted);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    setSaveError(null);
    if (!title.trim() || capacityRangeInvalid || capacityBelowAdmitted) {
      return;
    }

    setSaving(true);
    const patch: UpdateClassroomRequest = {
      title: title.trim(),
      description: description.trim() || null,
      capacity: parsedCapacity,
      admissionMode,
      ...(classroom.classroomState === 'CREATED'
        ? {
            policyProfileId:
              policyProfileId === 'none' ? null : policyProfileId,
          }
        : {}),
    };
    const errorMessage = await onSave(patch);
    setSaving(false);

    if (errorMessage) {
      setSaveError(errorMessage);
      return;
    }
    onOpenChange(false);
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{en.classroom.detail.editDialogTitle}</DialogTitle>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={handleSubmit}
        >
          {saveError && (
            <Card
              className="px-3.5 py-2.5 text-sm"
              role="alert"
              variant="alert"
            >
              <strong className="font-semibold text-ink">{saveError}</strong>
            </Card>
          )}

          <div>
            <Label className="mb-1.5" htmlFor="edit-class-title">
              {en.classroom.form.titleLabel}
            </Label>
            <Input
              aria-describedby={titleError ? 'edit-title-error' : undefined}
              aria-invalid={titleError}
              id="edit-class-title"
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
              value={title}
            />
            {titleError && (
              <p
                className="mt-1.5 text-[13px] font-semibold text-danger"
                id="edit-title-error"
              >
                {en.classroom.form.titleRequired}
              </p>
            )}
          </div>

          <div>
            <Label className="mb-1.5" htmlFor="edit-class-description">
              {en.classroom.form.descriptionLabel}{' '}
              <span className="font-normal text-ink-3">
                {en.classroom.form.optionalTag}
              </span>
            </Label>
            <textarea
              className="min-h-[80px] w-full resize-y rounded-md border border-line bg-surface px-3 py-2 text-[15px] text-ink"
              id="edit-class-description"
              onChange={(e) => setDescription(e.target.value)}
              value={description}
            />
          </div>

          <div>
            <Label className="mb-1.5" htmlFor="edit-class-capacity">
              {en.classroom.form.capacityLabel}
            </Label>
            <Input
              aria-describedby={
                capacityError ? 'edit-capacity-error' : undefined
              }
              aria-invalid={capacityError}
              className="max-w-[160px]"
              id="edit-class-capacity"
              max={150}
              min={Math.max(1, admittedCount)}
              onChange={(e) => setCapacityText(e.target.value)}
              type="number"
              value={capacityText}
            />
            {capacityError && (
              <p
                className="mt-1.5 text-[13px] font-semibold text-danger"
                id="edit-capacity-error"
              >
                {capacityBelowAdmitted
                  ? en.classroom.form.capacityBelowAdmitted
                  : en.classroom.form.capacityError}
              </p>
            )}
          </div>

          <div>
            <Label className="mb-1.5" htmlFor="edit-class-admission">
              {en.classroom.form.admissionSection}
            </Label>
            <select
              className="min-h-[44px] w-full rounded-md border border-line bg-surface px-3 text-[15px] text-ink"
              id="edit-class-admission"
              onChange={(e) =>
                setAdmissionMode(e.target.value as AdmissionMode)
              }
              value={admissionMode}
            >
              <option value="MANUAL">
                {en.classroom.admissionManualLabel}
              </option>
              <option value="AUTO">{en.classroom.admissionAutoLabel}</option>
            </select>
          </div>

          {classroom.classroomState === 'CREATED' && (
            <div>
              <Label className="mb-1.5" htmlFor="edit-class-profile">
                {en.classroom.form.profileLabel}
              </Label>
              <select
                className="min-h-[44px] w-full rounded-md border border-line bg-surface px-3 text-[15px] text-ink"
                id="edit-class-profile"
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
              <ProfileSelectorPreview
                profile={
                  policyProfileId === 'none'
                    ? null
                    : (profiles.find((p) => p.id === policyProfileId) ?? null)
                }
              />
            </div>
          )}

          <DialogFooter>
            <Button
              disabled={saving}
              onClick={() => onOpenChange(false)}
              variant="secondary"
            >
              {en.common.cancel}
            </Button>
            <Button loading={saving} type="submit" variant="primary">
              {saving
                ? en.classroom.detail.savingChanges
                : en.classroom.detail.saveChanges}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
