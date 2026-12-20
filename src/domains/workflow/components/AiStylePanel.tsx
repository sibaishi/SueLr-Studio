import {
  ArrowCounterClockwise,
  BookOpen,
  CaretDown,
  Clock,
  Crosshair,
  Cube,
  Gauge,
  GitFork,
  Globe,
  GridNine,
  Image,
  MagicWand,
  Mountains,
  Ruler,
  SlidersHorizontal,
  Smiley,
  Sparkle,
  SpeakerHigh,
  SpinnerGap,
  Sun,
  TextAa,
  X,
} from '@phosphor-icons/react';
import type { Node as FlowNodeType } from '@xyflow/react';
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { inferImageThumbnailUrl } from '@/domains/workflow/components/nodes/NodeMedia';
import { resolveStylePanelInput } from '@/domains/workflow/components/stylePanelInputResolver';
import {
  StylePanelPopoverButton,
  WorkflowStylePanelShell,
} from '@/domains/workflow/components/WorkflowStylePanelShell';
import { addIoFiles } from '@/domains/workflow/lib/addIoFiles';
import {
  generatePromptVariations,
  optimizePrompt,
  type PromptOptimizeAction,
} from '@/domains/workflow/lib/api/extensions';
import { getNodeDef } from '@/domains/workflow/lib/constants';
import { resolveWorkflowConnections } from '@/domains/workflow/lib/executionGraph';
import { imageFileNameFromUrl, resolveWorkflowMediaUrl } from '@/domains/workflow/lib/ioImageFiles';
import { buildIoFilePatch, findEditableIoNode } from '@/domains/workflow/lib/ioNodeFiles';
import { expandVariationsToCanvas } from '@/domains/workflow/lib/nodeExtensionActions';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import {
  expandAiInputSlots,
  filterAiInputSlots,
  type InputOrderMap,
  readInputOrder,
} from '@/domains/workflow/lib/store/helpers';
import { loadJSON } from '@/shared/runtime';
import type { ApiConfig } from '@/shared/types';
import {
  isSeedream55,
  resolveImageModelCapabilities,
  supportsImageResolution,
} from '@/shared/workflow/image-capabilities';
import {
  getVideoDurationValues,
  resolveSeedanceVersion,
  resolveVideoModelCapabilities,
  supportsVideoDuration,
  supportsVideoRatio,
  supportsVideoResolution,
} from '@/shared/workflow/video-capabilities';
import { ChoiceGroup, ControlField, MenuGroup, MenuItem, MenuTrigger } from '@/ui/MenuPrimitives';
import { TextComposer } from '@/ui/TextComposer';
import { ASSET_DRAG_MIME, type DraggedLibraryAsset } from './asset-library/assetDrag';
import { getNodeRenderRect } from './flowCanvasClipboard';
import { buildDefaultData } from './flowCanvasHelpers';
import { ImagePromptEditor, type ImagePromptHandle } from './ImagePromptEditor';

import {
  DECOMPOSE_LAYER_OPTIONS,
  EXPRESSION_PRESET_OPTIONS,
  MULTI_VIEW_PRESET_OPTIONS,
  SCENE_SWAP_MODE_OPTIONS,
  UPSCALE_MODE_OPTIONS,
  UPSCALE_SCALE_OPTIONS,
} from './imageTaskOptions';
import ModelTreeSelector from './ModelTreeSelector';
import { fileRawStore } from './nodes/io/fileRawStore';
import { endIoImageDrag, getIoImageDrag } from './nodes/io/ioImageDrag';
import { NodeInputAttachments } from './nodes/WorkflowContentPrimitives';
import { PromptLibraryPopover } from './PromptLibraryPopover';
import {
  DEFAULT_RELIGHT_CONFIG,
  formatRelightSummary,
  getRelightPresetLabel,
  normalizeRelightConfig,
  RelightControlWidget,
} from './RelightControlWidget';
import { StoryBiblePopover } from './StoryBiblePopover';
import './stylePanelExtensions.css';

const IMAGE_TASK_MODE_OPTIONS = [
  { label: '文生 / 图生图', shortLabel: '生图', value: 'generate' },
  { label: '局部重绘', shortLabel: '重绘', value: 'inpaint' },
  { label: '智能消除', shortLabel: '消除', value: 'erase' },
  { label: '自由扩图', shortLabel: '扩图', value: 'outpaint' },
  { label: '高清放大', shortLabel: '放大', value: 'upscale' },
  { label: '拆分图层', shortLabel: '拆图层', value: 'decompose' },
  { label: '智能抠图', shortLabel: '抠图', value: 'remove-bg' },
  { label: 'AI 重打光', shortLabel: '重打光', value: 'relight' },
  { label: '多视角 / 三视图', shortLabel: '多视角', value: 'multi-view' },
  { label: '换背景 / 棚拍 / 换装', shortLabel: '换场景', value: 'scene-swap' },
  { label: '换脸 / 表情微调', shortLabel: '人脸编辑', value: 'face-edit' },
] as const;

const FACE_EDIT_MODE_OPTIONS = [
  { label: '表情微调', value: 'expression' },
  { label: '双图换脸', value: 'face-swap' },
] as const;

const TEXT_PRESET_OPTIONS = [
  { label: '自由对话', value: 'chat' },
  { label: '提示词工程', value: 'prompt-engineer' },
  { label: '一键分镜脚本', value: 'storyboard' },
  { label: '爆款文案改写', value: 'copywriter' },
  { label: '视觉反推', value: 'reverse-prompt' },
  { label: 'AI 审片评审', value: 'critic' },
] as const;

const BATCH_SEPARATOR_OPTIONS = [
  { label: '自动', value: 'auto' },
  { label: '按行', value: 'lines' },
  { label: '空行', value: 'paragraphs' },
  { label: 'JSON', value: 'json' },
] as const;

const PROMPT_OPTIMIZE_ACTIONS: ReadonlyArray<{ action: PromptOptimizeAction; label: string; hint: string }> = [
  { action: 'enhance', label: '润色扩写', hint: '丰富细节与结构' },
  { action: 'translate-en', label: '专业英译', hint: '地道英文提示词' },
  { action: 'translate-zh', label: '专业中译', hint: '精准中文表达' },
  { action: 'cinematic', label: '镜头感增强', hint: '构图与运镜层次' },
  { action: 'concise', label: '精简提炼', hint: '去冗余留核心' },
];

const RATIO_OPTIONS = [
  { label: 'auto', value: 'auto' },
  { label: '1:1', value: '1:1' },
  { label: '4:3', value: '4:3' },
  { label: '3:4', value: '3:4' },
  { label: '16:9', value: '16:9' },
  { label: '9:16', value: '9:16' },
  { label: '3:2', value: '3:2' },
  { label: '2:3', value: '2:3' },
];

const FORMAT_OPTIONS = [
  { label: 'PNG', value: 'png' },
  { label: 'JPEG', value: 'jpeg' },
  { label: 'WEBP', value: 'webp' },
];

const IMAGE_BATCH_OPTIONS = Array.from({ length: 8 }, (_, index) => ({
  label: String(index + 1),
  value: String(index + 1),
}));

const MIDJOURNEY_MODE_OPTIONS = [
  { label: 'Fast', value: 'fast' },
  { label: 'Relax', value: 'relax' },
  { label: 'Turbo', value: 'turbo' },
];

const MIDJOURNEY_RATIO_OPTIONS = [
  ...RATIO_OPTIONS.filter(({ value }) => value !== 'auto'),
  { label: '21:9', value: '21:9' },
];

const MIDJOURNEY_VERSION_OPTIONS = [
  { label: '默认', value: '' },
  { label: 'V8.1', value: '8.1' },
  { label: 'V7', value: '7' },
  { label: 'V6.1', value: '6.1' },
  { label: 'Niji7', value: 'niji 7' },
  { label: 'Niji6', value: 'niji 6' },
];

function roundToNearest16(value: unknown) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 16) return 0;
  return Math.round(numeric / 16) * 16;
}

type InputThumb = {
  id: string;
  type: 'text' | 'image' | 'video' | 'audio';
  label: string;
  value: string;
  sourceNodeId: string;
  edgeId: string;
};

