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

export interface FinaliseAttendanceDialogProps {
  open: boolean;
  pendingCount: number;
  submitting: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

/**
 * Confirmation dialog for finalising attendance (UI09 AttendanceDash.dc.html).
 * Explains that Pending entries become Absent and the expected list locks while
 * matches and corrections remain possible (D32).
 */
export function FinaliseAttendanceDialog({
  open,
  pendingCount,
  submitting,
  onClose,
  onConfirm,
}: FinaliseAttendanceDialogProps) {
  const copy = en.attendance.finaliseDialog;

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next && !submitting) onClose();
      }}
      open={open}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>
            {pendingCount} {copy.bodyPendingSuffix} {copy.bodyRest}
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            disabled={submitting}
            onClick={onClose}
            type="button"
            variant="secondary"
          >
            {copy.cancelButton}
          </Button>
          <Button
            disabled={submitting}
            onClick={() => void onConfirm()}
            type="button"
            variant="primary"
          >
            {submitting ? copy.submittingButton : copy.confirmButton}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
