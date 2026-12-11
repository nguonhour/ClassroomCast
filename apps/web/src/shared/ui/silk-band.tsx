import { cn } from '@/shared/lib/utils';

export interface SilkBandProps {
  className?: string;
}

/**
 * ClassroomCast signature 6px repeating diagonal silk band across the top of
 * every staff and student-join screen. Decorative only (aria-hidden).
 * Leave off the student viewer screen (SKILL.md §5).
 */
export function SilkBand({ className }: SilkBandProps) {
  return (
    <div aria-hidden="true" className={cn('silk-band shrink-0', className)} />
  );
}
