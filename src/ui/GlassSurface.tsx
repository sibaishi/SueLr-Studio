import { type ComponentProps, type ElementType, createElement } from 'react';
import 'glisse/styles.css';
import './GlassSurface.css';

/** A visual surface only; callers retain layout, semantics and interactions. */
export function GlassSurface({ className = '', ...props }: ComponentProps<'div'>) {
  return <div className={`lg-glass ui-glass-surface ${className}`} {...props} />;
}

/** Preserve native semantics, focus and refs while drawing glass behind the content. */
export function GlassHost<T extends ElementType = 'div'>({
  as,
  className = '',
  children,
  ...props
}: { as?: T } & ComponentProps<T>) {
  return createElement(as ?? 'div', { ...props, className: `ui-glass-host ${className}` }, <GlassBackdrop />, children);
}

/** Decorative material for native buttons, asides and React Flow's own panels. */
export function GlassBackdrop() {
  return <GlassSurface aria-hidden="true" className="ui-glass-backdrop" />;
}
