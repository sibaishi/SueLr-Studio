import { Glass } from 'glisse';
import { type ComponentProps, type ElementType, createElement } from 'react';
import './GlassSurface.css';

/** A visual surface only; callers retain layout, semantics and interactions. */
export function GlassSurface({ className = '', ...props }: ComponentProps<'div'>) {
  return <Glass variant="regular" data-glisse-large="" className={`ui-glass-surface ${className}`} {...props} />;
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
  return <GlassSurface aria-hidden="true" data-glisse-native="" className="ui-glass-backdrop" />;
}
