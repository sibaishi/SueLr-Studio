import { ArrowDown, CornersOut } from '@phosphor-icons/react';
import {
  type CSSProperties,
  createContext,
  type DragEventHandler,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { IconButton } from '@/ui/CanvasPrimitives';
import { GlassSurface } from '@/ui/GlassSurface';
import { MenuTrigger } from '@/ui/MenuPrimitives';
import { floatingWindowResizeEdges, type useFloatingWindow } from '@/ui/useFloatingWindow';

export const STYLE_PANEL_MIN_HEIGHT = 176;
export const STYLE_PANEL_MAX_HEIGHT = 320;

type FloatingWindowController = ReturnType<typeof useFloatingWindow>;

export type StylePanelWindowState = Pick<FloatingWindowController, 'bounds' | 'begin' | 'move' | 'end'> & {
  floating: boolean;
  panelRef: FloatingWindowController['panel'];
  onToggle: () => void;
};

export const StylePanelWindowContext = createContext<StylePanelWindowState | null>(null);

export function WorkflowStylePanelShell({
  attachments,
  children,
  initialHeight = STYLE_PANEL_MIN_HEIGHT,
  compact = false,
  accentColor,
  dropActive = false,
  onDragOver,
  onDragLeave,
  onDrop,
}: {
  attachments?: ReactNode;
  children: ReactNode;
  initialHeight?: number;
  compact?: boolean;
  accentColor?: string;
  dropActive?: boolean;
  onDragOver?: DragEventHandler<HTMLDivElement>;
  onDragLeave?: DragEventHandler<HTMLDivElement>;
  onDrop?: DragEventHandler<HTMLDivElement>;
}) {
  const [height, setHeight] = useState(initialHeight);
  const [dragging, setDragging] = useState(false);
  const dragStartY = useRef(0);
  const dragStartHeight = useRef(0);
  const windowState = useContext(StylePanelWindowContext);
  const floating = windowState?.floating ?? false;
  const floatingBounds = floating ? windowState?.bounds : undefined;
  const floatingStyle = floatingBounds
    ? {
        left: floatingBounds.x,
        top: floatingBounds.y,
        width: floatingBounds.width,
        height: floatingBounds.height,
      }
    : undefined;
  const panelRef = windowState?.panelRef;
  const assignPanelRef = useCallback(
    (element: HTMLDivElement | null) => {
      if (panelRef) panelRef.current = element;
    },
    [panelRef],
  );

  const handleDragStart = useCallback(
    (event: React.PointerEvent) => {
      event.preventDefault();
      event.stopPropagation();
      dragStartY.current = event.clientY;
      dragStartHeight.current = height;
      setDragging(true);
    },
    [height],
  );

  useEffect(() => {
    if (!dragging) return;
    const move = (event: PointerEvent) => {
      setHeight(
        Math.min(
          STYLE_PANEL_MAX_HEIGHT,
          Math.max(STYLE_PANEL_MIN_HEIGHT, dragStartHeight.current + dragStartY.current - event.clientY),
        ),
      );
    };
    const stop = () => setDragging(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
  }, [dragging]);

  useEffect(() => {
    const root = document.documentElement;
    if (floating) {
      root.dataset.stylePanelFloating = 'true';
    } else {
      delete root.dataset.stylePanelFloating;
      root.style.setProperty('--workflow-style-panel-height', `${compact ? 104 : height}px`);
    }
    return () => {
      delete root.dataset.stylePanelFloating;
      root.style.removeProperty('--workflow-style-panel-height');
    };
  }, [compact, floating, height]);

  const accentVars: CSSProperties | undefined = accentColor
    ? ({
        '--t-blue': accentColor,
        '--color-accent': accentColor,
        '--ui-focus-color': accentColor,
        '--panel-accent': accentColor,
      } as CSSProperties)
    : undefined;
  const shellStyle: CSSProperties | undefined = floating
    ? { ...floatingStyle, ...accentVars }
    : compact
      ? accentVars
      : { height, ...accentVars };

  return (
    <GlassSurface
      ref={assignPanelRef}
      className={`workflow-style-panel-shell${floating ? ' workflow-style-panel-shell--floating' : ''}${compact && !floating ? ' workflow-style-panel-shell--compact' : ''}${dropActive ? ' workflow-style-panel-shell--drop-active' : ''}`}
      style={shellStyle}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {(!compact || floating) && (
        <div
          data-style-panel-resize-handle
          title={floating ? '拖动移动面板' : '拖动调整高度'}
          onPointerDown={floating && windowState ? (event) => windowState.begin(event) : handleDragStart}
          onPointerMove={floating ? windowState?.move : undefined}
          onPointerUp={floating ? windowState?.end : undefined}
          onPointerCancel={floating ? windowState?.end : undefined}
          onLostPointerCapture={floating ? windowState?.end : undefined}
        />
      )}
      {(attachments || windowState) && (
        <div
          className={`workflow-style-panel-shell__header${floating ? ' workflow-style-panel-shell__header--draggable' : ''}`}
          title={floating ? '拖动空白处移动浮动面板' : undefined}
          onPointerDown={floating && windowState ? (event) => windowState.begin(event) : undefined}
          onPointerMove={floating ? windowState?.move : undefined}
          onPointerUp={floating ? windowState?.end : undefined}
          onPointerCancel={floating ? windowState?.end : undefined}
          onLostPointerCapture={floating ? windowState?.end : undefined}
        >
          {attachments}
          {windowState && (
            <IconButton
              compact
              className="workflow-style-panel-shell__window-toggle"
              label={floating ? '停靠到画布底部' : '脱离为浮动窗口'}
              icon={floating ? <ArrowDown size={16} /> : <CornersOut size={16} />}
              onClick={windowState.onToggle}
            />
          )}
        </div>
      )}
      {children}
      {floating &&
        windowState &&
        floatingWindowResizeEdges.map((edge) => (
          <div
            key={edge}
            className="workflow-style-panel-shell__resize"
            data-resize-edge={edge}
            aria-hidden="true"
            onPointerDown={(event) => windowState.begin(event, edge)}
            onPointerMove={windowState.move}
            onPointerUp={windowState.end}
            onPointerCancel={windowState.end}
            onLostPointerCapture={windowState.end}
          />
        ))}
    </GlassSurface>
  );
}

export function StylePanelPopoverButton({
  icon,
  label,
  valueHint,
  iconOnly = false,
  indicator = false,
  title,
  open,
  onToggle,
  children,
}: {
  icon: ReactNode;
  label: string;
  valueHint?: string;
  iconOnly?: boolean;
  indicator?: boolean;
  title?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const popoverId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const anchor = rootRef.current;
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!open || !anchor || !trigger || !popover) return;

    const canvas = anchor.closest('.workflow-canvas-surface, .canvas-gallery-editor-area');
    const panel = anchor.closest('.workflow-style-panel-shell');
    const position = () => {
      const inset = 8;
      const bounds = canvas?.getBoundingClientRect();
      const left = Math.max(0, bounds?.left ?? 0) + inset;
      const right = Math.min(window.innerWidth, bounds?.right ?? window.innerWidth) - inset;
      const top = Math.max(0, bounds?.top ?? 0) + inset;
      const bottom = Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight) - inset;
      const button = trigger.getBoundingClientRect();
      const anchorBox = anchor.getBoundingClientRect();
      const roomAbove = Math.max(0, button.top - top - inset);
      const roomBelow = Math.max(0, bottom - button.bottom - inset);
      const menuHeight = Math.min(540, popover.scrollHeight + popover.offsetHeight - popover.clientHeight);
      const opensDown = roomBelow >= menuHeight || roomBelow >= roomAbove;

      popover.dataset.direction = opensDown ? 'down' : 'up';
      popover.style.top = opensDown ? `${button.bottom - anchorBox.top + inset}px` : 'auto';
      popover.style.bottom = opensDown ? 'auto' : `${anchorBox.bottom - button.top + inset}px`;
      popover.style.maxHeight = `${Math.min(540, opensDown ? roomBelow : roomAbove)}px`;
      popover.style.maxWidth = `${Math.max(0, right - left)}px`;
      const menuLeft = Math.max(left, Math.min(button.left, right - popover.offsetWidth));
      popover.style.left = `${menuLeft - anchorBox.left}px`;
    };

    position();
    const observer = new ResizeObserver(position);
    observer.observe(trigger);
    observer.observe(popover);
    if (canvas) observer.observe(canvas);
    if (panel) observer.observe(panel);
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: MouseEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) onToggle();
    };
    document.addEventListener('click', closeOutside, true);
    return () => document.removeEventListener('click', closeOutside, true);
  }, [open, onToggle]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Container-level Escape handling dismisses the popover and restores trigger focus.
    <div
      ref={rootRef}
      className="workflow-panel-popover-root"
      onKeyDown={(event) => {
        if (!open || event.key !== 'Escape') return;
        event.stopPropagation();
        triggerRef.current?.focus();
        onToggle();
      }}
    >
      <MenuTrigger
        ref={triggerRef}
        icon={icon}
        label={iconOnly ? '' : label}
        valueHint={iconOnly ? undefined : valueHint}
        aria-label={label}
        title={title || label}
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={onToggle}
        className={`nodrag${iconOnly ? ' style-panel-icon-trigger' : ''}${indicator ? ' style-panel-trigger-indicated' : ''}`}
      />
      {open && (
        <GlassSurface
          id={popoverId}
          ref={popoverRef}
          className="nodrag nowheel menu-surface ui-menu-popover workflow-panel-popover"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="menu-group workflow-panel-popover-heading">
            <span aria-hidden="true">{icon}</span>
            <span>{label}</span>
          </div>
          <div className="menu-group workflow-panel-popover-content">{children}</div>
        </GlassSurface>
      )}
    </div>
  );
}
