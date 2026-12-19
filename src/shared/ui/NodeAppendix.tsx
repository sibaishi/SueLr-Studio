import { memo, type ReactNode } from 'react';
import { cn } from '@/shared/ui/cn';

/* ------------------------------------------------------------------ */
/*  NodeAppendix — absolutely-positioned info bar outside a node       */
/* ------------------------------------------------------------------ */

type NodeAppendixProps = {
  /** top | bottom */
  position: 'top' | 'bottom';
  children: ReactNode;
  className?: string;
  /** If true, only visible on parent group hover. Default true. */
  showOnHover?: boolean;
};

export const NodeAppendix = memo(function NodeAppendix({
  position,
  children,
  className,
  showOnHover = true,
}: NodeAppendixProps) {
  return (
    <div
      className={cn(
        'absolute left-1/2 -translate-x-1/2 w-max',
        'flex items-center gap-1',
        showOnHover &&
          'pointer-events-none opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100',
        className,
      )}
      style={{
        [position === 'top' ? 'bottom' : 'top']: '100%',
        ...(position === 'top'
          ? { marginBottom: 'var(--appendix-gap, 8px)' }
          : { marginTop: 'var(--appendix-gap, 8px)' }),
      }}
    >
      {children}
    </div>
  );
});
