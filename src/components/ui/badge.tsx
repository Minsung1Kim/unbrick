import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium tracking-wide uppercase tabular-nums',
  {
    variants: {
      variant: {
        default: 'border border-border-hairline bg-muted text-ink-muted',
        accent: 'border border-accent/20 bg-accent-soft text-accent-ink',
        pass: 'bg-status-pass-bg text-status-pass-fg',
        verify: 'bg-status-verify-bg text-status-verify-fg',
        reject: 'bg-status-reject-bg text-status-reject-fg',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}
