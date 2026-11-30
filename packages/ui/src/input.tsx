import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './utils';

export const inputVariants = cva(
  'flex w-full rounded-xl border bg-surface text-primary placeholder:text-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none',
  {
    variants: {
      variant: {
        default:
          'border-default focus-visible:border-focus focus-visible:ring-border-focus',
        error:
          'border-status-danger focus-visible:border-status-danger focus-visible:ring-status-danger text-status-danger-text',
      },
      size: {
        sm: 'h-8 px-2.5 text-xs',
        md: 'h-9 px-3 text-xs',
        lg: 'h-11 px-4 text-sm',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'md',
    },
  }
);

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'>,
    VariantProps<typeof inputVariants> {
  leftAddon?: React.ReactNode;
  rightAddon?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, variant, size, leftAddon, rightAddon, type = 'text', ...props }, ref) => {
    if (leftAddon || rightAddon) {
      return (
        <div className="relative flex items-center w-full">
          {leftAddon && (
            <div className={cn('absolute inset-y-0 flex items-center pointer-events-none text-muted', size === 'sm' ? 'left-2' : 'left-3')}>
              {leftAddon}
            </div>
          )}
          <input
            type={type}
            className={cn(
              inputVariants({ variant, size }),
              leftAddon && (size === 'sm' ? 'pl-7' : 'pl-9'),
              rightAddon && (size === 'sm' ? 'pr-8' : 'pr-10'),
              className
            )}
            ref={ref}
            {...props}
          />
          {rightAddon && (
            <div className={cn('absolute inset-y-0 flex items-center text-muted z-10', size === 'sm' ? 'right-2' : 'right-3')}>
              {rightAddon}
            </div>
          )}
        </div>
      );
    }

    return (
      <input
        type={type}
        className={cn(inputVariants({ variant, size }), className)}
        ref={ref}
        {...props}
      />
    );
  }
);

Input.displayName = 'Input';
