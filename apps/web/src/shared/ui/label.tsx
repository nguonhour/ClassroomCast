import * as LabelPrimitive from '@radix-ui/react-label';
import type { ComponentPropsWithoutRef } from 'react';
import { cn } from '@/shared/lib/utils';

export type LabelProps = ComponentPropsWithoutRef<typeof LabelPrimitive.Root>;

export function Label({ className, ...props }: LabelProps) {
  return (
    <LabelPrimitive.Root
      className={cn(
        'block text-[13px] leading-[18px] font-semibold text-ink peer-disabled:cursor-not-allowed peer-disabled:text-ink-3',
        className,
      )}
      {...props}
    />
  );
}