export default function AiStylePanel() {
  const nodes = useWorkflowStore((s) => s.nodes);
  const canvasEdges = useWorkflowStore((s) => s.edges);
  const edges = useMemo(() => resolveWorkflowConnections(nodes, canvasEdges), [nodes, canvasEdges]);
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const availableModels = useWorkflowStore((s) => s.availableModels);
  const projectModels = useWorkflowStore((s) => s.projectModels);
  const nodeOutputs = useWorkflowStore((s) => s.nodeOutputs);
  // Only show panel when exactly one panel-capable node is selected across all types
  const v3Node = (() => {
    const selectedPanelNodes = nodes.filter((n) => n.selected && (n.type === 'io' || n.type === 'ai'));
    if (selectedPanelNodes.length !== 1) return null;
    return selectedPanelNodes[0].type === 'ai' ? selectedPanelNodes[0] : null;
  })();

  const [openPopover, setOpenPopover] = useState<string | null>(null);
  const [panelDropActive, setPanelDropActive] = useState(false);
  const [optimizingAction, setOptimizingAction] = useState<PromptOptimizeAction | null>(null);
  const [optimizeError, setOptimizeError] = useState<string | null>(null);
  const [promptToolTab, setPromptToolTab] = useState<'optimize' | 'library'>('optimize');
  const [variations, setVariations] = useState<Array<{ title: string; prompt: string }>>([]);
  const [generatingVariations, setGeneratingVariations] = useState(false);
  const [variationError, setVariationError] = useState<string | null>(null);
  const [storyBibleExpanded, setStoryBibleExpanded] = useState(false);
  const [previousPromptSnapshot, setPreviousPromptSnapshot] = useState<{
    field: 'prompt' | 'systemPrompt';
    value: string;
  } | null>(null);
  const optimizeAbortRef = useRef<AbortController | null>(null);
  const variationRequestSeqRef = useRef(0);
  const activeNodeIdRef = useRef<string | undefined>(v3Node?.id);
  activeNodeIdRef.current = v3Node?.id;
  useEffect(() => {
    setOpenPopover(null);
    setPanelDropActive(false);
    optimizeAbortRef.current?.abort();
    optimizeAbortRef.current = null;
    variationRequestSeqRef.current += 1;
    setOptimizingAction(null);
    setOptimizeError(null);
    setPromptToolTab('optimize');
    setVariations([]);
    setGeneratingVariations(false);
    setVariationError(null);
    setStoryBibleExpanded(false);
    setPreviousPromptSnapshot(null);
  }, [v3Node?.id]);
  useEffect(
    () => () => {
      optimizeAbortRef.current?.abort();
    },
    [],
  );
  const typeGroupsRef = useRef<Record<string, { items: InputThumb[]; sourceNodeId: string }[]>>({});
  const imageEditor = useRef<ImagePromptHandle>(null);
  const [promptValue, setPromptValue] = useState('');

  const nodeData = (v3Node?.data || {}) as Record<string, unknown>;

  const setData = useCallback(
    (patch: Record<string, unknown>) => {
      if (v3Node) updateNodeData(v3Node.id, patch);
    },
    [v3Node, updateNodeData],
  );

  const handleGroupReorder = useCallback(
    (type: string, fromIdx: number, toIdx: number) => {
      const group = typeGroupsRef.current[type];
      if (!group || group.length === 0 || fromIdx === toIdx) return;
      const reordered = [...group.map((e) => e.items[0]?.edgeId || '')];
      const [moved] = reordered.splice(fromIdx, 1);
      reordered.splice(toIdx, 0, moved);

      const currentOrder = readInputOrder(v3Node);
      const newOrder: InputOrderMap = { ...currentOrder };
      for (const t of Object.keys(currentOrder)) {
        delete newOrder[t];
      }
      for (const t of Object.keys(typeGroupsRef.current)) {
        if (t === type) newOrder[t] = reordered;
        else newOrder[t] = typeGroupsRef.current[t].map((e) => e.items[0]?.edgeId || '');
      }
      // Preserve _legacy if it existed
      if (currentOrder._legacy) newOrder._legacy = currentOrder._legacy;

      setData({ inputOrder: newOrder });
    },
    [v3Node, setData],
  );

  // sync prompt from nodeData when node changes
  useEffect(() => {
    setPromptValue(String(nodeData.prompt || ''));
  }, [v3Node?.id, nodeData.prompt]);

  // ── mode detection (all hooks before early return) ──
  const selectedModel = v3Node ? String(((v3Node.data || {}) as Record<string, unknown>).model || '') : '';

  const isModelMatch = (m: { value: string; modelId: string }, modelValue: string) =>
    String(m.value) === modelValue || String(m.modelId) === modelValue;

  const determineMode = useCallback(
    (modelValue: string) => {
      if (!modelValue) return 'chat';
      if ((availableModels.image || []).some((m) => isModelMatch(m, modelValue))) return 'image';
      if ((availableModels.audio || []).some((m) => isModelMatch(m, modelValue))) return 'audio';
      if ((availableModels.video || []).some((m) => isModelMatch(m, modelValue))) return 'video';
      if ((availableModels.chat || []).some((m) => isModelMatch(m, modelValue))) return 'chat';
      if ((availableModels.midjourney || []).some((m) => isModelMatch(m, modelValue))) return 'midjourney';
      return 'chat';
    },
    [availableModels],
  );

  const seedream = isSeedream55(selectedModel);
  const imageResolutionOptions = useMemo(
    () =>
      resolveImageModelCapabilities(selectedModel).resolutions.map((value) => ({
        label: value === 'auto' ? (seedream ? '1.5K' : 'auto') : value.toUpperCase(),
        value,
      })),
    [seedream, selectedModel],
  );

  const currentMode = (nodeData.mode as string) || determineMode(selectedModel);

  const handleModelChange = useCallback(
    (value: string) => {
      const mode = determineMode(value);
      if (mode === 'image' && !supportsImageResolution(value, nodeData.imageResolution)) {
        setData({ model: value, mode, imageResolution: 'auto' });
        setOpenPopover(null);
        return;
      }
      if (mode !== 'video') {
        setData({ model: value, mode });
        setOpenPopover(null);
        return;
      }
      const capabilities = resolveVideoModelCapabilities(value);
      const patch: Record<string, unknown> = { model: value, mode };
      if (!supportsVideoDuration(value, Number(nodeData.duration ?? 5))) {
        patch.duration = capabilities.durations?.[0] ?? 5;
      }
      if (!supportsVideoRatio(value, String(nodeData.ratio ?? 'auto'))) {
        patch.ratio = 'auto';
      }
      if (!supportsVideoResolution(value, String(nodeData.videoResolution ?? 'auto'))) {
        patch.videoResolution = 'auto';
      }
      if (!capabilities.firstLastFrame && nodeData.firstLastFrame) {
        patch.firstLastFrame = false;
      }
      setData(patch);
      setOpenPopover(null);
    },
    [determineMode, nodeData, setData],
  );

  // ── type labels (used in both rawInputs & typeGroups, hoist before early return) ──
  const TYPE_ORDER_KEYS = ['text', 'image', 'video', 'audio'] as const;
  const TYPE_LABEL: Record<string, string> = { text: '文本', image: '图片', video: '视频', audio: '音频' };
  const getNodeTypeLabel = (type: string) => TYPE_LABEL[type] || type;

  // ── rawInputs (useMemo: must be before early return to keep hook count stable) ──
  const rawInputs: InputThumb[] = useMemo(() => {
    if (!v3Node) return [];
    const filterResult = filterAiInputSlots(v3Node.id, currentMode, edges, nodes);
    return filterResult.acceptedSlots.map((slot) => {
      const { sourceNode, type: finalType, value } = resolveStylePanelInput(slot, nodes, edges, nodeOutputs);

      const label =
        finalType === 'text' && slot.sourceNodeType === 'io'
          ? '文本'
          : slot.sourceNodeType === 'io'
            ? `文件${(slot.fileIdx ?? 0) + 1}`
            : finalType !== 'text'
              ? getNodeTypeLabel(finalType)
              : sourceNode?.type || '?';

      return { id: slot.id, type: finalType, label, value, sourceNodeId: slot.sourceNodeId, edgeId: slot.edgeId };
    });
  }, [v3Node, currentMode, edges, nodes, nodeOutputs]);

  // ── type-grouped per-item chips (match IoStylePanel upstream style) ──
  const typeGroups = useMemo(() => {
    if (!v3Node) return {} as Record<string, { sourceNodeId: string; sourceNodeLabel: string; items: InputThumb[] }[]>;
    const groups: Record<string, { sourceNodeId: string; sourceNodeLabel: string; items: InputThumb[] }[]> = {};
    const nodeInputOrder = readInputOrder(v3Node);

    for (const type of TYPE_ORDER_KEYS) {
      const typeInputs = rawInputs.filter((x) => x.type === type);
      if (typeInputs.length === 0) continue;

      const seenNodes = new Map<string, InputThumb[]>();
      for (const input of typeInputs) {
        const arr = seenNodes.get(input.sourceNodeId) ?? [];
        arr.push(input);
        seenNodes.set(input.sourceNodeId, arr);
      }

      const entries = Array.from(seenNodes.entries()).map(([sourceNodeId, items]) => {
        const src = nodes.find((n) => n.id === sourceNodeId);
        const srcDef = getNodeDef(src?.type || '');
        const srcData = src?.data as Record<string, unknown> | undefined;
        const nodeLabel = (typeof srcData?.label === 'string' ? srcData.label : '') || srcDef?.label || sourceNodeId;
        return { sourceNodeId, sourceNodeLabel: nodeLabel, items };
      });

      // Apply per-type edge ordering from inputOrder
      const typeOrder = nodeInputOrder[type];
      if (typeOrder && typeOrder.length > 0) {
        const orderMap = new Map(typeOrder.map((eid, i) => [eid, i]));
        entries.sort((a, b) => {
          const ai = orderMap.get(a.items[0]?.edgeId || '');
          const bi = orderMap.get(b.items[0]?.edgeId || '');
          if (ai !== undefined && bi !== undefined) return ai - bi;
          if (ai !== undefined) return -1;
          if (bi !== undefined) return 1;
          return 0;
        });
      }

      groups[type] = entries;
    }

    return groups;
  }, [rawInputs, nodes, v3Node]);

  // ── 模型三级树（must be before early return to keep hook count stable）──
  const catLabels: Record<string, string> = {
    chat: '对话',
    image: '图像',
    video: '视频',
    audio: '音频',
    midjourney: 'Midjourney',
  };
  const allModelOptions = [
    ...(availableModels.chat || []).map((m) => ({ ...m, _cat: 'chat' as const })),
    ...(availableModels.image || []).map((m) => ({ ...m, _cat: 'image' as const })),
    ...(availableModels.audio || []).map((m) => ({ ...m, _cat: 'audio' as const })),
    ...(availableModels.video || []).map((m) => ({ ...m, _cat: 'video' as const })),
    ...(availableModels.midjourney || []).map((m) => ({ ...m, _cat: 'midjourney' as const })),
  ];
  const modelTree: Array<{
    configName: string;
    configId: string;
    cats: Array<{ cat: string; label: string; models: typeof allModelOptions }>;
  }> = useMemo(() => {
    // 直接从 localStorage 读配置名，不依赖后端
    const localConfigs: ApiConfig[] = loadJSON('ai_configs', []);
    const configLabelMap = new Map(
      localConfigs.map((c, i) => [c.id, c.name?.trim() || c.base?.trim() || `API 配置 ${i + 1}`]),
    );

    const configs = new Map<string, { configName: string; cats: Record<string, typeof allModelOptions> }>();
    for (const m of allModelOptions) {
      const configName = configLabelMap.get(m.configId || '') || m.configName || m.configId || '未命名';
      const configId = m.configId || '';
      const config = configs.get(configId) || { configName, cats: {} };
      let categoryModels = config.cats[m._cat];
      if (!categoryModels) {
        categoryModels = [];
        config.cats[m._cat] = categoryModels;
      }
      categoryModels.push(m);
      configs.set(configId, config);
    }
    const catOrder = ['chat', 'image', 'video', 'audio', 'midjourney'];
    return Array.from(configs, ([configId, entry]) => ({
      configName: entry.configName,
      configId,
      cats: catOrder
        .filter((cat) => entry.cats[cat]?.length)
        .map((cat) => ({ cat, label: catLabels[cat] || cat, models: entry.cats[cat] })),
    }));
  }, [allModelOptions]);

  // ── pill value hints (must be before early return to keep hook count stable) ──
  const modelLabel = useMemo(() => {
    for (const cfg of modelTree) {
      for (const cat of cfg.cats) {
        const found = cat.models.find((m) => m.value === selectedModel || m.modelId === selectedModel);
        if (found) return found.label;
      }
    }
    return selectedModel || '选择模型';
  }, [modelTree, selectedModel]);

  const ratioHint = nodeData.ratio && nodeData.ratio !== 'auto' ? String(nodeData.ratio) : undefined;
  const storedImageResolution = String(nodeData.imageResolution ?? nodeData.resolution ?? '')
    .trim()
    .toLowerCase();
  const resolutionOption = imageResolutionOptions.find(({ value }) => value === (storedImageResolution || 'auto'));
  const imageResolution = resolutionOption?.value || (seedream ? '' : 'auto');
  const imageFormat = String(nodeData.output_format || 'png');
  const imageBatchCount = Math.max(1, Math.min(8, Number(nodeData.n ?? 1) || 1));
  const sizeHint =
    nodeData.width || nodeData.height ? `${nodeData.width || '自动'} × ${nodeData.height || '自动'}` : '自动';
  const formatHint = seedream
    ? resolutionOption?.label || '请重选档位'
    : imageResolution === 'auto'
      ? imageFormat.toUpperCase()
      : `${imageResolution.toUpperCase()} · ${imageFormat.toUpperCase()}`;
  const videoCapabilities = useMemo(() => resolveVideoModelCapabilities(selectedModel), [selectedModel]);
  const videoDurationOptions = useMemo(() => {
    const values = getVideoDurationValues(selectedModel).map((value) => ({
      label: `${value} 秒`,
      value: String(value),
    }));
    return videoCapabilities.allowAutoDuration ? [{ label: '自动', value: '-1' }, ...values] : values;
  }, [selectedModel, videoCapabilities]);
  const videoRatioOptions = useMemo(
    () => videoCapabilities.ratios.map((value) => ({ label: value === 'auto' ? '自动' : value, value })),
    [videoCapabilities],
  );
  const videoResolutionOptions = useMemo(
    () =>
      videoCapabilities.resolutions.map((value) => ({
        label: value === 'auto' ? '自动' : value.toUpperCase(),
        value,
      })),
    [videoCapabilities],
  );
  const videoDuration = String(nodeData.duration ?? 5);
  const durationHint =
    videoDurationOptions.find(({ value }) => value === videoDuration)?.label || `${videoDuration} 秒`;
  const videoRatio = String(nodeData.ratio ?? 'auto');
  const videoResolution = String(nodeData.videoResolution ?? 'auto');
  const videoResolutionHint = videoResolution === 'auto' ? '自动' : videoResolution.toUpperCase();
  const videoWatermark = nodeData.watermark === true ? 'on' : nodeData.watermark === false ? 'off' : 'default';
  const videoGenerateAudio =
    nodeData.generateAudio === true ? 'on' : nodeData.generateAudio === false ? 'off' : 'default';
  const videoFirstLastFrame = nodeData.firstLastFrame === true;
  const rawVideoInputCounts = useMemo(() => {
    if (!v3Node || currentMode !== 'video') return { image: 0, video: 0, audio: 0 };
    const expanded = expandAiInputSlots(v3Node.id, edges, nodes);
    const counts = { image: 0, video: 0, audio: 0 };
    for (const slot of expanded) {
      const resolved = resolveStylePanelInput(slot, nodes, edges, nodeOutputs);
      if (resolved.type === 'image') counts.image += 1;
      else if (resolved.type === 'video') counts.video += 1;
      else if (resolved.type === 'audio') counts.audio += 1;
    }
    return counts;
  }, [currentMode, edges, nodeOutputs, nodes, v3Node]);
  const imageInputCount = rawVideoInputCounts.image;
  const isSeedance25 = resolveSeedanceVersion(selectedModel) === '2.5';
  const videoInputCount = rawVideoInputCounts.video;
  const audioInputCount = rawVideoInputCounts.audio;
  const hasAdvancedVideoParams =
    videoCapabilities.watermark || videoCapabilities.generateAudio || videoCapabilities.firstLastFrame;
  const videoParamWarnings = useMemo(() => {
    if (currentMode !== 'video') return [];
    const warnings: string[] = [];
    if (imageInputCount > videoCapabilities.maxReferenceImages) {
      warnings.push(
        `当前模型最多接收 ${videoCapabilities.maxReferenceImages} 张图片（当前已连 ${imageInputCount} 张），超出部分将被截断。`,
      );
    }
    if (videoInputCount > videoCapabilities.maxReferenceVideos) {
      warnings.push(
        `当前模型最多接收 ${videoCapabilities.maxReferenceVideos} 个参考视频（当前已连 ${videoInputCount} 个），超出部分将被截断。`,
      );
    }
    if (videoCapabilities.referenceAudio) {
      if (audioInputCount > videoCapabilities.referenceAudio.maxCount) {
        warnings.push(
          `当前模型最多接收 ${videoCapabilities.referenceAudio.maxCount} 段参考音频（当前已连 ${audioInputCount} 段），超出部分将被截断。`,
        );
      }
    } else if (audioInputCount > 0) {
      warnings.push('当前模型不支持参考音频，连接音频不会被发送或可能报错。');
    }
    if (videoFirstLastFrame && imageInputCount < 2) {
      warnings.push('首尾帧模式需要至少 2 张图片（首帧和尾帧），不足 2 张时执行会报错。');
    }
    if (videoFirstLastFrame && imageInputCount > 2) {
      warnings.push('首尾帧只使用前两张图片；首帧、首尾帧与参考图/视频/音频互斥，请减少输入后执行。');
    }
    if (videoFirstLastFrame && (videoInputCount > 0 || audioInputCount > 0)) {
      warnings.push('首尾帧不能与参考视频或参考音频同时使用，执行时会报错。');
    }
    const isSingleFrameTask =
      !videoFirstLastFrame && imageInputCount === 1 && videoInputCount === 0 && audioInputCount === 0;
    if (isSeedance25 && (videoFirstLastFrame || isSingleFrameTask)) {
      warnings.push('Seedance 2.5 的首帧/首尾帧任务固定使用自适应比例，所选比例不会生效。');
    }
    if (videoCapabilities.referenceAudio && audioInputCount > 0) {
      warnings.push(
        `参考音频最多 ${videoCapabilities.referenceAudio.maxCount} 段，单段 ${videoCapabilities.referenceAudio.minSeconds}–${videoCapabilities.referenceAudio.maxSeconds} 秒，合计不超过 ${videoCapabilities.referenceAudio.maxTotalSeconds} 秒。`,
      );
    }
    return warnings;
  }, [
    audioInputCount,
    currentMode,
    imageInputCount,
    isSeedance25,
    videoCapabilities,
    videoFirstLastFrame,
    videoInputCount,
  ]);
  const mjMode = String(nodeData.mjMode || 'fast');
  const mjModeHint = MIDJOURNEY_MODE_OPTIONS.find(({ value }) => value === mjMode)?.label || mjMode;
  const mjAr = String(nodeData.mjAr || '1:1');

  const webSearchEnabled = nodeData.enableWebSearch === true;
  const selectedChatOption = useMemo(
    () => (availableModels.chat || []).find((m) => isModelMatch(m, selectedModel)),
    [availableModels.chat, selectedModel],
  );
  const hasNativeWebSearch = useMemo(() => {
    const candidateId = selectedChatOption?.modelId || selectedModel;
    if (!candidateId) return false;
    return projectModels.some(
      (model) => (model.modelId === candidateId || model.id === candidateId) && model.nativeWebSearch === true,
    );
  }, [projectModels, selectedChatOption, selectedModel]);
  const webSearchLabel = webSearchEnabled ? (hasNativeWebSearch ? '原生联网' : '联网检索') : '联网搜索';
  const webSearchTitle = hasNativeWebSearch
    ? webSearchEnabled
      ? '原生联网搜索（已开启）'
      : '原生联网搜索'
    : webSearchEnabled
      ? '通用在线联网检索（已开启，自动抓取网页上下文）'
      : '通用在线联网检索（自动抓取网页上下文）';

  const textPreset = String(nodeData.textPreset || 'chat');
  const textPresetLabel = TEXT_PRESET_OPTIONS.find((option) => option.value === textPreset)?.label || '自由对话';

  const imageTaskMode = String(nodeData.imageTaskMode || 'generate');
  const transparentBackground = nodeData.background === 'transparent';
  const imageTaskModeOption = IMAGE_TASK_MODE_OPTIONS.find((option) => option.value === imageTaskMode);
  const imageTaskModeHint =
    imageTaskMode === 'generate'
      ? transparentBackground
        ? '透明生图'
        : '生图'
      : imageTaskModeOption?.shortLabel || '生图';
  const upscaleScale = nodeData.upscaleScale === '4x' ? '4x' : '2x';
  const upscaleMode = nodeData.upscaleMode === 'creative' ? 'creative' : 'faithful';
  const decomposeLayerCount = Math.max(2, Math.min(6, Math.round(Number(nodeData.layerCount) || 4)));
  const relightConfig = useMemo(
    () =>
      normalizeRelightConfig(
        nodeData.relightConfig && typeof nodeData.relightConfig === 'object'
          ? (nodeData.relightConfig as Record<string, unknown>)
          : undefined,
      ),
    [nodeData.relightConfig],
  );
  const relightValueHint = getRelightPresetLabel(relightConfig.preset) || `${relightConfig.colorTemp}K`;
  const multiViewPreset = String(nodeData.multiViewPreset || 'three-view');
  const multiViewPresetLabel =
    MULTI_VIEW_PRESET_OPTIONS.find((option) => option.value === multiViewPreset)?.label || '三视图';
  const sceneSwapMode = String(nodeData.sceneSwapMode || 'replace-bg');
  const sceneSwapModeLabel =
    SCENE_SWAP_MODE_OPTIONS.find((option) => option.value === sceneSwapMode)?.label || '智能换背景';
  const faceEditMode = nodeData.faceEditMode === 'face-swap' ? 'face-swap' : 'expression';
  const expressionPreset = String(nodeData.expressionPreset || 'smile');
  const expressionPresetLabel =
    EXPRESSION_PRESET_OPTIONS.find((option) => option.value === expressionPreset)?.label || '微笑';
  const faceEditValueHint = faceEditMode === 'face-swap' ? '双图换脸' : `表情·${expressionPresetLabel}`;
  const hasMask = typeof nodeData.mask === 'string' && nodeData.mask.trim().length > 0;
  const showTransparentBgToggle =
    imageTaskMode === 'generate' || imageTaskMode === 'remove-bg' || imageTaskMode === 'decompose';

  const handleImageTaskModeChange = useCallback(
    (nextMode: string) => {
      const patch: Record<string, unknown> = { imageTaskMode: nextMode };
      if (nextMode === 'decompose' || nextMode === 'remove-bg') {
        patch.background = 'transparent';
        patch.output_format = 'png';
        if (nextMode === 'decompose' && !nodeData.layerCount) {
          patch.layerCount = 4;
        }
      } else if (nextMode === 'upscale') {
        if (!nodeData.upscaleScale) patch.upscaleScale = '2x';
        if (!nodeData.upscaleMode) patch.upscaleMode = 'faithful';
      } else if (nextMode === 'relight') {
        if (!nodeData.relightConfig) patch.relightConfig = { ...DEFAULT_RELIGHT_CONFIG };
      } else if (nextMode === 'multi-view') {
        if (!nodeData.multiViewPreset) patch.multiViewPreset = 'three-view';
      } else if (nextMode === 'scene-swap') {
        if (!nodeData.sceneSwapMode) patch.sceneSwapMode = 'replace-bg';
      } else if (nextMode === 'face-edit') {
        if (!nodeData.faceEditMode) patch.faceEditMode = 'expression';
        if (!nodeData.expressionPreset) patch.expressionPreset = 'smile';
      }
      setData(patch);
      setOpenPopover(null);
    },
    [
      nodeData.expressionPreset,
      nodeData.faceEditMode,
      nodeData.layerCount,
      nodeData.multiViewPreset,
      nodeData.relightConfig,
      nodeData.sceneSwapMode,
      nodeData.upscaleMode,
      nodeData.upscaleScale,
      setData,
    ],
  );

  const handleToggleTransparentBg = useCallback(() => {
    if (transparentBackground) {
      setData({ background: undefined });
    } else {
      setData({ background: 'transparent', output_format: 'png' });
    }
  }, [setData, transparentBackground]);

  const handleOptimizePrompt = useCallback(
    async (action: PromptOptimizeAction) => {
      if (!v3Node || optimizingAction) return;
      const field: 'prompt' | 'systemPrompt' = currentMode === 'chat' ? 'systemPrompt' : 'prompt';
      const rawPrompt = String(nodeData[field] || '');
      const trimmedPrompt = rawPrompt.trim();
      if (!trimmedPrompt) {
        setOptimizeError(field === 'systemPrompt' ? '请先输入系统提示词内容' : '请先输入提示词内容');
        return;
      }

      optimizeAbortRef.current?.abort();
      const controller = new AbortController();
      optimizeAbortRef.current = controller;
      const targetNodeId = v3Node.id;
      const targetMode: 'image' | 'video' | 'chat' =
        currentMode === 'image' ? 'image' : currentMode === 'video' ? 'video' : 'chat';

      setOptimizingAction(action);
      setOptimizeError(null);
      try {
        const result = await optimizePrompt(
          {
            prompt: trimmedPrompt,
            targetMode,
            action,
            targetModel: selectedModel || undefined,
          },
          controller.signal,
        );
        if (controller.signal.aborted || activeNodeIdRef.current !== targetNodeId) return;
        setPreviousPromptSnapshot({ field, value: rawPrompt });
        updateNodeData(targetNodeId, { [field]: result.prompt });
        setOpenPopover(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setOptimizeError(err instanceof Error && err.message ? err.message : '提示词优化失败，请稍后重试');
      } finally {
        if (optimizeAbortRef.current === controller) {
          optimizeAbortRef.current = null;
          setOptimizingAction(null);
        }
      }
    },
    [currentMode, nodeData, optimizingAction, selectedModel, updateNodeData, v3Node],
  );

  const handleUndoOptimize = useCallback(() => {
    if (!previousPromptSnapshot) return;
    setData({ [previousPromptSnapshot.field]: previousPromptSnapshot.value });
    setPreviousPromptSnapshot(null);
    setOptimizeError(null);
    setOpenPopover(null);
  }, [previousPromptSnapshot, setData]);

  const batchMode = nodeData.batchMode === true;
  const batchSeparator =
    typeof nodeData.batchSeparator === 'string' &&
    ['auto', 'lines', 'paragraphs', 'json'].includes(nodeData.batchSeparator)
      ? nodeData.batchSeparator
      : 'auto';
  const storyBibleIds = useMemo(
    () =>
      Array.isArray(nodeData.storyBibleIds)
        ? nodeData.storyBibleIds.map((id) => String(id).trim()).filter(Boolean)
        : [],
    [nodeData.storyBibleIds],
  );
  const hasOrchestrationExtras = batchMode || storyBibleIds.length > 0;
  const orchestrationMoreHint =
    batchMode && storyBibleIds.length > 0
      ? `批量·${storyBibleIds.length}卡`
      : batchMode
        ? '批量'
        : storyBibleIds.length > 0
          ? `设定 ${storyBibleIds.length}`
          : undefined;

  const handleGenerateVariations = useCallback(async () => {
    if (!v3Node || generatingVariations || optimizingAction) return;
    const field: 'prompt' | 'systemPrompt' = currentMode === 'chat' ? 'systemPrompt' : 'prompt';
    const trimmedPrompt = String(nodeData[field] || '').trim();
    if (!trimmedPrompt) {
      setVariationError(field === 'systemPrompt' ? '请先输入系统提示词内容' : '请先输入提示词内容');
      return;
    }

    const targetNodeId = v3Node.id;
    const requestSeq = variationRequestSeqRef.current + 1;
    variationRequestSeqRef.current = requestSeq;
    const targetMode: 'image' | 'video' | 'chat' =
      currentMode === 'image' ? 'image' : currentMode === 'video' ? 'video' : 'chat';

    setGeneratingVariations(true);
    setVariationError(null);
    try {
      const result = await generatePromptVariations({
        prompt: trimmedPrompt,
        targetMode,
        count: 4,
      });
      if (variationRequestSeqRef.current !== requestSeq || activeNodeIdRef.current !== targetNodeId) return;
      const list = Array.isArray(result?.variations) ? result.variations.filter((item) => item?.prompt?.trim()) : [];
      if (list.length === 0) {
        setVariations([]);
        setVariationError('未生成可用变体，请调整提示词后重试');
        return;
      }
      setVariations(list);
    } catch (err) {
      if (variationRequestSeqRef.current !== requestSeq) return;
      setVariationError(err instanceof Error && err.message ? err.message : '提示词裂变失败，请稍后重试');
    } finally {
      if (variationRequestSeqRef.current === requestSeq) {
        setGeneratingVariations(false);
      }
    }
  }, [currentMode, generatingVariations, nodeData, optimizingAction, v3Node]);

  const handleApplyVariation = useCallback(
    (variationPrompt: string) => {
      const field: 'prompt' | 'systemPrompt' = currentMode === 'chat' ? 'systemPrompt' : 'prompt';
      const rawPrompt = String(nodeData[field] || '');
      setPreviousPromptSnapshot({ field, value: rawPrompt });
      setData({ [field]: variationPrompt });
      setOpenPopover(null);
    },
    [currentMode, nodeData, setData],
  );

  const handleExpandVariations = useCallback(() => {
    if (!v3Node || variations.length === 0) return;
    expandVariationsToCanvas(v3Node.id, variations);
    setOpenPopover(null);
  }, [v3Node, variations]);

  const handleStoryBibleSelectionChange = useCallback(
    (nextIds: string[], formattedContext: string) => {
      setData({
        storyBibleIds: nextIds,
        storyBibleContext: formattedContext,
      });
    },
    [setData],
  );

  const isSupportedPanelDrop = useCallback((event: DragEvent<HTMLDivElement>) => {
    const types = event.dataTransfer.types;
    return Boolean(getIoImageDrag(event.dataTransfer) || types.includes(ASSET_DRAG_MIME) || types.includes('Files'));
  }, []);

  const handlePanelDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!v3Node || !isSupportedPanelDrop(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const draggedItem = getIoImageDrag(event.dataTransfer);
      event.dataTransfer.dropEffect =
        draggedItem && (draggedItem.type === 'own' || draggedItem.type === 'own-text') ? 'move' : 'copy';
      setPanelDropActive(true);
    },
    [isSupportedPanelDrop, v3Node],
  );

  const handlePanelDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
      setPanelDropActive(false);
    }
  }, []);

  const handlePanelDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!v3Node || !isSupportedPanelDrop(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setPanelDropActive(false);

      const aiNodeId = v3Node.id;
      const computeReferencePosition = (currentNodes: FlowNodeType[], targetNode: FlowNodeType) => {
        const nodeMap = new Map(currentNodes.map((node) => [node.id, node]));
        const targetRect = getNodeRenderRect(targetNode, nodeMap);
        const candidate = { x: targetRect.x - 340, y: targetRect.y };
        const existingRects = currentNodes.map((node) => getNodeRenderRect(node, nodeMap));
        while (
          existingRects.some((rect) => Math.abs(rect.x - candidate.x) < 24 && Math.abs(rect.y - candidate.y) < 24)
        ) {
          candidate.y += 180;
        }
        return candidate;
      };

      const keepAiSelected = () => {
        const latest = useWorkflowStore.getState();
        latest.onNodesChange(
          latest.nodes.map(({ id }) => ({ type: 'select' as const, id, selected: id === aiNodeId })),
        );
        latest.selectNode(aiNodeId);
      };

      const state = useWorkflowStore.getState();
      const targetAi = state.nodes.find((node) => node.id === aiNodeId && node.type === 'ai') as
        | FlowNodeType
        | undefined;
      if (!targetAi) return;

      const draggedItem = getIoImageDrag(event.dataTransfer);
      if (draggedItem) {
        endIoImageDrag();
        if (draggedItem.documentId !== state.activeDocumentId) return;
        const ioPosition = computeReferencePosition(state.nodes as FlowNodeType[], targetAi);
        if (draggedItem.type === 'own') {
          state.editIoImage(draggedItem.nodeId, draggedItem.file, { type: 'move', position: ioPosition });
          const latest = useWorkflowStore.getState();
          const created = latest.nodes.find((node) => node.selected && node.type === 'io');
          if (created) latest.addEdge(created.id, 'result', aiNodeId, 'input');
          keepAiSelected();
          return;
        }
        if (draggedItem.type === 'own-text') {
          const sourceEditable = findEditableIoNode(draggedItem.nodeId, state.nodes, state.edges);
          if (!sourceEditable) return;
          state.updateNodeData(draggedItem.nodeId, { text: '' });
          const latest = useWorkflowStore.getState();
          const createdId = latest.addNode('io', ioPosition, {
            ...buildDefaultData('io'),
            text: draggedItem.text,
          });
          if (createdId) latest.addEdge(createdId, 'result', aiNodeId, 'input');
          keepAiSelected();
          return;
        }
        const draggedKind = draggedItem.kind || 'image';
        if (draggedKind === 'text') {
          const createdId = state.addNode('io', ioPosition, {
            ...buildDefaultData('io'),
            text: draggedItem.src,
          });
          if (createdId) state.addEdge(createdId, 'result', aiNodeId, 'input');
          keepAiSelected();
          return;
        }
        const documentId = state.activeDocumentId;
        const resolvePromise =
          draggedKind === 'image' ? resolveWorkflowMediaUrl(draggedItem.src) : Promise.resolve(draggedItem.src);
        void resolvePromise
          .then((url) => {
            const latest = useWorkflowStore.getState();
            if (latest.activeDocumentId !== documentId) return;
            const latestAi = latest.nodes.find((node) => node.id === aiNodeId && node.type === 'ai') as
              | FlowNodeType
              | undefined;
            if (!latestAi) return;
            const nextPos = computeReferencePosition(latest.nodes as FlowNodeType[], latestAi);
            const file = {
              index: 0,
              id: fileRawStore.reserveId(),
              kind: draggedKind,
              name: imageFileNameFromUrl(url),
              content: url,
              src: url,
            };
            const createdId = latest.addNode('io', nextPos, buildIoFilePatch([file]));
            if (createdId) latest.addEdge(createdId, 'result', aiNodeId, 'input');
            keepAiSelected();
          })
          .catch(console.warn);
        return;
      }

      const assetRaw = event.dataTransfer.getData(ASSET_DRAG_MIME);
      if (assetRaw) {
        try {
          const asset = JSON.parse(assetRaw) as DraggedLibraryAsset;
          if (!asset?.url) return;
          const ioPosition = computeReferencePosition(state.nodes as FlowNodeType[], targetAi);
          if (asset.type === 'text' || asset.type === 'data') {
            const documentId = state.activeDocumentId;
            void fetch(asset.url)
              .then((response) => (response.ok ? response.text() : ''))
              .then((textContent) => {
                const latest = useWorkflowStore.getState();
                if (latest.activeDocumentId !== documentId) return;
                const createdId = latest.addNode('io', ioPosition, {
                  ...buildDefaultData('io'),
                  text: textContent,
                });
                if (createdId) latest.addEdge(createdId, 'result', aiNodeId, 'input');
                keepAiSelected();
              })
              .catch(() => {});
            return;
          }
          const kind = asset.type === 'video' || asset.type === 'audio' ? asset.type : 'image';
          const newFile = {
            index: 0,
            id: fileRawStore.reserveId(),
            kind,
            name: asset.name || imageFileNameFromUrl(asset.url),
            content: asset.url,
            src: asset.url,
            thumbnail: asset.thumbnailUrl || undefined,
          };
          const createdId = state.addNode('io', ioPosition, buildIoFilePatch([newFile]));
          if (createdId) state.addEdge(createdId, 'result', aiNodeId, 'input');
          keepAiSelected();
        } catch {
          // Ignore malformed asset drag payloads
        }
        return;
      }

      const files = Array.from(event.dataTransfer.files || []);
      if (files.length === 0) return;
      const ioPosition = computeReferencePosition(state.nodes as FlowNodeType[], targetAi);
      const createdId = state.addNode('io', ioPosition, buildDefaultData('io'));
      if (createdId) {
        state.addEdge(createdId, 'result', aiNodeId, 'input');
        keepAiSelected();
        void addIoFiles(createdId, files).catch(console.warn);
      }
    },
    [isSupportedPanelDrop, v3Node],
  );

  // ── early exit ──
  if (!v3Node) return null;
  const pictures = (typeGroups.image || []).flatMap((group) =>
    group.items.map((item) => ({ ...item, label: `${group.sourceNodeLabel} · ${item.label}` })),
  );
  const imagePrompt = (placeholder: string) => (
    <ImagePromptEditor
      key={v3Node.id}
      editorRef={imageEditor}
      prompt={String(nodeData.prompt || '')}
      bindings={nodeData.promptImageRefs}
      pictures={pictures}
      onChange={setData}
      placeholder={placeholder}
    />
  );

  // Keep ref for handleGroupReorder
  typeGroupsRef.current = typeGroups;

  const activePromptField: 'prompt' | 'systemPrompt' = currentMode === 'chat' ? 'systemPrompt' : 'prompt';
  const activePromptText = String(nodeData[activePromptField] || '');
  const promptToolBusy = Boolean(optimizingAction) || generatingVariations;

  const renderOrchestrationControls = (withTopDivider: boolean) => (
    <div className={withTopDivider ? 'style-panel-task-section' : 'style-panel-orchestration-stack'}>
      <MenuGroup label="批量与设定一致性">
        <div className="style-panel-orchestration-group">
          <button
            type="button"
            className="style-panel-inline-toggle"
            aria-pressed={batchMode}
            onClick={(event) => {
              event.stopPropagation();
              setData({
                batchMode: !batchMode,
                ...(!batchMode && !nodeData.batchSeparator ? { batchSeparator: 'auto' } : {}),
              });
            }}
          >
            <span>批量列表迭代（Batch）</span>
            <span>{batchMode ? '已开启' : '关闭'}</span>
          </button>
          {batchMode && (
            <div className="style-panel-batch-config">
              <div className="style-panel-batch-pills" role="group" aria-label="批量拆分方式">
                {BATCH_SEPARATOR_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="style-panel-batch-pill"
                    aria-pressed={batchSeparator === option.value}
                    onClick={(event) => {
                      event.stopPropagation();
                      setData({ batchSeparator: option.value });
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="ai-parameter-note">多行提示词或 CSV 行将自动拆分为批量任务依次执行。</p>
            </div>
          )}

          <div className="story-bible-section">
            <button
              type="button"
              className="story-bible-section__trigger"
              aria-expanded={storyBibleExpanded}
              onClick={(event) => {
                event.stopPropagation();
                setStoryBibleExpanded((prev) => !prev);
              }}
            >
              <span className="story-bible-section__title">
                <BookOpen size={13} aria-hidden="true" />
                <span>角色与世界观设定卡</span>
              </span>
              <span className="story-bible-section__meta">
                {storyBibleIds.length > 0 && (
                  <span className="story-bible-count-badge">已绑 {storyBibleIds.length}</span>
                )}
                <CaretDown
                  size={12}
                  aria-hidden="true"
                  className={storyBibleExpanded ? 'story-bible-section__caret is-open' : 'story-bible-section__caret'}
                />
              </span>
            </button>
            {storyBibleExpanded && (
              <StoryBiblePopover selectedIds={storyBibleIds} onChangeSelection={handleStoryBibleSelectionChange} />
            )}
          </div>
        </div>
      </MenuGroup>
    </div>
  );

  const promptOptimizerButton = (
    <StylePanelPopoverButton
      icon={promptToolBusy ? <SpinnerGap size={15} className="style-panel-spin" /> : <Sparkle size={15} />}
      label="智能提示词"
      iconOnly
      title={
        optimizingAction
          ? '正在优化提示词…'
          : generatingVariations
            ? '正在生成 4 路提示词变体…'
            : '智能提示词与风格词库'
      }
      open={openPopover === 'optimize'}
      onToggle={() => {
        setOptimizeError(null);
        setVariationError(null);
        setOpenPopover(openPopover === 'optimize' ? null : 'optimize');
      }}
    >
      <div className="style-panel-popover-tools">
        <div className="style-panel-popover-tabs" role="tablist" aria-label="提示词工具切换">
          <button
            type="button"
            role="tab"
            className="style-panel-popover-tab"
            aria-selected={promptToolTab === 'optimize'}
            onClick={(event) => {
              event.stopPropagation();
              setPromptToolTab('optimize');
            }}
          >
            智能优化
          </button>
          <button
            type="button"
            role="tab"
            className="style-panel-popover-tab"
            aria-selected={promptToolTab === 'library'}
            onClick={(event) => {
              event.stopPropagation();
              setPromptToolTab('library');
            }}
          >
            风格词库
          </button>
        </div>

        {promptToolTab === 'optimize' ? (
          <MenuGroup label="一键优化提示词">
            <div className="style-panel-optimizer-list">
              {PROMPT_OPTIMIZE_ACTIONS.map(({ action, label, hint }) => (
                <MenuItem
                  key={action}
                  disabled={promptToolBusy}
                  aria-busy={optimizingAction === action || undefined}
                  onClick={() => void handleOptimizePrompt(action)}
                >
                  <span>{label}</span>
                  <span className="style-panel-optimizer-hint">{optimizingAction === action ? '处理中…' : hint}</span>
                </MenuItem>
              ))}
              {previousPromptSnapshot && (
                <>
                  <div className="style-panel-optimizer-divider" role="separator" />
                  <MenuItem disabled={promptToolBusy} onClick={handleUndoOptimize}>
                    <span>撤销优化</span>
                    <ArrowCounterClockwise size={14} aria-hidden="true" />
                  </MenuItem>
                </>
              )}
              <div className="style-panel-optimizer-divider" role="separator" />
              <MenuItem
                className="style-panel-variation-trigger"
                disabled={promptToolBusy}
                aria-busy={generatingVariations || undefined}
                onClick={(event) => {
                  event.stopPropagation();
                  void handleGenerateVariations();
                }}
              >
                <span className="style-panel-variation-trigger__label">
                  {generatingVariations ? (
                    <SpinnerGap size={14} className="style-panel-spin" aria-hidden="true" />
                  ) : (
                    <GitFork size={14} aria-hidden="true" />
                  )}
                  <span>提示词裂变 (4路)</span>
                </span>
                <span className="style-panel-optimizer-hint">{generatingVariations ? '裂变中…' : '4 个创意方向'}</span>
              </MenuItem>
            </div>
            {optimizeError && (
              <p className="style-panel-inline-feedback" data-tone="error" role="alert">
                {optimizeError}
              </p>
            )}
            {variationError && (
              <p className="style-panel-inline-feedback" data-tone="error" role="alert">
                {variationError}
              </p>
            )}
            {variations.length > 0 && (
              <div className="style-panel-variation-results">
                <div className="style-panel-variation-list">
                  {variations.map((item, idx) => (
                    <div key={`${item.title}-${idx}`} className="style-panel-variation-card">
                      <div className="style-panel-variation-card__head">
                        <span className="style-panel-variation-card__title">{item.title || `方向 ${idx + 1}`}</span>
                        <button
                          type="button"
                          className="style-panel-variation-fill-btn"
                          onClick={(event) => {
                            event.stopPropagation();
                            handleApplyVariation(item.prompt);
                          }}
                        >
                          填入
                        </button>
                      </div>
                      <p className="style-panel-variation-card__prompt">{item.prompt}</p>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="style-panel-primary-btn style-panel-variation-expand-btn"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleExpandVariations();
                  }}
                >
                  <GitFork size={14} aria-hidden="true" />
                  <span>展开为 {variations.length} 个画布分支节点</span>
                </button>
              </div>
            )}
          </MenuGroup>
        ) : (
          <PromptLibraryPopover
            prompt={activePromptText}
            mode={currentMode}
            onChangePrompt={(nextPrompt) => setData({ [activePromptField]: nextPrompt })}
          />
        )}
      </div>
    </StylePanelPopoverButton>
  );

  return (
    <WorkflowStylePanelShell
      dropActive={panelDropActive}
      onDragOver={handlePanelDragOver}
      onDragLeave={handlePanelDragLeave}
      onDrop={handlePanelDrop}
      attachments={
        rawInputs.length > 0 && (
          <NodeInputAttachments
            groups={typeGroups}
            onReorder={handleGroupReorder}
            resolveThumbnail={inferImageThumbnailUrl}
            imageBadgeMode={
              currentMode === 'video'
                ? videoFirstLastFrame
                  ? 'first-last'
                  : imageInputCount === 1 && videoInputCount === 0 && audioInputCount === 0
                    ? 'first-only'
                    : 'index'
                : 'index'
            }
            onInsertImage={
              currentMode === 'image' || currentMode === 'video' ? (id) => imageEditor.current?.insert(id) : undefined
            }
          />
        )
      }
    >
      {/* ── CHAT MODE ── */}
      {currentMode === 'chat' && (
        <TextComposer
          className="node-text-composer"
          label="系统提示词"
          textareaProps={{
            value: String(nodeData.systemPrompt || ''),
            onChange: (e) => setData({ systemPrompt: e.target.value }),
            className: 'nodrag nowheel',
            placeholder: '系统提示词（如：你是一个有帮助的 AI 助手）',
            onPointerDown: (e) => e.stopPropagation(),
          }}
        >
          <div className="nodrag ai-parameter-toolbar" aria-label="文本参数" role="group">
            <MenuTrigger
              icon={<Globe size={15} />}
              label={webSearchLabel}
              onClick={() => setData({ enableWebSearch: !webSearchEnabled })}
              className="nodrag"
              aria-pressed={webSearchEnabled}
              title={webSearchTitle}
            />
            <StylePanelPopoverButton
              icon={<TextAa size={15} />}
              label="场景"
              valueHint={textPresetLabel}
              open={openPopover === 'textPreset'}
              onToggle={() => setOpenPopover(openPopover === 'textPreset' ? null : 'textPreset')}
            >
              <div className="style-panel-popover-compact">
                <MenuGroup label="文本场景预设">
                  <div className="style-panel-optimizer-list">
                    {TEXT_PRESET_OPTIONS.map((option) => (
                      <MenuItem
                        key={option.value}
                        aria-pressed={textPreset === option.value}
                        onClick={() => {
                          setData({ textPreset: option.value });
                          setOpenPopover(null);
                        }}
                      >
                        <span>{option.label}</span>
                      </MenuItem>
                    ))}
                  </div>
                </MenuGroup>
              </div>
            </StylePanelPopoverButton>
            <StylePanelPopoverButton
              icon={<SlidersHorizontal size={15} />}
              label="更多"
              valueHint={orchestrationMoreHint}
              indicator={hasOrchestrationExtras}
              open={openPopover === 'chatMore'}
              onToggle={() => {
                const opening = openPopover !== 'chatMore';
                if (opening && storyBibleIds.length > 0) setStoryBibleExpanded(true);
                setOpenPopover(opening ? 'chatMore' : null);
              }}
            >
              <div className="style-panel-popover-tools">{renderOrchestrationControls(false)}</div>
            </StylePanelPopoverButton>
            {promptOptimizerButton}
            <StylePanelPopoverButton
              icon={<Crosshair size={15} />}
              label="模型"
              valueHint={modelLabel}
              open={openPopover === 'model'}
              onToggle={() => setOpenPopover(openPopover === 'model' ? null : 'model')}
            >
              <ModelTreeSelector tree={modelTree} selectedModel={selectedModel} onSelect={handleModelChange} />
            </StylePanelPopoverButton>
          </div>
        </TextComposer>
      )}

      {/* ── IMAGE MODE ── */}
      {currentMode === 'image' && (
        <div className="text-composer node-text-composer image-prompt">
          {imagePrompt('输入提示词...')}
          <div className="nodrag ai-parameter-toolbar" aria-label="图像生成参数" role="group">
            <StylePanelPopoverButton
              icon={<Crosshair size={15} />}
              label="模型"
              valueHint={modelLabel}
              open={openPopover === 'model'}
              onToggle={() => setOpenPopover(openPopover === 'model' ? null : 'model')}
            >
              <ModelTreeSelector tree={modelTree} selectedModel={selectedModel} onSelect={handleModelChange} />
            </StylePanelPopoverButton>
            <StylePanelPopoverButton
              icon={<MagicWand size={15} />}
              label="任务"
              valueHint={imageTaskModeHint}
              indicator={hasMask || imageTaskMode !== 'generate' || transparentBackground}
              open={openPopover === 'imageTaskMode'}
              onToggle={() => setOpenPopover(openPopover === 'imageTaskMode' ? null : 'imageTaskMode')}
            >
              <MenuGroup label="图像任务模式">
                <div className="style-panel-task-grid">
                  {IMAGE_TASK_MODE_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      data-span={option.value === 'generate' ? 'full' : undefined}
                      aria-pressed={imageTaskMode === option.value}
                      onClick={() => handleImageTaskModeChange(option.value)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </MenuGroup>
              {imageTaskMode === 'upscale' && (
                <div className="style-panel-task-section">
                  <ChoiceGroup
                    label="放大倍率"
                    options={UPSCALE_SCALE_OPTIONS}
                    value={upscaleScale}
                    onChange={(value) => setData({ upscaleScale: value })}
                  />
                  <ChoiceGroup
                    label="放大模式"
                    options={UPSCALE_MODE_OPTIONS}
                    value={upscaleMode}
                    onChange={(value) => setData({ upscaleMode: value })}
                  />
                </div>
              )}
              {imageTaskMode === 'decompose' && (
                <div className="style-panel-task-section">
                  <ChoiceGroup
                    label="拆分图层数"
                    options={DECOMPOSE_LAYER_OPTIONS}
                    value={String(decomposeLayerCount)}
                    onChange={(value) =>
                      setData({
                        layerCount: Math.max(2, Math.min(6, Number(value) || 4)),
                        background: 'transparent',
                        output_format: 'png',
                      })
                    }
                  />
                </div>
              )}
              {(showTransparentBgToggle || hasMask) && (
                <div className="style-panel-task-section">
                  {showTransparentBgToggle && (
                    <button
                      type="button"
                      className="style-panel-inline-toggle"
                      aria-pressed={transparentBackground}
                      onClick={handleToggleTransparentBg}
                    >
                      <span>透明背景（PNG）</span>
                      <span>{transparentBackground ? '已开启' : '关闭'}</span>
                    </button>
                  )}
                  {hasMask && (
                    <span className="style-panel-status-chip nodrag" role="status" title="已附加局部蒙版">
                      <span>已附加局部蒙版</span>
                      <button
                        type="button"
                        className="style-panel-status-chip-clear"
                        aria-label="清除蒙版"
                        title="清除蒙版"
                        onClick={() => setData({ mask: undefined })}
                      >
                        <X size={11} weight="bold" />
                      </button>
                    </span>
                  )}
                </div>
              )}
            </StylePanelPopoverButton>
            {imageTaskMode === 'relight' && (
              <StylePanelPopoverButton
                icon={<Sun size={15} />}
                label="光源"
                valueHint={relightValueHint}
                title={formatRelightSummary(relightConfig)}
                open={openPopover === 'relight'}
                onToggle={() => setOpenPopover(openPopover === 'relight' ? null : 'relight')}
              >
                <RelightControlWidget
                  value={relightConfig}
                  onChange={(nextConfig) => setData({ relightConfig: nextConfig })}
                />
              </StylePanelPopoverButton>
            )}
            {imageTaskMode === 'multi-view' && (
              <StylePanelPopoverButton
                icon={<Cube size={15} />}
                label="视角"
                valueHint={multiViewPresetLabel}
                open={openPopover === 'multiView'}
                onToggle={() => setOpenPopover(openPopover === 'multiView' ? null : 'multiView')}
              >
                <div className="style-panel-popover-compact">
                  <MenuGroup label="多视角预设">
                    <div className="style-panel-optimizer-list">
                      {MULTI_VIEW_PRESET_OPTIONS.map((option) => (
                        <MenuItem
                          key={option.value}
                          aria-pressed={multiViewPreset === option.value}
                          onClick={() => {
                            setData({ multiViewPreset: option.value });
                            setOpenPopover(null);
                          }}
                        >
                          <span>{option.label}</span>
                        </MenuItem>
                      ))}
                    </div>
                  </MenuGroup>
                </div>
              </StylePanelPopoverButton>
            )}
            {imageTaskMode === 'scene-swap' && (
              <StylePanelPopoverButton
                icon={<Mountains size={15} />}
                label="场景"
                valueHint={sceneSwapModeLabel}
                open={openPopover === 'sceneSwap'}
                onToggle={() => setOpenPopover(openPopover === 'sceneSwap' ? null : 'sceneSwap')}
              >
                <div className="style-panel-popover-compact">
                  <MenuGroup label="场景与换装模式">
                    <div className="style-panel-optimizer-list">
                      {SCENE_SWAP_MODE_OPTIONS.map((option) => (
                        <MenuItem
                          key={option.value}
                          aria-pressed={sceneSwapMode === option.value}
                          onClick={() => {
                            setData({ sceneSwapMode: option.value });
                            setOpenPopover(null);
                          }}
                        >
                          <span>{option.label}</span>
                        </MenuItem>
                      ))}
                    </div>
                    {sceneSwapMode === 'virtual-tryon' && (
                      <p className="ai-parameter-note">连接 2 张参考图：图 1 为人物主体，图 2 为目标服装。</p>
                    )}
                  </MenuGroup>
                </div>
              </StylePanelPopoverButton>
            )}
            {imageTaskMode === 'face-edit' && (
              <StylePanelPopoverButton
                icon={<Smiley size={15} />}
                label="模式"
                valueHint={faceEditValueHint}
                open={openPopover === 'faceEdit'}
                onToggle={() => setOpenPopover(openPopover === 'faceEdit' ? null : 'faceEdit')}
              >
                <div className="style-panel-popover-compact">
                  <ChoiceGroup
                    label="人脸编辑模式"
                    options={[...FACE_EDIT_MODE_OPTIONS]}
                    value={faceEditMode}
                    onChange={(value) => {
                      const nextMode = value === 'face-swap' ? 'face-swap' : 'expression';
                      setData({
                        faceEditMode: nextMode,
                        ...(nextMode === 'expression' && !nodeData.expressionPreset
                          ? { expressionPreset: 'smile' }
                          : {}),
                      });
                    }}
                  />
                  {faceEditMode === 'expression' ? (
                    <div className="style-panel-task-section">
                      <MenuGroup label="表情与视线快捷预设">
                        <div className="style-panel-expression-grid">
                          {EXPRESSION_PRESET_OPTIONS.map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              aria-pressed={expressionPreset === option.value}
                              onClick={() => {
                                setData({ faceEditMode: 'expression', expressionPreset: option.value });
                                setOpenPopover(null);
                              }}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      </MenuGroup>
                    </div>
                  ) : (
                    <p className="ai-parameter-note">连接 2 张参考图：图 1 为目标场景/身姿，图 2 为目标人脸。</p>
                  )}
                </div>
              </StylePanelPopoverButton>
            )}
            <StylePanelPopoverButton
              icon={<GridNine size={15} />}
              label="比例"
              valueHint={ratioHint || '自动'}
              open={openPopover === 'ratio'}
              onToggle={() => setOpenPopover(openPopover === 'ratio' ? null : 'ratio')}
            >
              <ParameterChoices
                label="画面比例"
                options={RATIO_OPTIONS}
                value={String(nodeData.ratio || 'auto')}
                onChange={(ratio) => setData(seedream ? { ratio, width: 0, height: 0 } : { ratio })}
                showRatio
              />
            </StylePanelPopoverButton>
            <StylePanelPopoverButton
              icon={<Image size={15} />}
              label="格式"
              valueHint={formatHint}
              open={openPopover === 'format'}
              onToggle={() => setOpenPopover(openPopover === 'format' ? null : 'format')}
            >
              <ParameterChoices
                label="输出档位"
                options={imageResolutionOptions}
                value={imageResolution}
                onChange={(imageResolution) => setData({ imageResolution })}
              />
              {seedream ? (
                <p className="ai-parameter-note">保留上游返回的文件格式。</p>
              ) : (
                <ParameterChoices
                  label="文件格式"
                  options={FORMAT_OPTIONS}
                  value={imageFormat}
                  onChange={(output_format) => setData({ output_format })}
                />
              )}
            </StylePanelPopoverButton>
            <StylePanelPopoverButton
              icon={<SlidersHorizontal size={15} />}
              label="更多"
              valueHint={
                imageBatchCount > 1 ? `${imageBatchCount} 张` : sizeHint !== '自动' ? sizeHint : orchestrationMoreHint
              }
              indicator={hasOrchestrationExtras}
              open={openPopover === 'imageMore'}
              onToggle={() => {
                const opening = openPopover !== 'imageMore';
                if (opening && storyBibleIds.length > 0) setStoryBibleExpanded(true);
                setOpenPopover(opening ? 'imageMore' : null);
              }}
            >
              <ChoiceGroup
                label="生成数量"
                options={IMAGE_BATCH_OPTIONS}
                value={String(imageBatchCount)}
                onChange={(value) => setData({ n: Math.max(1, Math.min(8, Number(value) || 1)) })}
                columns={4}
              />
              <MenuGroup label="自定义数量">
                <ControlField label="1–8 张" inline>
                  <input
                    aria-label="生成数量"
                    type="number"
                    value={imageBatchCount}
                    min={1}
                    max={8}
                    onChange={(e) => setData({ n: Math.max(1, Math.min(8, Number(e.target.value) || 1)) })}
                  />
                </ControlField>
              </MenuGroup>
              <MenuGroup label="输出尺寸">
                <div className="ai-parameter-dimensions">
                  {(['width', 'height'] as const).map((axis) => (
                    <ControlField key={axis} label={axis === 'width' ? '宽度（px）' : '高度（px）'}>
                      <input
                        type="number"
                        value={Number(nodeData[axis] || 0) || ''}
                        min={16}
                        step={seedream ? 1 : 16}
                        placeholder="自动"
                        onChange={(e) => setData({ [axis]: Number(e.target.value) || 0 })}
                        onBlur={seedream ? undefined : (e) => setData({ [axis]: roundToNearest16(e.target.value) })}
                      />
                    </ControlField>
                  ))}
                </div>
                <p className="ai-parameter-note">
                  {seedream
                    ? '宽高仅用于换算比例，填写后优先于画面比例。实际尺寸由输出档位决定。'
                    : '留空使用自动尺寸，输入值会取整为 16 的倍数。'}
                </p>
                <MenuItem className="ui-choice-action" onClick={() => setData({ width: 0, height: 0 })}>
                  恢复自动尺寸
                </MenuItem>
              </MenuGroup>
              {renderOrchestrationControls(true)}
            </StylePanelPopoverButton>
            {promptOptimizerButton}
          </div>
        </div>
      )}

      {/* ── VIDEO MODE ── */}
      {currentMode === 'video' && (
        <div className="text-composer node-text-composer image-prompt">
          {imagePrompt('输入提示词（描述视频画面和运镜）...')}
          <div className="nodrag ai-parameter-toolbar" aria-label="视频生成参数" role="group">
            <StylePanelPopoverButton
              icon={<Crosshair size={15} />}
              label="模型"
              valueHint={modelLabel}
              open={openPopover === 'model'}
              onToggle={() => setOpenPopover(openPopover === 'model' ? null : 'model')}
            >
              <ModelTreeSelector tree={modelTree} selectedModel={selectedModel} onSelect={handleModelChange} />
            </StylePanelPopoverButton>
            <StylePanelPopoverButton
              icon={<Clock size={15} />}
              label="时长"
              valueHint={durationHint}
              open={openPopover === 'duration'}
              onToggle={() => setOpenPopover(openPopover === 'duration' ? null : 'duration')}
            >
              <ParameterChoices
                label="视频时长"
                options={videoDurationOptions}
                value={videoDuration}
                onChange={(duration) => setData({ duration: Number(duration) })}
              />
            </StylePanelPopoverButton>
            <StylePanelPopoverButton
              icon={<GridNine size={15} />}
              label="比例"
              valueHint={videoRatio === 'auto' ? '自动' : videoRatio}
              indicator={videoParamWarnings.length > 0}
              title={videoParamWarnings.length > 0 ? videoParamWarnings.join('；') : '画面比例'}
              open={openPopover === 'ratio'}
              onToggle={() => setOpenPopover(openPopover === 'ratio' ? null : 'ratio')}
            >
              <ParameterChoices
                label="画面比例"
                options={videoRatioOptions}
                value={videoRatio}
                onChange={(ratio) => setData({ ratio })}
                showRatio
              />
              {videoParamWarnings.length > 0 && (
                <div className="style-panel-task-section" role="status">
                  {videoParamWarnings.map((warning) => (
                    <p
                      key={warning}
                      className="workflow-video-param-hint"
                      style={{ margin: 0, color: 'var(--color-warning)' }}
                    >
                      {warning}
                    </p>
                  ))}
                </div>
              )}
            </StylePanelPopoverButton>
            {videoCapabilities.resolutions.length > 0 && (
              <StylePanelPopoverButton
                icon={<Ruler size={15} />}
                label="分辨率"
                valueHint={videoResolutionHint}
                open={openPopover === 'resolution'}
                onToggle={() => setOpenPopover(openPopover === 'resolution' ? null : 'resolution')}
              >
                <ParameterChoices
                  label="视频分辨率"
                  options={videoResolutionOptions}
                  value={videoResolution}
                  onChange={(resolution) => setData({ videoResolution: resolution })}
                />
              </StylePanelPopoverButton>
            )}
            <StylePanelPopoverButton
              icon={<SlidersHorizontal size={15} />}
              label="更多"
              valueHint={orchestrationMoreHint}
              indicator={hasOrchestrationExtras}
              open={openPopover === 'advanced'}
              onToggle={() => {
                const opening = openPopover !== 'advanced';
                if (opening && storyBibleIds.length > 0) setStoryBibleExpanded(true);
                setOpenPopover(opening ? 'advanced' : null);
              }}
            >
              {videoCapabilities.firstLastFrame && (
                <ChoiceGroup
                  label="首尾帧"
                  options={[
                    { label: '关闭', value: 'off' },
                    { label: '开启', value: 'on' },
                  ]}
                  value={videoFirstLastFrame ? 'on' : 'off'}
                  onChange={(value) => setData({ firstLastFrame: value === 'on' })}
                />
              )}
              {videoCapabilities.watermark && (
                <ChoiceGroup
                  label="水印"
                  options={[
                    { label: '默认', value: 'default' },
                    { label: '开启', value: 'on' },
                    { label: '关闭', value: 'off' },
                  ]}
                  value={videoWatermark}
                  onChange={(value) => setData({ watermark: value === 'default' ? undefined : value === 'on' })}
                />
              )}
              {videoCapabilities.generateAudio && (
                <ChoiceGroup
                  label="生成音频"
                  options={[
                    { label: '默认', value: 'default' },
                    { label: '开启', value: 'on' },
                    { label: '关闭', value: 'off' },
                  ]}
                  value={videoGenerateAudio}
                  onChange={(value) => setData({ generateAudio: value === 'default' ? undefined : value === 'on' })}
                />
              )}
              <div className="style-panel-popover-tools">{renderOrchestrationControls(hasAdvancedVideoParams)}</div>
            </StylePanelPopoverButton>
            {promptOptimizerButton}
          </div>
        </div>
      )}

      {currentMode === 'audio' && (
        <TextComposer
          className="node-text-composer"
          label="合成文本"
          textareaProps={{
            'aria-label': '合成文本',
            value: promptValue,
            onChange: (event) => {
              setPromptValue(event.target.value);
              setData({ prompt: event.target.value, promptImageRefs: undefined });
            },
            className: 'nodrag nowheel',
            placeholder: '输入要合成的文本，或连接上游文本节点',
            onPointerDown: (event) => event.stopPropagation(),
          }}
        >
          <div className="nodrag ai-parameter-toolbar" aria-label="语音合成参数" role="group">
            <StylePanelPopoverButton
              icon={<Crosshair size={15} />}
              label="模型"
              valueHint={modelLabel}
              open={openPopover === 'model'}
              onToggle={() => setOpenPopover(openPopover === 'model' ? null : 'model')}
            >
              <ModelTreeSelector tree={modelTree} selectedModel={selectedModel} onSelect={handleModelChange} />
            </StylePanelPopoverButton>
            <StylePanelPopoverButton
              icon={<SpeakerHigh size={15} />}
              label="音色"
              valueHint={String(nodeData.voice || 'alloy')}
              open={openPopover === 'voice'}
              onToggle={() => setOpenPopover(openPopover === 'voice' ? null : 'voice')}
            >
              <ControlField label="音色标识">
                <input
                  className="nodrag"
                  value={String(nodeData.voice ?? '')}
                  placeholder="alloy"
                  onChange={(event) => setData({ voice: event.target.value })}
                />
              </ControlField>
            </StylePanelPopoverButton>
          </div>
        </TextComposer>
      )}

      {/* ── MIDJOURNEY MODE ── */}
      {currentMode === 'midjourney' && (
        <TextComposer
          className="node-text-composer"
          label="生成提示词"
          textareaProps={{
            value: promptValue,
            onChange: (e) => {
              setPromptValue(e.target.value);
              setData({ prompt: e.target.value, promptImageRefs: undefined });
            },
            className: 'nodrag nowheel',
            placeholder: '输入提示词...',
            onPointerDown: (e) => e.stopPropagation(),
          }}
        >
          <div className="nodrag ai-parameter-toolbar" aria-label="Midjourney 参数" role="group">
            <StylePanelPopoverButton
              icon={<Crosshair size={15} />}
              label="模型"
              valueHint={modelLabel}
              open={openPopover === 'model'}
              onToggle={() => setOpenPopover(openPopover === 'model' ? null : 'model')}
            >
              <ModelTreeSelector tree={modelTree} selectedModel={selectedModel} onSelect={handleModelChange} />
            </StylePanelPopoverButton>
            <StylePanelPopoverButton
              icon={<Gauge size={15} />}
              label="模式"
              valueHint={mjModeHint}
              open={openPopover === 'mjMode'}
              onToggle={() => setOpenPopover(openPopover === 'mjMode' ? null : 'mjMode')}
            >
              <ParameterChoices
                label="生成模式"
                options={MIDJOURNEY_MODE_OPTIONS}
                value={mjMode}
                onChange={(mjMode) => setData({ mjMode })}
              />
            </StylePanelPopoverButton>
            <StylePanelPopoverButton
              icon={<Ruler size={15} />}
              label="比例"
              valueHint={mjAr}
              open={openPopover === 'mjAr'}
              onToggle={() => setOpenPopover(openPopover === 'mjAr' ? null : 'mjAr')}
            >
              <ParameterChoices
                label="画面比例"
                options={MIDJOURNEY_RATIO_OPTIONS}
                value={mjAr}
                onChange={(mjAr) => setData({ mjAr })}
                showRatio
              />
            </StylePanelPopoverButton>
            <StylePanelPopoverButton
              icon={<SlidersHorizontal size={15} />}
              label="参数"
              open={openPopover === 'mjParams'}
              onToggle={() => setOpenPopover(openPopover === 'mjParams' ? null : 'mjParams')}
            >
              <ParameterChoices
                label="版本 (--v)"
                options={MIDJOURNEY_VERSION_OPTIONS}
                value={String(nodeData.mjVersion || '')}
                onChange={(mjVersion) => setData({ mjVersion: mjVersion || undefined })}
              />
              <MenuGroup label="生成参数">
                <div className="ai-parameter-dimensions">
                  <ControlField label="种子 (--seed)">
                    <input
                      type="number"
                      value={String(nodeData.mjSeed ?? '')}
                      placeholder="随机"
                      onChange={(e) => setData({ mjSeed: e.target.value ? Number(e.target.value) : undefined })}
                    />
                  </ControlField>
                  <ControlField label="风格化 (--s)">
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      value={String(nodeData.mjStylize ?? '')}
                      placeholder="100"
                      onChange={(e) =>
                        setData({
                          mjStylize: e.target.value ? Math.max(0, Math.min(1000, Number(e.target.value))) : undefined,
                        })
                      }
                    />
                  </ControlField>
                </div>
                <div className="ai-parameter-dimensions">
                  <ControlField label="混乱度 (--c)">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={String(nodeData.mjChaos ?? '')}
                      placeholder="0"
                      onChange={(e) =>
                        setData({
                          mjChaos: e.target.value ? Math.max(0, Math.min(100, Number(e.target.value))) : undefined,
                        })
                      }
                    />
                  </ControlField>
                  <ControlField label="排除 (--no)">
                    <input
                      type="text"
                      value={String(nodeData.mjNo || '')}
                      placeholder="text, watermark"
                      onChange={(e) => setData({ mjNo: e.target.value })}
                    />
                  </ControlField>
                </div>
              </MenuGroup>
            </StylePanelPopoverButton>
          </div>
        </TextComposer>
      )}
    </WorkflowStylePanelShell>
  );
}

function ParameterChoices({
  label,
  options,
  value,
  onChange,
  showRatio = false,
}: {
  label: string;
  options: { label: string; value: string }[];
  value: string;
  onChange: (value: string) => void;
  showRatio?: boolean;
}) {
  return (
    <ChoiceGroup
      label={label}
      options={options.map((option) => ({ ...option, label: option.value === 'auto' ? '自动' : option.label }))}
      value={value}
      onChange={onChange}
      columns={showRatio ? 4 : undefined}
      renderIcon={
        showRatio
          ? (ratio) => {
              const [width, height] = ratio.split(':').map(Number);
              const longestSide = Math.max(width, height);
              return longestSide ? (
                <span
                  className="workflow-ratio-preview"
                  style={{ width: (20 * width) / longestSide, height: (20 * height) / longestSide }}
                />
              ) : (
                <SlidersHorizontal size={16} />
              );
            }
          : undefined
      }
    />
  );
}
