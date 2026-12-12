import { useState } from 'react';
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

export interface CancelClassroomDialogProps {
  classroomTitle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
}

/**
 * Destructive cancel dialog for unstarted classes (T13.30).
 * Title is a question, consequences are named, and buttons say exact outcomes.
 */
export function CancelClassroomDialog({
  classroomTitle,
  open,
  onOpenChange,
  onConfirm,
}: CancelClassroomDialogProps) {
  const [cancelling, setCancelling] = useState(false);

  async function handleConfirm() {
    setCancelling(true);
    await onConfirm();
    setCancelling(false);
    onOpenChange(false);
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{en.classroom.detail.cancelDialogTitle}</DialogTitle>
          <DialogDescription>
            <strong>{classroomTitle}:</strong>{' '}
            {en.classroom.detail.cancelDialogBody}
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            disabled={cancelling}
            onClick={() => onOpenChange(false)}
            variant="secondary"
          >
            {en.classroom.detail.keepClassButton}
          </Button>
          <Button
            loading={cancelling}
            onClick={handleConfirm}
            variant="dangerSolid"
          >
            {en.classroom.detail.confirmCancelButton}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
