import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '@/shared/lib/utils';

/**
 * ClassroomCast cards use a 1px border, never a drop shadow (SKILL.md §5).
 */
const cardVariants = cva('rounded-lg border', {
  variants: {
    variant: {
      default: 'border-line bg-surface text-ink',
      quiet: 'border-transparent bg-sand text-ink',
      alert: 'border-danger-line bg-danger-soft text-ink',
      warning: 'border-warning-line bg-warning-soft text-ink',
      success: 'border-success-line bg-success-soft text-ink',
      info: 'border-info-line bg-info-soft text-ink',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
});

export interface CardProps
  extends HTMLAttributes<HTMLDivElement>, VariantProps<typeof cardVariants> {}

export function Card({ className, variant, ...props }: CardProps) {
  return (
    <div className={cn(cardVariants({ variant }), className)} {...props} />
  );
}

export function CardHeader({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex flex-col gap-1.5 px-5 pt-5 sm:px-6 sm:pt-6',
        className,
      )}
      {...props}
    />
  );
}

export function CardTitle({
  className,
  ...props
}: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2
      className={cn('text-[17px] leading-6 font-semibold text-ink', className)}
      {...props}
    />
  );
}

export function CardDescription({
  className,
  ...props
}: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p className={cn('text-sm leading-5 text-ink-2', className)} {...props} />
  );
}

export function CardContent({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-5 sm:p-6', className)} {...props} />;
}

export function CardFooter({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-3 px-5 pb-5 sm:px-6 sm:pb-6',
        className,
      )}
      {...props}
    />
  );
}
