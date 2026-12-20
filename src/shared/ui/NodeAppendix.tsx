import { memo, type ReactNode, type Ref } from 'react';
import { cn } from '@/shared/ui/cn';

type NodeAppendixProps = {
  position: 'top' | 'bottom';
  children: ReactNode;
  className?: string;
  offset?: number;
  ref?: Ref<HTMLDivElement>;
};

/** Callers decide visibility. The offset is in canvas units and scales with the node. */
export const NodeAppendix = memo(function NodeAppendix({
  position,
  children,
  className,
  offset = 0,
  ref,
}: NodeAppendixProps) {
  const gap = `calc(var(--appendix-gap, 8px) + ${offset}px)`;
  return (
    <div
      ref={ref}
      className={cn('absolute left-1/2 -translate-x-1/2 w-max flex items-center gap-1', className)}
      style={position === 'top' ? { bottom: '100%', marginBottom: gap } : { top: '100%', marginTop: gap }}
    >
      {children}
    </div>
  );
});
