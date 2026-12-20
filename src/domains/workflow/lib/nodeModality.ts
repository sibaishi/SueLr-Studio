import { classifyIoValue, readIoNodeFiles } from './ioNodeFiles';

export type NodeContentKind = 'text' | 'image' | 'video' | 'audio';
export type IoNodeKind = NodeContentKind | 'mixed' | null;
export type AiPrimaryMode = 'chat' | 'image' | 'video' | 'audio';
export type AiRuntimeMode = AiPrimaryMode | 'midjourney';

export interface NodeModalityVisual {
  kind: NodeContentKind;
  label: string;
  aiLabel: string;
  ioLabel: string;
  shortTag: string;
  description: string;
  color: string;
}

export const NODE_MODALITY_VISUALS: Record<NodeContentKind, NodeModalityVisual> = {
  text: {
    kind: 'text',
    label: '文本',
    aiLabel: '文本 AI',
    ioLabel: '文本',
    shortTag: '文',
    description: '对话、文案、提示词与分镜',
    color: '#3B82F6',
  },
  image: {
    kind: 'image',
    label: '图像',
    aiLabel: '图像 AI',
    ioLabel: '图片',
    shortTag: '图',
    description: '文生图、图生图与专业精修',
    color: '#8B5CF6',
  },
  video: {
    kind: 'video',
    label: '视频',
    aiLabel: '视频 AI',
    ioLabel: '视频',
    shortTag: '视',
    description: '图生视频、首尾帧与运镜',
    color: '#F59E0B',
  },
  audio: {
    kind: 'audio',
    label: '音频',
    aiLabel: '音频 AI',
    ioLabel: '音频',
    shortTag: '音',
    description: '语音合成与音轨处理',
    color: '#10B981',
  },
};

export const AI_PRIMARY_MODE_OPTIONS: ReadonlyArray<{
  mode: AiPrimaryMode;
  kind: NodeContentKind;
  label: string;
  shortLabel: string;
  description: string;
  color: string;
}> = [
  {
    mode: 'chat',
    kind: 'text',
    label: '文本对话',
    shortLabel: '文本',
    description: '自由对话、文案改写、分镜与视觉反推',
    color: NODE_MODALITY_VISUALS.text.color,
  },
  {
    mode: 'image',
    kind: 'image',
    label: '图像生成',
    shortLabel: '图像',
    description: '文生图、多图参考、Midjourney 与重打光',
    color: NODE_MODALITY_VISUALS.image.color,
  },
  {
    mode: 'video',
    kind: 'video',
    label: '视频生成',
    shortLabel: '视频',
    description: '文生/图生视频、首尾帧与多模态参考',
    color: NODE_MODALITY_VISUALS.video.color,
  },
  {
    mode: 'audio',
    kind: 'audio',
    label: '语音合成',
    shortLabel: '音频',
    description: '文本转语音与多音色合成',
    color: NODE_MODALITY_VISUALS.audio.color,
  },
];

const VALID_CONTENT_KINDS = new Set<string>(['text', 'image', 'video', 'audio']);
const VALID_AI_RUNTIME_MODES = new Set<string>(['chat', 'image', 'video', 'audio', 'midjourney']);

export function aiModeToContentKind(mode: string | null | undefined): NodeContentKind | null {
  if (!mode) return null;
  if (mode === 'chat' || mode === 'text') return 'text';
  if (mode === 'image' || mode === 'midjourney') return 'image';
  if (mode === 'video') return 'video';
  if (mode === 'audio') return 'audio';
  return null;
}

export function contentKindToAiPrimaryMode(kind: NodeContentKind): AiPrimaryMode {
  return kind === 'text' ? 'chat' : kind;
}

/**
 * Resolve the explicit or legacy runtime mode of an AI node.
 * Returns `null` for freshly created untyped AI nodes (blank state).
 */
export function resolveAiRuntimeMode(
  data: Record<string, unknown> | undefined | null,
  inferModeFromModel?: (modelValue: string) => AiRuntimeMode | null,
): AiRuntimeMode | null {
  if (!data) return null;
  const rawMode = typeof data.mode === 'string' ? data.mode.trim() : '';
  if (VALID_AI_RUNTIME_MODES.has(rawMode)) {
    return rawMode as AiRuntimeMode;
  }

  // Backward compatibility: legacy nodes without explicit `mode` but already configured.
  const model = typeof data.model === 'string' ? data.model.trim() : '';
  if (model) {
    return inferModeFromModel?.(model) ?? 'chat';
  }
  if (typeof data.imageTaskMode === 'string' && data.imageTaskMode.trim()) return 'image';
  if (typeof data.mjMode === 'string' && data.mjMode.trim()) return 'midjourney';
  if (typeof data.voice === 'string' && data.voice.trim()) return 'audio';
  if (
    (typeof data.systemPrompt === 'string' && data.systemPrompt.trim()) ||
    (typeof data.prompt === 'string' && data.prompt.trim()) ||
    (typeof data.textPreset === 'string' && data.textPreset.trim())
  ) {
    return 'chat';
  }
  return null;
}

