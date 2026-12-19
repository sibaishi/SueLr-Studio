import { BaseEdge, type EdgeProps } from '@xyflow/react';
import { useEffect, useState } from 'react';

export type AnimatedEdgePathData = {
  duration?: number;
  spacing?: number;
  shape?: 'circle' | 'box' | 'diamond';
  color?: string;
  size?: number;
};

type AnimatedEdgePathProps = Pick<EdgeProps, 'id' | 'style' | 'markerEnd'> & {
  path: string;
  data?: AnimatedEdgePathData;
  glowPrefix: string;
};

const shapeRenderers: Record<
  NonNullable<AnimatedEdgePathData['shape']>,
  (size: number, color: string) => React.JSX.Element
> = {
  circle: (size, color) => (
    <>
      <circle r={size * 0.85} fill={color} fillOpacity={0.26} />
      <circle r={size / 2} fill={color} fillOpacity={0.95} />
    </>
  ),
  box: (size, color) => {
    const haloSize = size * 1.6;
    return (
      <>
        <rect
          x={-haloSize / 2}
          y={-haloSize / 2}
          width={haloSize}
          height={haloSize}
          rx={3}
          fill={color}
          fillOpacity={0.26}
        />
        <rect x={-size / 2} y={-size / 2} width={size} height={size} rx={2} fill={color} fillOpacity={0.95} />
      </>
    );
  },
  diamond: (size, color) => {
    const haloRadius = size * 0.85;
    const radius = size / 2;
    return (
      <>
        <polygon
          points={`0,${-haloRadius} ${haloRadius},0 0,${haloRadius} ${-haloRadius},0`}
          fill={color}
          fillOpacity={0.26}
        />
        <polygon points={`0,${-radius} ${radius},0 0,${radius} ${-radius},0`} fill={color} fillOpacity={0.95} />
      </>
    );
  },
};

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    setReduced(mediaQuery.matches);
    mediaQuery.addEventListener('change', onChange);
    return () => mediaQuery.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

export function getAnimatedEdgeTiming(duration: number, spacing: number) {
  const count = Math.max(2, Math.ceil(duration / spacing - 0.001));
  return { count, step: duration / count };
}

export function AnimatedEdgePath({ id, path, data, style, markerEnd, glowPrefix: _glowPrefix }: AnimatedEdgePathProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const duration = data?.duration ?? 2;
  const spacing = data?.spacing ?? 0.35;
  const shape = data?.shape ?? 'circle';
  const color = data?.color ?? 'var(--t-blue, #0a84ff)';
  const size = data?.size ?? 8;
  const { count, step } = getAnimatedEdgeTiming(duration, spacing);
  const renderShape = shapeRenderers[shape] ?? shapeRenderers.circle;

  if (prefersReducedMotion) {
    return <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />;
  }

  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />
      {Array.from({ length: count }, (_, index) => (
        <g key={index}>
          <animateMotion
            dur={`${duration}s`}
            repeatCount="indefinite"
            begin={`-${(index * step).toFixed(2)}s`}
            path={path}
          />
          {renderShape(size, color)}
        </g>
      ))}
    </>
  );
}
