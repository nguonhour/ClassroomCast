import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * Combines Tailwind CSS class names safely so later classes override earlier
 * ones without conflicts (used by every shadcn/ui component).
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
