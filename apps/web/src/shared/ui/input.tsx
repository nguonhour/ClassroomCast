import type { InputHTMLAttributes } from 'react';
import { cn } from '@/shared/lib/utils';

export type InputProps = InputHTMLAttributes<HTMLInputElement>;

/**
 * Standard 44px text/code input matching Components.dc.html.
 * Always pair with a visible <Label htmlFor="..."> and helper/error text.
 */
export function Input({ className, type = 'text', ...props }: InputProps) {
  return (
    <input
      className={cn(
        'flex min-h-[44px] w-full rounded-md border border-line bg-surface px-3 text-[15px] leading-[22px] text-ink placeholder:text-ink-3 aria-[invalid=true]:border-danger disabled:cursor-not-allowed disabled:bg-sand disabled:text-ink-3',
        className,
      )}
      type={type}
      {...props}
    />
  );
}
