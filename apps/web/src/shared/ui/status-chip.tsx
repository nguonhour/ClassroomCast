import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '@/shared/lib/utils';

/**
 * Exact status chip tones from SKILL.md §4 and Components.dc.html.
 * Every status chip carries a visible text label; colour is never the only signal.
 */
const statusChipVariants = cva(
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-pill py-0.5 pr-2.5 pl-2 text-xs leading-4 font-semibold',
  {
    variants: {
      tone: {
        neutral: 'bg-sand text-ink-2',
        success: 'bg-success-soft text-success',
        warning: 'bg-warning-soft text-warning',
        danger: 'bg-danger-soft text-danger',
        /** Info is blue (#1D5FA8) since V1.0. */
        info: 'bg-info-soft text-info',
        /** Reserved exclusively for the "Live" broadcast chip. */
        live: 'bg-live text-white',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
);

export type StatusTone = NonNullable<
  VariantProps<typeof statusChipVariants>['tone']
>;

export interface StatusChipProps
  extends
    Omit<HTMLAttributes<HTMLSpanElement>, 'children'>,
    VariantProps<typeof statusChipVariants> {
  label: string;
}

export function StatusChip({
  className,
  tone,
  label,
  ...props
}: StatusChipProps) {
  return (
    <span className={cn(statusChipVariants({ tone }), className)} {...props}>
      <span
        aria-hidden="true"
        className={cn(
          'size-2 shrink-0 rounded-full bg-current',
          tone === 'live' && 'animate-pulse',
        )}
      />
      {label}
    </span>
  );
}
