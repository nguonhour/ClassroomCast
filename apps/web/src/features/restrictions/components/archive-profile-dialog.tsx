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

export interface ArchiveProfileDialogProps {
  profileName: string | null;
  open: boolean;
  submitting: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
}

/**
 * Confirmation dialog for archiving a restriction profile (T16.66, D24).
 * Archiving retires the profile from new classroom selection without deleting
 * historical versions or changing active network enforcement (BR09).
 */
export function ArchiveProfileDialog({
  profileName,
  open,
  submitting,
  onOpenChange,
  onConfirm,
}: ArchiveProfileDialogProps) {
  const title = `${en.restrictions.archiveDialog.titlePrefix}${profileName ?? ''}${en.restrictions.archiveDialog.titleSuffix}`;

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {en.restrictions.archiveDialog.body}
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            variant="secondary"
          >
            {en.restrictions.archiveDialog.keepActiveButton}
          </Button>
          <Button
            loading={submitting}
            onClick={() => void onConfirm()}
            variant="dangerSolid"
          >
            {submitting
              ? en.restrictions.archiveDialog.archivingButton
              : en.restrictions.archiveDialog.confirmArchiveButton}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
