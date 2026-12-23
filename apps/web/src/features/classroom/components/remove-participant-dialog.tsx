import type { AdmissionMode } from '@classroomcast/shared';
import { en } from '@/shared/i18n/en';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/ui';

export interface RemoveParticipantDialogProps {
  open: boolean;
  participantName: string | null;
  admissionMode?: AdmissionMode;
  submitting?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void> | void;
}

/**
 * T16.11 · Remove participant confirmation dialog (ParticipantManage.dc.html).
 * Question title + clear consequence + action-named buttons (SKILL.md §3, §8).
 */
export function RemoveParticipantDialog({
  open,
  participantName,
  admissionMode = 'MANUAL',
  submitting = false,
  onOpenChange,
  onConfirm,
}: RemoveParticipantDialogProps) {
  const copy = en.classroom.participants;
  const displayName = participantName?.trim() || copy.unnamedStudent;
  const body =
    admissionMode === 'AUTO'
      ? copy.removeDialogBodyAuto
      : copy.removeDialogBodyManual;

  return (
    <Dialog
      onOpenChange={(nextOpen) => {
        if (submitting) return;
        onOpenChange(nextOpen);
      }}
      open={open}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {copy.removeDialogTitlePrefix}
            {displayName}
            {copy.removeDialogTitleSuffix}
          </DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            variant="secondary"
          >
            {copy.removeDialogCancel}
          </Button>
          <Button
            loading={submitting}
            onClick={() => {
              void onConfirm();
            }}
            variant="dangerSolid"
          >
            {submitting
              ? copy.removeDialogSubmitting
              : copy.removeDialogConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
