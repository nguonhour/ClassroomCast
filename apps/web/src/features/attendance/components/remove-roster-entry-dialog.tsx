import type { AttendanceStatus, RosterEntry } from '@classroomcast/shared';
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
import { getAttendanceStatusDisplay } from '../attendance-helpers';

export interface RemoveRosterEntryDialogProps {
  entry: RosterEntry | null;
  attendanceStatus?: AttendanceStatus;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (entryId: string) => Promise<void>;
}

/**
 * Confirmation dialog for taking a student off the expected list (UI20).
 * Explains D32 behavior: removes them from this class's attendance list while
 * keeping the saved record and any participant join requests intact.
 */
export function RemoveRosterEntryDialog({
  entry,
  attendanceStatus,
  submitting,
  onClose,
  onConfirm,
}: RemoveRosterEntryDialogProps) {
  const copy = en.attendance.roster.removeDialog;
  const statusLabel = attendanceStatus
    ? getAttendanceStatusDisplay(attendanceStatus).label
    : null;

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next && !submitting) onClose();
      }}
      open={Boolean(entry)}
    >
      {entry ? (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {copy.titlePrefix}
              {entry.name}
              {copy.titleSuffix}
            </DialogTitle>
            <DialogDescription>
              {attendanceStatus && attendanceStatus !== 'PENDING' && statusLabel
                ? `${copy.bodyActivePrefix} ${statusLabel} ${copy.bodyActiveSuffix}`
                : copy.bodyPending}
            </DialogDescription>
          </DialogHeader>

          <DialogFooter>
            <Button
              disabled={submitting}
              onClick={onClose}
              type="button"
              variant="secondary"
            >
              {copy.keepButton}
            </Button>
            <Button
              disabled={submitting}
              onClick={() => void onConfirm(entry.rosterEntryId)}
              type="button"
              variant="dangerSolid"
            >
              {submitting ? copy.removingButton : copy.confirmButton}
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
