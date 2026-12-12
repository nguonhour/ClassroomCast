import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/shared/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md border border-transparent font-semibold transition-colors disabled:pointer-events-none disabled:cursor-not-allowed disabled:border-line disabled:bg-sand disabled:text-ink-3',
  {
    variants: {
      variant: {
        /** At most one saffron hero button per screen (the primary next step). */
        hero: 'bg-saffron text-ink hover:bg-saffron-strong',
        primary: 'bg-indigo text-white hover:bg-indigo-strong',
        secondary: 'border-line bg-surface text-ink hover:bg-sand',
        danger: 'border-danger bg-surface text-danger hover:bg-danger-soft',
        dangerSolid: 'bg-danger text-white hover:bg-danger-strong',
        ghost: 'bg-transparent text-ink-2 hover:bg-sand hover:text-ink',
      },
      size: {
        /** 44px default height meets the ClassroomCast touch-target rule. */
        default: 'min-h-[44px] px-4 text-sm',
        /** 36px compact size — use only inside dense lists and tables. */
        sm: 'min-h-[36px] px-3 text-[13px]',
        icon: 'min-h-[44px] min-w-[44px] p-0',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends
    ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** Render as the child element (for example, React Router's <Link>). */
  asChild?: boolean;
  /** Disables the button and renders a loading indicator. */
  loading?: boolean;
}

export function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  disabled,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  if (asChild) {
    return (
      <Slot
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      >
        {children}
      </Slot>
    );
  }

  return (
    <button
      aria-busy={loading || undefined}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || loading}
      type={type}
      {...props}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="inline-block size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent"
        />
      )}
      {children}
    </button>
  );
}
