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

export interface BlockParticipantDialogProps {
  open: boolean;
  participantName: string | null;
  submitting?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void> | void;
}

/**
 * T16.12 · Block participant confirmation dialog (ParticipantManage.dc.html).
 * Explains class-scoped single-browser guest blocking honestly (TODO(D03)).
 */
export function BlockParticipantDialog({
  open,
  participantName,
  submitting = false,
  onOpenChange,
  onConfirm,
}: BlockParticipantDialogProps) {
  const copy = en.classroom.participants;
  const displayName = participantName?.trim() || copy.unnamedStudent;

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
            {copy.blockDialogTitlePrefix}
            {displayName}
            {copy.blockDialogTitleSuffix}
          </DialogTitle>
          <DialogDescription>{copy.blockDialogBody}</DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            variant="secondary"
          >
            {copy.blockDialogCancel}
          </Button>
          <Button
            loading={submitting}
            onClick={() => {
              void onConfirm();
            }}
            variant="dangerSolid"
          >
            {submitting ? copy.blockDialogSubmitting : copy.blockDialogConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
