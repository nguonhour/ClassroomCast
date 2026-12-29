import type {
  CorrectedAttendanceStatus,
  StudentAttendance,
} from '@classroomcast/shared';
import { type FormEvent, useState } from 'react';
import { en } from '@/shared/i18n/en';
import { cn } from '@/shared/lib/utils';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  StatusChip,
} from '@/shared/ui';
import {
  formatAttendanceTime,
  getAttendanceStatusDisplay,
  MAX_CORRECTION_REASON_LENGTH,
  MIN_CORRECTION_REASON_LENGTH,
} from '../attendance-helpers';

export interface AttendanceCorrectionDialogProps {
  student: StudentAttendance | null;
  onTimeUntil: string | null;
  openedAt: string | null;
  submitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSave: (
    entryId: string,
    status: CorrectedAttendanceStatus,
    reason: string,
  ) => Promise<void>;
  onUndo: (entryId: string) => Promise<void>;
}

const CHOICES: readonly CorrectedAttendanceStatus[] = [
  'PRESENT',
  'LATE',
  'ABSENT',
];

/**
 * T16.35 · Attendance correction dialog (UI22 AttendanceCorrect.dc.html).
 * Shows the automatic result alongside any existing correction, collects the
 * corrected status (Present / Late / Absent only) and a required 10–500 char
 * reason, and lets the teacher revert to the automatic result.
 */
export function AttendanceCorrectionDialog(
  props: AttendanceCorrectionDialogProps,
) {
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && !props.submitting) props.onClose();
      }}
      open={Boolean(props.student)}
    >
      {props.student ? (
        <AttendanceCorrectionDialogBody
          key={props.student.rosterEntryId}
          {...props}
          student={props.student}
        />
      ) : null}
    </Dialog>
  );
}

function AttendanceCorrectionDialogBody({
  student,
  onTimeUntil,
  openedAt,
  submitting,
  errorMessage,
  onClose,
  onSave,
  onUndo,
}: Omit<AttendanceCorrectionDialogProps, 'student'> & {
  student: StudentAttendance;
}) {
  const copy = en.attendance.correction;
  const [selectedStatus, setSelectedStatus] = useState<
    CorrectedAttendanceStatus | ''
  >('');
  const [reason, setReason] = useState(student.correction?.reason ?? '');
  const [triedSubmit, setTriedSubmit] = useState(false);

  const autoDisplay = getAttendanceStatusDisplay(student.automaticStatus);
  const currentDisplay = getAttendanceStatusDisplay(student.status);

  const trimmedReason = reason.trim();
  const statusError =
    triedSubmit && !selectedStatus
      ? copy.statusRequiredError
      : triedSubmit && selectedStatus === student.status
        ? copy.statusUnchangedError
        : null;
  const reasonError =
    triedSubmit && trimmedReason.length < MIN_CORRECTION_REASON_LENGTH
      ? copy.reasonMinError
      : triedSubmit && trimmedReason.length > MAX_CORRECTION_REASON_LENGTH
        ? copy.reasonMaxError
        : null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !selectedStatus ||
      selectedStatus === student.status ||
      trimmedReason.length < MIN_CORRECTION_REASON_LENGTH ||
      trimmedReason.length > MAX_CORRECTION_REASON_LENGTH
    ) {
      setTriedSubmit(true);
      return;
    }
    await onSave(student.rosterEntryId, selectedStatus, trimmedReason);
  }

  return (
    <DialogContent className="max-w-[560px]">
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>
          {student.name}
          {student.studentReference ? ` · ${student.studentReference}` : ''}
        </DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-[10px] bg-sand px-4 py-3 text-sm">
        <span className="text-ink-3">{copy.recordedAutomatically}</span>
        <div>
          <StatusChip label={autoDisplay.label} tone={autoDisplay.tone} />
        </div>

        <span className="text-ink-3">{copy.firstRequestLabel}</span>
        <span className="font-mono text-ink">
          {student.firstRequestedAt
            ? formatAttendanceTime(student.firstRequestedAt)
            : copy.hasNotJoined}
        </span>

        {onTimeUntil && openedAt ? (
          <>
            <span className="text-ink-3">{copy.onTimeLimitLabel}</span>
            <span className="font-mono text-ink">
              {formatAttendanceTime(onTimeUntil)} ({copy.fifteenMinAfter}{' '}
              {formatAttendanceTime(openedAt)})
            </span>
          </>
        ) : null}

        {student.correction ? (
          <>
            <span className="text-ink-3">{copy.correctedToLabel}</span>
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip
                label={currentDisplay.label}
                tone={currentDisplay.tone}
              />
              <span className="text-xs text-ink-2">
                “{student.correction.reason}”
              </span>
            </div>
          </>
        ) : null}
      </div>

      {errorMessage ? (
        <div
          className="rounded-[8px] border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm font-semibold text-danger"
          role="alert"
        >
          {errorMessage}
        </div>
      ) : null}

      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => void handleSubmit(e)}
      >
        <fieldset className="flex flex-col gap-2 border-0 p-0">
          <legend className="text-sm font-semibold text-ink">
            {copy.newStatusLabel}
          </legend>
          <div className="flex flex-wrap gap-2" role="radiogroup">
            {CHOICES.map((choice) => {
              const label = getAttendanceStatusDisplay(choice).label;
              const isSelected = selectedStatus === choice;
              return (
                <Button
                  aria-checked={isSelected}
                  disabled={submitting}
                  key={choice}
                  onClick={() => setSelectedStatus(choice)}
                  role="radio"
                  type="button"
                  variant={isSelected ? 'primary' : 'secondary'}
                >
                  {label}
                </Button>
              );
            })}
          </div>
          {statusError ? (
            <p className="text-xs font-semibold text-danger" role="alert">
              {statusError}
            </p>
          ) : null}
          <p className="text-xs text-ink-3">{copy.newStatusHint}</p>
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="attendance-correction-reason">
              {copy.reasonLabel}
            </Label>
            <span className="font-mono text-xs text-ink-3">
              {trimmedReason.length}/{MAX_CORRECTION_REASON_LENGTH}
            </span>
          </div>
          <textarea
            aria-describedby="attendance-correction-reason-hint"
            aria-invalid={Boolean(reasonError)}
            className={cn(
              'min-h-[92px] w-full resize-y rounded-[8px] border bg-surface px-3 py-2.5 text-[15px] text-ink placeholder:text-ink-3 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-saffron',
              reasonError ? 'border-danger' : 'border-line',
            )}
            disabled={submitting}
            id="attendance-correction-reason"
            maxLength={MAX_CORRECTION_REASON_LENGTH}
            onChange={(e) => setReason(e.target.value)}
            placeholder={copy.reasonPlaceholder}
            value={reason}
          />
          {reasonError ? (
            <p className="text-xs font-semibold text-danger" role="alert">
              {reasonError}
            </p>
          ) : null}
          <p
            className="text-xs text-ink-3"
            id="attendance-correction-reason-hint"
          >
            {copy.reasonHint}
          </p>
        </div>

        <DialogFooter className="flex-wrap justify-between gap-2 pt-1">
          <div className="flex flex-wrap gap-2">
            {student.correction ? (
              <Button
                disabled={submitting}
                onClick={() => void onUndo(student.rosterEntryId)}
                type="button"
                variant="secondary"
              >
                {copy.undoButton}
              </Button>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              disabled={submitting}
              onClick={onClose}
              type="button"
              variant="secondary"
            >
              {en.common.cancel}
            </Button>
            <Button disabled={submitting} type="submit" variant="hero">
              {submitting ? copy.savingButton : copy.saveButton}
            </Button>
          </div>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
