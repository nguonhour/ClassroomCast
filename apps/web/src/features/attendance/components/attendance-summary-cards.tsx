import { en } from '@/shared/i18n/en';
import type { AttendanceSummary } from '../attendance-helpers';

export interface AttendanceSummaryCardsProps {
  summary: AttendanceSummary;
  finalised: boolean;
}

/**
 * T16.34 · Attendance summary cards (UI09 AttendanceDash.dc.html).
 * Shows expected, present, late, pending (or absent once finalised), and
 * attendance percentage inside a polite live region.
 */
export function AttendanceSummaryCards({
  summary,
  finalised,
}: AttendanceSummaryCardsProps) {
  const copy = en.attendance.summary;

  return (
    <div
      aria-label={copy.ariaLabel}
      aria-live="polite"
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
    >
      <div className="flex flex-col gap-0.5 rounded-[10px] border border-line bg-surface px-4 py-3">
        <strong className="text-[22px] leading-7 font-bold text-ink">
          {summary.expected}
        </strong>
        <span className="text-xs text-ink-2">{copy.expected}</span>
      </div>

      <div className="flex flex-col gap-0.5 rounded-[10px] border border-line bg-surface px-4 py-3">
        <strong className="text-[22px] leading-7 font-bold text-success">
          {summary.present}
        </strong>
        <span className="text-xs text-ink-2">{copy.present}</span>
      </div>

      <div className="flex flex-col gap-0.5 rounded-[10px] border border-line bg-surface px-4 py-3">
        <strong className="text-[22px] leading-7 font-bold text-warning">
          {summary.late}
        </strong>
        <span className="text-xs text-ink-2">{copy.late}</span>
      </div>

      <div className="flex flex-col gap-0.5 rounded-[10px] border border-line bg-surface px-4 py-3">
        <strong
          className={
            finalised
              ? 'text-[22px] leading-7 font-bold text-danger'
              : 'text-[22px] leading-7 font-bold text-ink'
          }
        >
          {finalised ? summary.absent : summary.pending}
        </strong>
        <span className="text-xs text-ink-2">
          {finalised ? copy.absent : copy.pending}
        </span>
      </div>

      <div className="col-span-2 flex flex-col gap-0.5 rounded-[10px] border border-line bg-surface px-4 py-3 sm:col-span-1">
        <strong className="text-[22px] leading-7 font-bold text-ink">
          {summary.ratePercent}%
        </strong>
        <span className="text-xs text-ink-2">{copy.attendedRate}</span>
      </div>
    </div>
  );
}
