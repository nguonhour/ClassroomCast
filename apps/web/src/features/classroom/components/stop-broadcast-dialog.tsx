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

export interface StopBroadcastDialogProps {
  open: boolean;
  /** True when stopping an active classroom broadcast (UI06); false for local preview (UI07). */
  isLiveClass: boolean;
  submitting?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void> | void;
}

/**
 * T16.46 · Stop screen sharing confirmation dialog (F07, BR05, SKILL.md §3 & §8).
 * Question title + explicit note that stopping sharing never ends the class or removes students.
 */
export function StopBroadcastDialog({
  open,
  isLiveClass,
  submitting = false,
  onOpenChange,
  onConfirm,
}: StopBroadcastDialogProps) {
  const copy = en.classroom.screenCapture;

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
          <DialogTitle>{copy.stopDialogTitle}</DialogTitle>
          <DialogDescription>
            {isLiveClass ? copy.stopDialogBodyLive : copy.stopDialogBodyPreview}
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            variant="secondary"
          >
            {copy.stopDialogCancel}
          </Button>
          <Button
            loading={submitting}
            onClick={() => {
              void onConfirm();
            }}
            variant="dangerSolid"
          >
            {submitting ? copy.stopDialogSubmitting : copy.stopDialogConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
