import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium tracking-wide uppercase tabular-nums',
  {
    variants: {
      variant: {
        default: 'border border-border-hairline bg-surface text-ink-muted',
        pass: 'bg-[#ECFDF5] text-[#059669] dark:bg-emerald-500/15 dark:text-emerald-400',
        verify:
          'bg-[#FFFBEB] text-[#D97706] dark:bg-amber-500/15 dark:text-amber-400',
        reject:
          'bg-[#FEF2F2] text-[#DC2626] dark:bg-red-500/15 dark:text-red-400',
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
