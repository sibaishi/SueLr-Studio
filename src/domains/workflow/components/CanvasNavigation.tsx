import { Controls, MiniMap, Panel } from '@xyflow/react';
import type { ComponentProps } from 'react';
import { GlassBackdrop } from '@/ui/GlassSurface';

interface CanvasNavigationProps {
  nodeColor?: ComponentProps<typeof MiniMap>['nodeColor'];
}

/** Must be rendered inside ReactFlow so its viewport remains the sole source of truth. */
export default function CanvasNavigation({ nodeColor }: CanvasNavigationProps) {
  return (
    <Panel position="bottom-left" className="workflow-minimap-group ui-floating-surface ui-glass-host">
      <GlassBackdrop />
      <Controls showInteractive={false} fitViewOptions={{ padding: 0.24, minZoom: 0.35, maxZoom: 1.15 }} />
      <MiniMap
        nodeColor={nodeColor}
        maskColor="var(--canvas-minimap-mask)"
        style={{ width: 148, height: 108 }}
        pannable
        zoomable
      />
    </Panel>
  );
}
