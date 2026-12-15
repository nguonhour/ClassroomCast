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

export interface EndClassDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
}

/**
 * Destructive end-class confirmation dialog (T13.34 — TeacherLive.dc.html).
 * Clearly names every consequence before ending the class.
 */
export function EndClassDialog({
  open,
  onOpenChange,
  onConfirm,
}: EndClassDialogProps) {
  const [ending, setEnding] = useState(false);

  async function handleConfirm() {
    setEnding(true);
    await onConfirm();
    setEnding(false);
    onOpenChange(false);
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{en.classroom.detail.endDialogTitle}</DialogTitle>
          <DialogDescription>
            {en.classroom.detail.endDialogNoReopen}
          </DialogDescription>
        </DialogHeader>

        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-6 text-ink-2">
          {en.classroom.detail.endDialogConsequences.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>

        <DialogFooter>
          <Button
            disabled={ending}
            onClick={() => onOpenChange(false)}
            variant="secondary"
          >
            {en.classroom.detail.keepTeachingButton}
          </Button>
          <Button
            loading={ending}
            onClick={handleConfirm}
            variant="dangerSolid"
          >
            {en.classroom.detail.confirmEndButton}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