export function resolveAiPrimaryMode(
  data: Record<string, unknown> | undefined | null,
  inferModeFromModel?: (modelValue: string) => AiRuntimeMode | null,
): AiPrimaryMode | null {
  const runtime = resolveAiRuntimeMode(data, inferModeFromModel);
  if (!runtime) return null;
  return runtime === 'midjourney' ? 'image' : runtime;
}

/**
 * Resolve the effective content kind of an IO node.
 * Strictly content-driven: inspects own content or upstream items, returning `null` when empty.
 * Returns `'mixed'` only for legacy nodes containing multiple distinct content types.
 */
export function resolveIoKind(
  data: Record<string, unknown> | undefined | null,
  upstreamTypes?: ReadonlyArray<string>,
): IoNodeKind {
  if (!data) return null;

  const ownText = typeof data.text === 'string' ? data.text.trim() : '';
  const files = readIoNodeFiles(data);
  const foundKinds = new Set<NodeContentKind>();

  if (ownText) {
    const inferredTextKind = classifyIoValue(ownText);
    if (VALID_CONTENT_KINDS.has(inferredTextKind)) {
      foundKinds.add(inferredTextKind as NodeContentKind);
    } else {
      foundKinds.add('text');
    }
  }

  for (const file of files) {
    if (Array.isArray(file.content)) {
      for (const entry of file.content) {
        const s = String(entry ?? '').trim();
        if (!s) continue;
        const k = classifyIoValue(s);
        foundKinds.add(VALID_CONTENT_KINDS.has(k) ? (k as NodeContentKind) : 'text');
      }
      continue;
    }
    if (!file.src.trim()) continue;
    const k = VALID_CONTENT_KINDS.has(file.kind) ? (file.kind as NodeContentKind) : classifyIoValue(file.src);
    foundKinds.add(VALID_CONTENT_KINDS.has(k) ? (k as NodeContentKind) : 'image');
  }

  if (foundKinds.size > 1) return 'mixed';
  if (foundKinds.size === 1) return Array.from(foundKinds)[0];

  if (upstreamTypes && upstreamTypes.length > 0) {
    const upKinds = new Set<NodeContentKind>();
    for (const t of upstreamTypes) {
      if (VALID_CONTENT_KINDS.has(t)) upKinds.add(t as NodeContentKind);
    }
    if (upKinds.size > 1) return 'mixed';
    if (upKinds.size === 1) return Array.from(upKinds)[0];
  }

  // Content-driven: once all own & upstream content is cleared, IO returns to untyped blank state.
  return null;
}

export function getNodeVisualMeta(
  nodeType: 'ai' | 'io',
  data: Record<string, unknown> | undefined | null,
  upstreamTypes?: ReadonlyArray<string>,
): {
  kind: NodeContentKind | 'mixed' | null;
  color: string;
  defaultLabel: string;
  typeBadge: string;
} {
  if (nodeType === 'ai') {
    const runtime = resolveAiRuntimeMode(data);
    const kind = aiModeToContentKind(runtime);
    if (!kind) {
      return {
        kind: null,
        color: '#0A84FF',
        defaultLabel: 'AI',
        typeBadge: '待选型',
      };
    }
    const visual = NODE_MODALITY_VISUALS[kind];
    return {
      kind,
      color: visual.color,
      defaultLabel: visual.aiLabel,
      typeBadge: runtime === 'midjourney' ? 'MJ' : visual.label,
    };
  }

  const ioKind = resolveIoKind(data, upstreamTypes);
  if (!ioKind) {
    return {
      kind: null,
      color: '#5E5CE6',
      defaultLabel: 'IO',
      typeBadge: '输入',
    };
  }
  if (ioKind === 'mixed') {
    return {
      kind: 'mixed',
      color: '#6366F1',
      defaultLabel: '混合素材',
      typeBadge: '混合',
    };
  }
  const visual = NODE_MODALITY_VISUALS[ioKind];
  return {
    kind: ioKind,
    color: visual.color,
    defaultLabel: visual.ioLabel,
    typeBadge: visual.ioLabel,
  };
}

/**
 * Normalize manual output selection indices on an AI node.
 * Returns `null` when all outputs should flow downstream (default automation mode).
 */
export function normalizeSelectedOutputIndices(raw: unknown, totalCount: number): number[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || totalCount <= 1) return null;
  const unique = Array.from(
    new Set(
      raw
        .map((value) => (typeof value === 'number' ? Math.trunc(value) : Number.NaN))
        .filter((index) => Number.isInteger(index) && index >= 0 && index < totalCount),
    ),
  ).sort((a, b) => a - b);
  if (unique.length === 0 || unique.length >= totalCount) return null;
  return unique;
}

/**
 * Filter an array of outputs by `selectedOutputIndices`.
 * When `selectedOutputIndices` is null/empty (default), returns the full array intact.
 */
export function selectOutputSubset<T>(items: readonly T[], rawIndices: unknown): T[] {
  const indices = normalizeSelectedOutputIndices(rawIndices, items.length);
  if (!indices) return [...items];
  return indices.map((index) => items[index]);
}
