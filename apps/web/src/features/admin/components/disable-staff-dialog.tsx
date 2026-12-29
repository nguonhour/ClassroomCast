import type { StaffAccountRecord } from '@classroomcast/shared';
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

export interface DisableStaffDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  account: StaffAccountRecord | null;
  submitting: boolean;
  error: string | null;
  onConfirm: () => void;
}

export function DisableStaffDialog({
  open,
  onOpenChange,
  account,
  submitting,
  error,
  onConfirm,
}: DisableStaffDialogProps) {
  const copy = en.admin.editStaff;
  const name = account?.fullName ?? '';

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {copy.disableDialogTitlePrefix}
            {name}
            {copy.disableDialogTitleSuffix}
          </DialogTitle>
          <DialogDescription>{copy.disableDialogNote}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-1">
          <ul className="flex list-disc flex-col gap-2 pl-5 text-sm leading-5 text-ink-2">
            {copy.disableDialogConsequences.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>

          {error && (
            <div
              className="rounded-lg border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
              role="alert"
            >
              {error}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            disabled={submitting}
            onClick={() => onOpenChange(false)}
            type="button"
            variant="secondary"
          >
            {copy.disableDialogCancel}
          </Button>
          <Button
            loading={submitting}
            onClick={onConfirm}
            type="button"
            variant="dangerSolid"
          >
            {submitting
              ? copy.disableDialogSubmitting
              : copy.disableDialogConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
