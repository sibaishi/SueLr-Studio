import type { CanvasPoint, CanvasTransform } from '../nodeCanvasTransform';

export type ToolMode =
  'brush' | 'eraser' | 'eyedropper' | 'text' | 'selection' | 'fill' | 'gradient' | 'shape' | 'recognize';
export type ViewMode = 'draw' | 'pan';
export type SizeMode = 'canvas' | 'image' | 'layer';

export type BrushPoint = { x: number; y: number; radius: number };

export type TextDraft = {
  x: number;
  y: number;
  text: string;
};

export interface NodeCanvasEditorModalProps {
  src?: string;
  theme?: 'dark' | 'light';
  nodeLabel?: string;
  onClose: () => void;
  onSavePaint: (file: File) => Promise<void>;
  onExportLayer?: (file: File) => Promise<void>;
}

export type CanvasDimensions = { width: number; height: number };

export type TransformSession = { source: HTMLCanvasElement; initial: CanvasTransform; frame: CanvasTransform };

export type CanvasLayer = {
  id: string;
  name: string;
  pixels: HTMLCanvasElement;
  x: number;
  y: number;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blend: GlobalCompositeOperation;
};

export type CanvasSnapshot = CanvasDimensions & { layers: CanvasLayer[]; activeId: string };

export type SnapshotHistory = {
  entries: CanvasSnapshot[];
  index: number;
};

export type GradientGuide = { start: CanvasPoint; end: CanvasPoint };

export const BLEND_MODES = [
  ['source-over', '正常'],
  ['multiply', '正片叠底'],
  ['screen', '滤色'],
  ['overlay', '叠加'],
] as const;

export const SKETCH_DIMENSIONS = { width: 768, height: 768 };
export const MIN_SKETCH_SIDE = 64;
export const MAX_SKETCH_SIDE = 2048;
export const MAX_IMAGE_SIDE = 8192;
export const MAX_CANVAS_PIXELS = 32_000_000;
export const HISTORY_PIXEL_BUDGET = 64_000_000;
export const SKETCH_RATIOS = [
  [1, 1],
  [4, 3],
  [3, 4],
  [4, 5],
  [3, 2],
  [2, 3],
  [16, 9],
  [9, 16],
] as const;
export const DEFAULT_BRUSH_SIZE = 26;
export const MIN_BRUSH_SIZE = 1;
export const MAX_BRUSH_SIZE = 300;
export const DEFAULT_BRUSH_OPACITY = 100;
export const MIN_BRUSH_OPACITY = 10;
export const STUDIO_COLOR_SWATCHES = [
  '#111111',
  '#ffffff',
  '#ef4444',
  '#f59e0b',
  '#22c55e',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
] as const;
export const MIN_ZOOM = 0.35;
export const MAX_ZOOM = 4;
