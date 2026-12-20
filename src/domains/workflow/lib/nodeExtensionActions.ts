import type { Node } from '@xyflow/react';
import type { InitialCanvasLayer, StudioTab } from '@/domains/image-studio/node-canvas/types';
import { buildDefaultData } from '@/domains/workflow/components/flowCanvasHelpers';
import { getNodeDef } from '@/domains/workflow/lib/constants';
import { getEffectiveNodeSize } from '@/domains/workflow/lib/groupLayout';
import { imageFileNameFromUrl } from '@/domains/workflow/lib/ioImageFiles';
import { buildIoFilePatch, classifyIoValue, readIoNodeFiles } from '@/domains/workflow/lib/ioNodeFiles';
import { selectOutputSubset } from '@/domains/workflow/lib/nodeModality';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { filterAiInputSlots } from '@/domains/workflow/lib/store/helpers';
import type { PromptBinding } from '@/shared/workflow/prompt-images';

export const OPEN_CANVAS_STUDIO_EVENT = 'workflow:open-canvas-studio';

export interface OpenCanvasStudioDetail {
  nodeId: string;
  initialStudioTab?: StudioTab;
  initialInpaintTaskMode?: 'inpaint' | 'erase';
  initialLayers?: InitialCanvasLayer[];
  src?: string;
  nodeLabel?: string;
  onSavePaint?: (file: File) => Promise<void>;
}

export interface NodeMediaSummary {
  images: string[];
  texts: string[];
  audios: string[];
  videos: string[];
  layerLabels: string[];
  isDecomposedLayers: boolean;
}

export interface DeriveLinkedIoOptions {
  label?: string;
  text?: string;
  imageUrls?: string[];
  offsetX?: number;
  offsetY?: number;
  select?: boolean;
  /**
   * Only connect an incoming edge when creating a pure passthrough IO node without own derived data.
   * In SueLr Studio, incoming edges turn an IO node into a passthrough mirror whose upstream overrides own content.
   */
  connectFromSource?: boolean;
}

export type ImageTaskMode =
  | 'generate'
  | 'inpaint'
  | 'erase'
  | 'outpaint'
  | 'upscale'
  | 'decompose'
  | 'remove-bg'
  | 'relight'
  | 'multi-view'
  | 'scene-swap'
  | 'face-edit';

export type MultiViewPreset = 'three-view' | 'turnaround' | 'multi-angle';
export type SceneSwapMode = 'replace-bg' | 'ecommerce-studio' | 'virtual-tryon';
export type FaceEditMode = 'expression' | 'face-swap';
export type ExpressionPreset = 'smile' | 'laugh' | 'serious' | 'surprised' | 'closed-eyes' | 'look-camera';

export interface RelightConfig {
  azimuth: number;
  elevation: number;
  colorTemp: number;
  intensity: number;
  preset?: string;
}

export type TextPreset = 'chat' | 'prompt-engineer' | 'storyboard' | 'copywriter' | 'reverse-prompt' | 'critic';
export type BatchSeparator = 'auto' | 'line' | 'blank-line' | 'json';

export interface DeriveLinkedAiOptions {
  label?: string;
  mode: 'image' | 'chat';
  model?: string;
  prompt?: string;
  systemPrompt?: string;
  imageTaskMode?: ImageTaskMode;
  background?: string;
  upscaleMode?: string;
  upscaleScale?: string;
  layerCount?: number;
  textPreset?: TextPreset;
  batchMode?: boolean;
  batchSeparator?: BatchSeparator;
  mask?: string;
  ratio?: string;
  output_format?: string;
  enableWebSearch?: boolean;
  multiViewPreset?: MultiViewPreset;
  sceneSwapMode?: SceneSwapMode;
  faceEditMode?: FaceEditMode;
  expressionPreset?: ExpressionPreset;
  relightConfig?: RelightConfig;
  extraSourceNodeIds?: string[];
  autoRun?: boolean;
  offsetX?: number;
  offsetY?: number;
  select?: boolean;
}

export interface StoryboardShot {
  title: string;
  scene: string;
  prompt: string;
  camera?: string;
  duration?: string;
  dialogue?: string;
}

export type TextSplitStrategy = 'auto' | 'paragraphs' | 'lines' | 'numbered' | 'json';

const DEFAULT_DERIVE_GAP_X = 120;
const STORYBOARD_MAX_SHOTS = 12;
const STORYBOARD_ROW_HEIGHT = 260;
const SPLIT_TEXT_MAX_ITEMS = 16;
const SPLIT_TEXT_ROW_HEIGHT = 220;

const IMAGE_URL_HINT_RE =
  /^(data:image\/|blob:|https?:\/\/.+\.(?:png|jpe?g|gif|webp|avif|bmp|svg|heic)(?:[?#]|$)|\/api\/.+\.(?:png|jpe?g|gif|webp|avif|bmp|svg|heic)(?:[?#]|$))/i;
const AUDIO_URL_HINT_RE =
  /^(?:data:audio\/|(?:https?:\/\/|\/api\/).+\.(?:mp3|wav|ogg|aac|flac|m4a|opus|wma)(?:[?#]|$))/i;
const VIDEO_URL_HINT_RE = /^(?:data:video\/|(?:https?:\/\/|\/api\/).+\.(?:mp4|webm|mov|mkv|m4v|avi|flv)(?:[?#]|$))/i;

function pushUnique(target: string[], raw: unknown): void {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value || target.includes(value)) return;
  target.push(value);
}

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(collectStrings);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.url === 'string') return [record.url];
    if (typeof record.src === 'string') return [record.src];
    if (typeof record.path === 'string') return [record.path];
    if (typeof record.filePath === 'string') return [record.filePath];
  }
  return [];
}

function classifyMediaString(value: string): 'image' | 'video' | 'audio' | 'text' {
  if (VIDEO_URL_HINT_RE.test(value)) return 'video';
  if (AUDIO_URL_HINT_RE.test(value)) return 'audio';
  const kind = classifyIoValue(value);
  if (kind !== 'text') return kind;
  if (IMAGE_URL_HINT_RE.test(value)) return 'image';
  return 'text';
}

function normalizeDeclaredKind(rawKind: unknown): 'image' | 'video' | 'audio' | 'text' | null {
  if (typeof rawKind !== 'string') return null;
  const lower = rawKind.trim().toLowerCase();
  if (!lower) return null;
  if (lower === 'image' || lower.startsWith('image/')) return 'image';
  if (lower === 'video' || lower.startsWith('video/')) return 'video';
  if (lower === 'audio' || lower.startsWith('audio/')) return 'audio';
  if (lower === 'text' || lower.startsWith('text/')) return 'text';
  return null;
}

function pushClassifiedValue(
  buckets: { images: string[]; texts: string[]; audios: string[]; videos: string[] },
  value: string,
  declaredKind?: unknown,
): void {
  const trimmed = value.trim();
  if (!trimmed) return;
  const kind = normalizeDeclaredKind(declaredKind) ?? classifyMediaString(trimmed);
  if (kind === 'image') pushUnique(buckets.images, trimmed);
  else if (kind === 'audio') pushUnique(buckets.audios, trimmed);
  else if (kind === 'video') pushUnique(buckets.videos, trimmed);
  else pushUnique(buckets.texts, trimmed);
}

function readLayerMeta(output: Record<string, unknown> | undefined, nodeData: Record<string, unknown>) {
  const meta =
    output?.meta && typeof output.meta === 'object' && !Array.isArray(output.meta)
      ? (output.meta as Record<string, unknown>)
      : undefined;
  const layerLabels = Array.isArray(meta?.layerLabels)
    ? meta.layerLabels.map((item) => String(item ?? '').trim()).filter(Boolean)
    : [];
  const isDecomposedLayers = Boolean(
    meta?.imageTaskMode === 'decompose' || nodeData.imageTaskMode === 'decompose' || layerLabels.length >= 2,
  );
  return { layerLabels, isDecomposedLayers };
}

export function collectNodeMedia(
  node: Pick<Node, 'id' | 'type' | 'data'> | null | undefined,
  nodeOutputs: Record<string, Record<string, unknown>> = {},
): NodeMediaSummary {
  if (!node || (node.type !== 'io' && node.type !== 'ai')) {
    return { images: [], texts: [], audios: [], videos: [], layerLabels: [], isDecomposedLayers: false };
  }

  const data = (node.data || {}) as Record<string, unknown>;
  const output = nodeOutputs[node.id];
  const buckets = {
    images: [] as string[],
    texts: [] as string[],
    audios: [] as string[],
    videos: [] as string[],
  };
  const { layerLabels, isDecomposedLayers } = readLayerMeta(output, data);

  if (node.type === 'ai') {
    const mode = String(data.mode || 'chat');
    if (mode === 'image' || mode === 'midjourney') {
      const raw = output?.result ?? output?.images;
      const allImages = collectStrings(raw)
        .map((item) => item.trim())
        .filter(
          (trimmed) => Boolean(trimmed) && (classifyMediaString(trimmed) === 'image' || trimmed.startsWith('/api/')),
        );
      for (const trimmed of selectOutputSubset(allImages, data.selectedOutputIndices)) {
        pushUnique(buckets.images, trimmed);
      }
    } else if (mode === 'audio') {
      const raw = output?.result ?? output?.audio ?? output?.audios;
      const allAudios = collectStrings(raw)
        .map((item) => item.trim())
        .filter(
          (trimmed) =>
            Boolean(trimmed) &&
            (classifyMediaString(trimmed) === 'audio' || trimmed.startsWith('/api/') || /^https?:\/\//i.test(trimmed)),
        );
      for (const trimmed of selectOutputSubset(allAudios, data.selectedOutputIndices)) {
        pushUnique(buckets.audios, trimmed);
      }
    } else if (mode === 'video') {
      const raw = output?.result ?? output?.video ?? output?.videos;
      const allVideos = collectStrings(raw)
        .map((item) => item.trim())
        .filter(
          (trimmed) =>
            Boolean(trimmed) &&
            (classifyMediaString(trimmed) === 'video' || trimmed.startsWith('/api/') || /^https?:\/\//i.test(trimmed)),
        );
      for (const trimmed of selectOutputSubset(allVideos, data.selectedOutputIndices)) {
        pushUnique(buckets.videos, trimmed);
      }
    } else if (mode === 'chat') {
      const raw = output?.result ?? output?.response;
      for (const item of collectStrings(raw)) {
        const trimmed = item.trim();
        if (!trimmed) continue;
        if (classifyMediaString(trimmed) === 'text') {
          pushUnique(buckets.texts, trimmed);
        }
      }
    }

    return {
      ...buckets,
      layerLabels,
      isDecomposedLayers: isDecomposedLayers && buckets.images.length > 0,
    };
  }

  // IO node: inspect own text, structured content/files, and filePath
  const ownText = typeof data.text === 'string' ? data.text.trim() : '';
  if (ownText) {
    pushClassifiedValue(buckets, ownText);
  }

  const ioFiles = readIoNodeFiles(data);
  for (const file of ioFiles) {
    if (Array.isArray(file.content)) {
      for (const item of collectStrings(file.content)) {
        pushClassifiedValue(buckets, item);
      }
      continue;
    }

    const src = file.src.trim();
    if (!src) continue;
    const declaredKind =
      file.kind === 'image' || file.kind === 'audio' || file.kind === 'video' ? file.kind : undefined;
    pushClassifiedValue(buckets, src, declaredKind);
  }

  // Support legacy/external IO `filePath` and `files` fields cleanly
  if (typeof data.filePath === 'string' && data.filePath.trim()) {
    pushClassifiedValue(buckets, data.filePath);
  }
  if (Array.isArray(data.files)) {
    for (const entry of data.files) {
      if (typeof entry === 'string') {
        pushClassifiedValue(buckets, entry);
      } else if (entry && typeof entry === 'object') {
        const record = entry as Record<string, unknown>;
        const rawSrc = record.url ?? record.src ?? record.path ?? record.filePath;
        if (typeof rawSrc === 'string' && rawSrc.trim()) {
          pushClassifiedValue(buckets, rawSrc, record.kind ?? record.type);
        }
      }
    }
  }

  // Fallback to runtime output for passthrough IO nodes
  if (
    buckets.images.length === 0 &&
    buckets.texts.length === 0 &&
    buckets.audios.length === 0 &&
    buckets.videos.length === 0 &&
    output
  ) {
    for (const item of collectStrings(output.result)) {
      pushClassifiedValue(buckets, item);
    }
  }

  return {
    ...buckets,
    layerLabels,
    isDecomposedLayers: isDecomposedLayers && buckets.images.length > 0,
  };
}

export function pickPreferredModelForMode(
  mode: 'image' | 'chat' | 'video' | 'audio',
  options?: { preferDecompose?: boolean; preferredModel?: string },
): string {
  const state = useWorkflowStore.getState();
  const primaryBucket = state.availableModels?.[mode] || [];
  const bucket = mode === 'image' ? [...primaryBucket, ...(state.availableModels?.midjourney || [])] : primaryBucket;
  const configuredFallback = (state.projectModels || [])
    .filter(
      (model) =>
        model.configured && model.enabled && (model.type === mode || (mode === 'image' && model.type === 'midjourney')),
    )
    .map((model) => ({ value: model.modelId, modelId: model.modelId }));

  const candidates = bucket.length > 0 ? bucket : configuredFallback;
  if (candidates.length === 0) return '';

  const preferred = options?.preferredModel?.trim();
  if (preferred) {
    const exact = candidates.find((item) => item.value === preferred || item.modelId === preferred);
    if (exact) return exact.value;
  }

  if (mode === 'image' && options?.preferDecompose) {
    const geminiOrNano = candidates.find((item) => /nano-banana|gemini/i.test(item.modelId || item.value));
    if (geminiOrNano) return geminiOrNano.value;
    const gptImage = candidates.find((item) => /gpt-image/i.test(item.modelId || item.value));
    if (gptImage) return gptImage.value;
  }

  return candidates[0]?.value || '';
}

function selectSingleNode(nodeId: string): void {
  useWorkflowStore.setState((state) => ({
    nodes: state.nodes.map((node) => ({ ...node, selected: node.id === nodeId })),
    selectedNodeId: nodeId,
  }));
}

export function deriveLinkedIoNode(sourceNodeId: string, options: DeriveLinkedIoOptions = {}): string | null {
  const store = useWorkflowStore.getState();
  const sourceNode = store.nodes.find((node) => node.id === sourceNodeId);
  if (!sourceNode) return null;

  const sourceSize = getEffectiveNodeSize(sourceNode);
  const position = {
    x: Math.round(sourceNode.position.x + sourceSize.width + (options.offsetX ?? DEFAULT_DERIVE_GAP_X)),
    y: Math.round(sourceNode.position.y + (options.offsetY ?? 0)),
  };

  const data: Record<string, unknown> = { ...buildDefaultData('io') };
  if (options.label?.trim()) {
    data.label = options.label.trim();
  }

  const trimmedText = typeof options.text === 'string' ? options.text.trim() : '';
  if (trimmedText) {
    data.text = trimmedText;
    data.ioKind = 'text';
  }

  const imageUrls = (options.imageUrls || []).map((url) => String(url || '').trim()).filter(Boolean);
  if (imageUrls.length > 0) {
    const filePatch = buildIoFilePatch(
      imageUrls.map((url, index) => ({
        index,
        content: url,
        kind: 'image',
        name: imageFileNameFromUrl(url),
        src: url,
      })),
    );
    Object.assign(data, filePatch);
    if (!trimmedText) data.ioKind = 'image';
  }

  const newNodeId = store.addNode('io', position, data);
  const hasOwnDerivedContent = Boolean(trimmedText || imageUrls.length > 0);
  if (options.connectFromSource && !hasOwnDerivedContent) {
    useWorkflowStore.getState().addEdge(sourceNodeId, 'result', newNodeId, 'input');
  }

  if (options.select !== false) {
    selectSingleNode(newNodeId);
  }

  return newNodeId;
}

/**
 * Split a legacy mixed IO node (containing multiple distinct content types) into pure typed IO nodes,
 * preserving outgoing connections so existing workflows keep running cleanly.
 */
export function splitMixedIoNode(nodeId: string): string[] {
  const store = useWorkflowStore.getState();
  const node = store.nodes.find((item) => item.id === nodeId && item.type === 'io');
  if (!node) return [];
  const data = (node.data || {}) as Record<string, unknown>;
  const text = typeof data.text === 'string' ? data.text.trim() : '';
  const files = readIoNodeFiles(data).filter((file) => !Array.isArray(file.content) && file.src.trim());

  const byKind = new Map<'text' | 'image' | 'video' | 'audio', typeof files>();
  for (const file of files) {
    const kind =
      file.kind === 'image' || file.kind === 'video' || file.kind === 'audio'
        ? file.kind
        : (classifyIoValue(file.src) as 'text' | 'image' | 'video' | 'audio');
    const bucket = byKind.get(kind) ?? [];
    bucket.push(file);
    byKind.set(kind, bucket);
  }

  const parts: Array<{ kind: 'text' | 'image' | 'video' | 'audio'; patch: Record<string, unknown> }> = [];
  if (text) {
    parts.push({
      kind: 'text',
      patch: {
        ioKind: 'text',
        text,
        content: [],
        _fileIds: [],
        _fileKinds: [],
        _fileNames: [],
        _fileOrder: [],
        _thumbnails: {},
      },
    });
  }
  for (const kind of ['image', 'video', 'audio'] as const) {
    const group = byKind.get(kind);
    if (!group?.length) continue;
    parts.push({
      kind,
      patch: {
        ioKind: kind,
        text: '',
        ...buildIoFilePatch(group),
      },
    });
  }
  if (parts.length <= 1) return [];

  const outgoingEdges = store.edges.filter((edge) => edge.source === nodeId);
  const [first, ...rest] = parts;
  store.updateNodeData(nodeId, first.patch);

  const createdIds: string[] = [nodeId];
  const baseSize = getEffectiveNodeSize(node);
  rest.forEach((part, idx) => {
    const nextStore = useWorkflowStore.getState();
    const newId = nextStore.addNode(
      'io',
      {
        x: Math.round(node.position.x),
        y: Math.round(node.position.y + (idx + 1) * (baseSize.height + 28)),
      },
      {
        ...buildDefaultData('io'),
        ...part.patch,
      },
    );
    createdIds.push(newId);
    for (const edge of outgoingEdges) {
      useWorkflowStore
        .getState()
        .addEdge(newId, edge.sourceHandle || 'result', edge.target, edge.targetHandle || 'input');
    }
  });

  selectSingleNode(nodeId);
  return createdIds;
}

export function deriveLinkedAiNode(sourceNodeId: string, options: DeriveLinkedAiOptions): string | null {
  const store = useWorkflowStore.getState();
  const sourceNode = store.nodes.find((node) => node.id === sourceNodeId);
  if (!sourceNode) return null;

  const extraSourceNodes = (options.extraSourceNodeIds || [])
    .filter((id, index, list) => Boolean(id) && id !== sourceNodeId && list.indexOf(id) === index)
    .map((id) => store.nodes.find((node) => node.id === id))
    .filter((node): node is NonNullable<typeof node> => Boolean(node));

  const allSourceNodes = [sourceNode, ...extraSourceNodes];
  const maxRightEdge = allSourceNodes.reduce((maxRight, node) => {
    const size = getEffectiveNodeSize(node);
    return Math.max(maxRight, node.position.x + size.width);
  }, sourceNode.position.x + getEffectiveNodeSize(sourceNode).width);
  const anchorY =
    extraSourceNodes.length > 0 && options.offsetY === undefined
      ? allSourceNodes.reduce((sum, node) => sum + node.position.y, 0) / allSourceNodes.length
      : sourceNode.position.y;
  const position = {
    x: Math.round(maxRightEdge + (options.offsetX ?? DEFAULT_DERIVE_GAP_X)),
    y: Math.round(anchorY + (options.offsetY ?? 0)),
  };

  const sourceModel =
    sourceNode.type === 'ai' && sourceNode.data?.mode === options.mode
      ? String(sourceNode.data?.model || '').trim()
      : '';
  const model =
    options.model?.trim() ||
    pickPreferredModelForMode(options.mode, {
      preferDecompose: options.imageTaskMode === 'decompose',
      preferredModel: options.imageTaskMode === 'decompose' ? undefined : sourceModel,
    });

  const data: Record<string, unknown> = {
    ...buildDefaultData('ai'),
    mode: options.mode,
    ...(model ? { model } : {}),
  };

  if (options.label?.trim()) data.label = options.label.trim();
  if (options.prompt !== undefined) data.prompt = options.prompt;
  if (options.systemPrompt !== undefined) data.systemPrompt = options.systemPrompt;
  if (options.imageTaskMode !== undefined) data.imageTaskMode = options.imageTaskMode;
  if (options.background !== undefined) data.background = options.background;
  if (options.upscaleMode !== undefined) data.upscaleMode = options.upscaleMode;
  if (options.upscaleScale !== undefined) data.upscaleScale = options.upscaleScale;
  if (options.layerCount !== undefined) data.layerCount = options.layerCount;
  if (options.textPreset !== undefined) data.textPreset = options.textPreset;
  if (options.batchMode !== undefined) data.batchMode = options.batchMode;
  if (options.batchSeparator !== undefined) data.batchSeparator = options.batchSeparator;
  if (options.mask !== undefined) data.mask = options.mask;
  if (options.ratio !== undefined) data.ratio = options.ratio;
  if (options.output_format !== undefined) data.output_format = options.output_format;
  if (options.enableWebSearch !== undefined) data.enableWebSearch = options.enableWebSearch;
  if (options.multiViewPreset !== undefined) data.multiViewPreset = options.multiViewPreset;
  if (options.sceneSwapMode !== undefined) data.sceneSwapMode = options.sceneSwapMode;
  if (options.faceEditMode !== undefined) data.faceEditMode = options.faceEditMode;
  if (options.expressionPreset !== undefined) data.expressionPreset = options.expressionPreset;
  if (options.relightConfig !== undefined) data.relightConfig = { ...options.relightConfig };

  const newNodeId = store.addNode('ai', position, data);
  const latestStore = useWorkflowStore.getState();
  latestStore.addEdge(sourceNodeId, 'result', newNodeId, 'input');
  for (const extraNode of extraSourceNodes) {
    if (extraNode.id !== newNodeId) {
      latestStore.addEdge(extraNode.id, 'result', newNodeId, 'input');
    }
  }

  if (options.select !== false) {
    selectSingleNode(newNodeId);
  }

  if (options.autoRun !== false) {
    void useWorkflowStore.getState().executeWorkflowToNode(newNodeId);
  }

  return newNodeId;
}

function readOptionalString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }
  return undefined;
}

function normalizeShotObject(raw: unknown, index: number): StoryboardShot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const prompt = readOptionalString(record, [
    'prompt',
    'visualPrompt',
    'visual_prompt',
    'imagePrompt',
    'image_prompt',
    'description',
    '画面提示词',
    '提示词',
    '画面描述',
    '画面',
  ]);
  const scene = readOptionalString(record, ['scene', 'setting', 'location', '场景', '场景与时间']) ?? '';
  const title = readOptionalString(record, ['title', 'name', 'shot', 'heading', '标题', '镜头']) ?? `镜头 ${index + 1}`;
  const camera = readOptionalString(record, ['camera', 'shotType', 'movement', '景别与运镜', '景别', '运镜']);
  const duration = readOptionalString(record, ['duration', 'time', 'length', '时长']);
  const dialogue = readOptionalString(record, ['dialogue', 'narration', 'voiceover', '台词', '旁白', '台词/旁白']);

  const effectivePrompt = prompt || scene;
  if (!effectivePrompt) return null;

  return {
    title,
    scene,
    prompt: effectivePrompt,
    ...(camera ? { camera } : {}),
    ...(duration ? { duration } : {}),
    ...(dialogue ? { dialogue } : {}),
  };
}

function parseShotsFromJsonPayload(parsed: unknown): StoryboardShot[] {
  let rawList: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    if (Array.isArray(record.shots)) rawList = record.shots;
    else if (Array.isArray(record.storyboard)) rawList = record.storyboard;
    else if (Array.isArray(record.scenes)) rawList = record.scenes;
  }

  if (!rawList || rawList.length === 0) return [];
  return rawList
    .map((item, index) => normalizeShotObject(item, index))
    .filter((shot): shot is StoryboardShot => shot !== null);
}

function tryExtractJsonCandidates(rawText: string): unknown[] {
  const candidates: unknown[] = [];

  // 1. Fenced code blocks (check in reverse so trailing storyboard JSON block wins first)
  const fencedRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  const fencedMatches: string[] = [];
  for (const match of rawText.matchAll(fencedRegex)) {
    const body = match[1]?.trim();
    if (body) fencedMatches.push(body);
  }
  for (let i = fencedMatches.length - 1; i >= 0; i -= 1) {
    try {
      candidates.push(JSON.parse(fencedMatches[i]));
    } catch {
      // ignore non-JSON fences
    }
  }

  // 2. Direct JSON text
  const trimmed = rawText.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      candidates.push(JSON.parse(trimmed));
    } catch {
      // ignore
    }
  }

  // 3. Embedded JSON object containing "shots"
  const shotsKeyIndex = rawText.indexOf('"shots"');
  if (shotsKeyIndex >= 0) {
    const startIdx = rawText.lastIndexOf('{', shotsKeyIndex);
    const endIdx = rawText.lastIndexOf('}');
    if (startIdx >= 0 && endIdx > startIdx) {
      try {
        candidates.push(JSON.parse(rawText.slice(startIdx, endIdx + 1)));
      } catch {
        // ignore
      }
    }
  }

  return candidates;
}

const EXPLICIT_SHOT_HEADING_RE =
  /^\s*(?:#{1,6}\s*|\*\*\s*)?(?:(?:镜头|分镜|Shot|Scene)\s*#?\s*\d+)(?:\s*[:：\-—.|、]\s*|\s+)(.*)$/i;
const NUMBERED_SHOT_HEADING_RE = /^\s*(?:#{1,6}\s*)?\d+[.、)]\s+(?:\*\*)?(.+?)(?:\*\*)?\s*$/;

function stripMarkdownFormatting(text: string): string {
  return text
    .replace(/^\*{1,2}|\*{1,2}$/g, '')
    .replace(/^`+|`+$/g, '')
    .trim();
}

function parseShotSection(headerTitle: string, bodyLines: string[], index: number): StoryboardShot | null {
  let scene = '';
  let prompt = '';
  let camera = '';
  let duration = '';
  let dialogue = '';
  const freeLines: string[] = [];

  for (const rawLine of bodyLines) {
    const line = rawLine.replace(/^\s*[-*•]\s*/, '').trim();
    if (!line) continue;

    const fieldMatch = line.match(
      /^(?:\*\*)?(场景与时间|场景|Scene|画面提示词|生图提示词|提示词|画面描述|画面|Prompt|景别与运镜|景别|运镜|Camera|时长|Duration|台词\/旁白|台词|旁白|Dialogue)(?:\*\*)?\s*[:：]\s*(.+)$/i,
    );
    if (fieldMatch) {
      const key = fieldMatch[1].toLowerCase();
      const val = stripMarkdownFormatting(fieldMatch[2]);
      if (!val) continue;
      if (/^(场景|scene)/.test(key)) scene = val;
      else if (/^(画面|提示词|生图|prompt)/.test(key)) prompt = val;
      else if (/^(景别|运镜|camera)/.test(key)) camera = val;
      else if (/^(时长|duration)/.test(key)) duration = val;
      else if (/^(台词|旁白|dialogue)/.test(key)) dialogue = val;
      continue;
    }

    freeLines.push(stripMarkdownFormatting(line));
  }

  const cleanedTitle = stripMarkdownFormatting(headerTitle) || `镜头 ${index + 1}`;
  const effectivePrompt = prompt || freeLines.join(' ').trim() || scene || cleanedTitle;
  if (!effectivePrompt) return null;

  return {
    title: cleanedTitle,
    scene,
    prompt: effectivePrompt,
    ...(camera ? { camera } : {}),
    ...(duration ? { duration } : {}),
    ...(dialogue ? { dialogue } : {}),
  };
}

export function parseStoryboardShots(rawText: string): StoryboardShot[] {
  const input = String(rawText || '').trim();
  if (!input) return [];

  // 1. JSON candidates (fenced JSON block or bare JSON)
  for (const candidate of tryExtractJsonCandidates(input)) {
    const parsedShots = parseShotsFromJsonPayload(candidate);
    if (parsedShots.length > 0) return parsedShots;
  }

  // Strip fenced code blocks before Markdown heading parsing so broken JSON isn't treated as lines
  const markdownText = input.replace(/```[\s\S]*?```/g, '').trim();
  if (!markdownText) return [];

  const lines = markdownText.split(/\r?\n/);

  // 2. Explicit "镜头 N" / "分镜 N" / "Shot N" / "Scene N" headings
  const explicitStarts: Array<{ lineIndex: number; title: string }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(EXPLICIT_SHOT_HEADING_RE);
    if (match) {
      const trailing = stripMarkdownFormatting(match[1] || '');
      explicitStarts.push({
        lineIndex: i,
        title: trailing || stripMarkdownFormatting(lines[i].replace(/^#{1,6}\s*/, '')),
      });
    }
  }

  if (explicitStarts.length > 0) {
    const shots: StoryboardShot[] = [];
    for (let i = 0; i < explicitStarts.length; i += 1) {
      const start = explicitStarts[i];
      const endLine = i + 1 < explicitStarts.length ? explicitStarts[i + 1].lineIndex : lines.length;
      const bodyLines = lines.slice(start.lineIndex + 1, endLine);
      const shot = parseShotSection(start.title, bodyLines, i);
      if (shot) shots.push(shot);
    }
    if (shots.length > 0) return shots;
  }

  // 3. Numbered Markdown shot items ("1. 镜头标题\n  - 画面提示词：..." or "1. 镜头描述")
  const numberedStarts: Array<{ lineIndex: number; title: string }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(NUMBERED_SHOT_HEADING_RE);
    if (match) {
      numberedStarts.push({
        lineIndex: i,
        title: stripMarkdownFormatting(match[1]),
      });
    }
  }

  if (numberedStarts.length >= 2) {
    const hasStoryboardSignal =
      /(镜头|分镜|景别|运镜|特写|全景|中景|远景|提示词|画面|shot|scene|camera|prompt)/i.test(markdownText) ||
      numberedStarts.some((item, idx) => {
        const nextLine = idx + 1 < numberedStarts.length ? numberedStarts[idx + 1].lineIndex : lines.length;
        return lines.slice(item.lineIndex + 1, nextLine).some((l) => l.trim().length > 0);
      });

    if (hasStoryboardSignal) {
      const shots: StoryboardShot[] = [];
      for (let i = 0; i < numberedStarts.length; i += 1) {
        const start = numberedStarts[i];
        const endLine = i + 1 < numberedStarts.length ? numberedStarts[i + 1].lineIndex : lines.length;
        const bodyLines = lines.slice(start.lineIndex + 1, endLine);
        const shot = parseShotSection(start.title, bodyLines, i);
        if (shot) shots.push(shot);
      }
      if (shots.length > 0) return shots;
    }
  }

  return [];
}

function formatStoryboardShotCardText(shot: StoryboardShot, index: number): string {
  const lines: string[] = [];
  if (shot.title) lines.push(`【镜头 ${index + 1}】${shot.title}`);
  if (shot.scene) lines.push(`场景：${shot.scene}`);
  if (shot.camera) lines.push(`运镜：${shot.camera}`);
  if (shot.duration) lines.push(`时长：${shot.duration}`);
  if (shot.dialogue) lines.push(`台词：${shot.dialogue}`);
  if (shot.prompt && lines.length <= 1) {
    lines.push(shot.prompt);
  }
  return lines.join('\n').trim() || shot.prompt;
}

export function expandStoryboardToCanvas(
  sourceNodeId: string,
  rawText: string,
): { createdCount: number; nodeIds: string[] } {
  const shots = parseStoryboardShots(rawText).slice(0, STORYBOARD_MAX_SHOTS);
  if (shots.length === 0) return { createdCount: 0, nodeIds: [] };

  const store = useWorkflowStore.getState();
  const sourceNode = store.nodes.find((node) => node.id === sourceNodeId);
  if (!sourceNode) return { createdCount: 0, nodeIds: [] };

  const preferredImageModel = pickPreferredModelForMode('image');
  const nodeIds: string[] = [];

  for (let index = 0; index < shots.length; index += 1) {
    const shot = shots[index];
    const rowOffsetY = index * STORYBOARD_ROW_HEIGHT;
    const shotLabel =
      shot.title && !/^镜头\s*\d+/.test(shot.title) ? `镜头 ${index + 1} · ${shot.title}` : `镜头 ${index + 1}`;
    const ioNodeId = deriveLinkedIoNode(sourceNodeId, {
      label: shotLabel,
      text: formatStoryboardShotCardText(shot, index),
      offsetX: DEFAULT_DERIVE_GAP_X,
      offsetY: rowOffsetY,
      select: false,
    });
    if (!ioNodeId) continue;
    nodeIds.push(ioNodeId);

    const aiNodeId = deriveLinkedAiNode(ioNodeId, {
      label: `生图 ${index + 1}`,
      mode: 'image',
      model: preferredImageModel,
      prompt: shot.prompt,
      autoRun: false,
      offsetX: DEFAULT_DERIVE_GAP_X,
      offsetY: 0,
      select: false,
    });
    if (aiNodeId) {
      nodeIds.push(aiNodeId);
    }
  }

  return { createdCount: shots.length, nodeIds };
}

function formatJsonItem(item: unknown): string {
  if (typeof item === 'string') return item.trim();
  if (typeof item === 'number' || typeof item === 'boolean') return String(item);
  if (item && typeof item === 'object' && !Array.isArray(item)) {
    const record = item as Record<string, unknown>;
    const primary = readOptionalString(record, ['prompt', 'text', 'content', 'description', 'title']);
    if (primary) return primary;
    return JSON.stringify(record);
  }
  return '';
}

function splitJsonTextItems(raw: string): string[] {
  for (const candidate of tryExtractJsonCandidates(raw)) {
    if (Array.isArray(candidate)) {
      const items = candidate.map(formatJsonItem).filter(Boolean);
      if (items.length > 0) return items;
    } else if (candidate && typeof candidate === 'object') {
      const record = candidate as Record<string, unknown>;
      for (const key of ['items', 'prompts', 'shots', 'list', 'lines', 'texts']) {
        if (Array.isArray(record[key])) {
          const items = (record[key] as unknown[]).map(formatJsonItem).filter(Boolean);
          if (items.length > 0) return items;
        }
      }
    }
  }
  return [];
}

function splitNumberedTextItems(raw: string): string[] {
  const lines = raw.split(/\r?\n/);
  const items: string[] = [];
  let current: string[] = [];

  for (const line of lines) {
    const match = line.match(/^\s*(?:\d+[.、)]|第[一二三四五六七八九十\d]+[条项段章])\s+(.*)$/);
    if (match) {
      if (current.length > 0) {
        items.push(current.join('\n').trim());
      }
      current = [match[1].trim()];
    } else if (current.length > 0 && line.trim()) {
      current.push(line.trim());
    }
  }
  if (current.length > 0) {
    items.push(current.join('\n').trim());
  }
  return items.filter(Boolean);
}

function splitParagraphItems(raw: string): string[] {
  return raw
    .split(/\r?\n\s*\r?\n+/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
}

function splitLineItems(raw: string): string[] {
  return raw
    .split(/\r?\n+/)
    .map((line) => line.replace(/^\s*[-*•]\s+/, '').trim())
    .filter(Boolean);
}

export function splitTextItems(text: string, strategy: TextSplitStrategy = 'auto'): string[] {
  const raw = String(text || '').trim();
  if (!raw) return [];

  if (strategy === 'json') return splitJsonTextItems(raw);
  if (strategy === 'numbered') return splitNumberedTextItems(raw);
  if (strategy === 'paragraphs') return splitParagraphItems(raw);
  if (strategy === 'lines') return splitLineItems(raw);

  // 'auto': JSON -> numbered -> paragraphs -> lines
  const jsonItems = splitJsonTextItems(raw);
  if (jsonItems.length >= 2) return jsonItems;

  const numberedItems = splitNumberedTextItems(raw);
  if (numberedItems.length >= 2) return numberedItems;

  const paragraphItems = splitParagraphItems(raw);
  if (paragraphItems.length >= 2) return paragraphItems;

  return splitLineItems(raw);
}

export function splitTextToDownstreamIoNodes(
  sourceNodeId: string,
  text: string,
  strategy: TextSplitStrategy = 'auto',
): { createdCount: number; nodeIds: string[] } {
  const items = splitTextItems(text, strategy).slice(0, SPLIT_TEXT_MAX_ITEMS);
  if (items.length === 0) return { createdCount: 0, nodeIds: [] };

  const nodeIds: string[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const newId = deriveLinkedIoNode(sourceNodeId, {
      label: `拆分片段 ${index + 1}`,
      text: items[index],
      offsetX: DEFAULT_DERIVE_GAP_X,
      offsetY: index * SPLIT_TEXT_ROW_HEIGHT,
      select: index === 0,
    });
    if (newId) nodeIds.push(newId);
  }

  return { createdCount: nodeIds.length, nodeIds };
}

export function expandVariationsToCanvas(
  sourceNodeId: string,
  variations: Array<{ title: string; prompt: string }>,
): string[] {
  const validVariations = variations
    .map((item) => ({
      title: String(item.title || '').trim(),
      prompt: String(item.prompt || '').trim(),
    }))
    .filter((item) => Boolean(item.prompt));
  if (validVariations.length === 0) return [];

  const store = useWorkflowStore.getState();
  if (!store.nodes.some((node) => node.id === sourceNodeId)) return [];

  const nodeIds: string[] = [];
  for (let index = 0; index < validVariations.length; index += 1) {
    const item = validVariations[index];
    const newId = deriveLinkedIoNode(sourceNodeId, {
      label: item.title || `裂变 ${index + 1}`,
      text: item.prompt,
      offsetX: DEFAULT_DERIVE_GAP_X,
      offsetY: index * SPLIT_TEXT_ROW_HEIGHT,
      select: index === 0,
      connectFromSource: false,
    });
    if (newId) nodeIds.push(newId);
  }

  return nodeIds;
}

function getSortedSourceNodes(sourceNodeIds: string[], nodes: Node[]): Node[] {
  const uniqueIds = Array.from(new Set(sourceNodeIds.filter(Boolean)));
  const nodeMap = new Map(nodes.map((node) => [node.id, node]));
  return uniqueIds
    .map((id) => nodeMap.get(id))
    .filter((node): node is Node => Boolean(node))
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
}

export function mergeTextNodesToIoNode(sourceNodeIds: string[], separator = '\n\n'): string | null {
  const store = useWorkflowStore.getState();
  const sortedNodes = getSortedSourceNodes(sourceNodeIds, store.nodes);
  if (sortedNodes.length === 0) return null;

  const textParts: string[] = [];
  for (const node of sortedNodes) {
    const media = collectNodeMedia(node, store.nodeOutputs);
    const joined = media.texts.join('\n').trim();
    if (joined) textParts.push(joined);
  }

  const mergedText = textParts.join(separator).trim();
  if (!mergedText) return null;

  const maxRightEdge = sortedNodes.reduce((maxRight, node) => {
    const size = getEffectiveNodeSize(node);
    return Math.max(maxRight, node.position.x + size.width);
  }, sortedNodes[0].position.x + getEffectiveNodeSize(sortedNodes[0]).width);
  const anchorY = sortedNodes.reduce((sum, node) => sum + node.position.y, 0) / sortedNodes.length;

  const position = {
    x: Math.round(maxRightEdge + DEFAULT_DERIVE_GAP_X),
    y: Math.round(anchorY),
  };

  const data: Record<string, unknown> = {
    ...buildDefaultData('io'),
    label: '合并文本',
    text: mergedText,
  };

  const newNodeId = store.addNode('io', position, data);
  selectSingleNode(newNodeId);
  return newNodeId;
}

export function deriveMergedAiNode(
  sourceNodeIds: string[],
  options?: { mode?: 'chat' | 'image' | 'video'; label?: string; model?: string },
): string | null {
  const store = useWorkflowStore.getState();
  const sortedNodes = getSortedSourceNodes(sourceNodeIds, store.nodes);
  if (sortedNodes.length === 0) return null;

  const maxRightEdge = sortedNodes.reduce((maxRight, node) => {
    const size = getEffectiveNodeSize(node);
    return Math.max(maxRight, node.position.x + size.width);
  }, sortedNodes[0].position.x + getEffectiveNodeSize(sortedNodes[0]).width);
  const anchorY = sortedNodes.reduce((sum, node) => sum + node.position.y, 0) / sortedNodes.length;

  const position = {
    x: Math.round(maxRightEdge + DEFAULT_DERIVE_GAP_X),
    y: Math.round(anchorY),
  };

  const mode = options?.mode ?? 'chat';
  const model = options?.model?.trim() || pickPreferredModelForMode(mode);

  const data: Record<string, unknown> = {
    ...buildDefaultData('ai'),
    mode,
    label: options?.label?.trim() || '多文本融合',
    ...(model ? { model } : {}),
  };

  const newNodeId = store.addNode('ai', position, data);
  const latestStore = useWorkflowStore.getState();
  for (const sourceNode of sortedNodes) {
    if (sourceNode.id === newNodeId) continue;
    const outputHandle = getNodeDef(sourceNode.type || '')?.outputs?.[0]?.id || 'result';
    latestStore.addEdge(sourceNode.id, outputHandle, newNodeId, 'input');
  }

  const connected = useWorkflowStore.getState();
  const { acceptedSlots } = filterAiInputSlots(newNodeId, mode, connected.edges, connected.nodes);
  let prompt = '';
  const refs: PromptBinding[] = [];
  for (const slot of acceptedSlots) {
    if (slot.type !== 'text') continue;
    if (prompt) prompt += '\n';
    const token = `@text${refs.length + 1}`;
    refs.push({ offset: prompt.length, id: slot.id, length: token.length });
    prompt += token;
  }
  connected.updateNodeData(
    newNodeId,
    mode === 'chat' ? { systemPrompt: prompt, systemPromptRefs: refs } : { prompt, promptRefs: refs },
  );
  selectSingleNode(newNodeId);
  return newNodeId;
}
