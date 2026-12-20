import {
  CaretDown,
  Clock,
  Crosshair,
  Gauge,
  Globe,
  GridNine,
  Image,
  Ruler,
  SlidersHorizontal,
  SpeakerHigh,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { inferImageThumbnailUrl } from '@/domains/workflow/components/nodes/NodeMedia';
import { resolveStylePanelInput } from '@/domains/workflow/components/stylePanelInputResolver';
import {
  StylePanelPopoverButton,
  WorkflowStylePanelShell,
} from '@/domains/workflow/components/WorkflowStylePanelShell';
import { getNodeDef } from '@/domains/workflow/lib/constants';
import { resolveWorkflowConnections } from '@/domains/workflow/lib/executionGraph';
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
import { ChoiceGroup, ControlField, MenuGroup, MenuItem } from '@/ui/MenuPrimitives';
import { TextComposer } from '@/ui/TextComposer';
import {
  ADVANCED_IMAGE_TASK_MODE_SET,
  FORMAT_OPTIONS,
  IMAGE_BATCH_OPTIONS,
  IMAGE_TASK_MODE_OPTIONS,
  MIDJOURNEY_MODE_OPTIONS,
  MIDJOURNEY_RATIO_OPTIONS,
  MIDJOURNEY_VERSION_OPTIONS,
  ParameterChoices,
  RATIO_OPTIONS,
  roundToNearest16,
  TEXT_PRESET_OPTIONS,
} from './ai-style-panel/constants';
import { ImageTaskPopover } from './ai-style-panel/ImageTaskPopover';
import { OrchestrationControls } from './ai-style-panel/OrchestrationControls';
import { PromptToolsPopover } from './ai-style-panel/PromptToolsPopover';
import { useAiPanelDrop } from './ai-style-panel/useAiPanelDrop';
import { ImagePromptEditor, type ImagePromptHandle } from './ImagePromptEditor';
import { EXPRESSION_PRESET_OPTIONS, MULTI_VIEW_PRESET_OPTIONS, SCENE_SWAP_MODE_OPTIONS } from './imageTaskOptions';
import ModelTreeSelector from './ModelTreeSelector';
import { NodeInputAttachments } from './nodes/WorkflowContentPrimitives';
import { DEFAULT_RELIGHT_CONFIG, getRelightPresetLabel, normalizeRelightConfig } from './RelightControlWidget';
import './stylePanelExtensions.css';

type InputThumb = {
  id: string;
  type: 'text' | 'image' | 'video' | 'audio';
  label: string;
  value: string;
  sourceNodeId: string;
  edgeId: string;
};

const TYPE_ORDER_KEYS = ['text', 'image', 'video', 'audio'] as const;
const TYPE_LABEL: Record<string, string> = { text: '文本', image: '图片', video: '视频', audio: '音频' };
const CAT_LABELS: Record<string, string> = {
  chat: '对话',
  image: '图像',
  video: '视频',
  audio: '音频',
  midjourney: 'Midjourney',
};

export default function AiStylePanel() {
  const nodes = useWorkflowStore((s) => s.nodes);
  const canvasEdges = useWorkflowStore((s) => s.edges);
  const edges = useMemo(() => resolveWorkflowConnections(nodes, canvasEdges), [nodes, canvasEdges]);
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const availableModels = useWorkflowStore((s) => s.availableModels);
  const projectModels = useWorkflowStore((s) => s.projectModels);
  const nodeOutputs = useWorkflowStore((s) => s.nodeOutputs);

  const v3Node = (() => {
    const selectedPanelNodes = nodes.filter((n) => n.selected && (n.type === 'io' || n.type === 'ai'));
    if (selectedPanelNodes.length !== 1) return null;
    return selectedPanelNodes[0].type === 'ai' ? selectedPanelNodes[0] : null;
  })();

  const [openPopover, setOpenPopover] = useState<string | null>(null);
  const [storyBibleExpanded, setStoryBibleExpanded] = useState(false);
  const [advancedImageTasksExpanded, setAdvancedImageTasksExpanded] = useState(false);
  const [textPresetExpanded, setTextPresetExpanded] = useState(false);

  const { panelDropActive, handlePanelDragOver, handlePanelDragLeave, handlePanelDrop } = useAiPanelDrop(v3Node?.id);

  useEffect(() => {
    setOpenPopover(null);
    setStoryBibleExpanded(false);
    setAdvancedImageTasksExpanded(false);
    setTextPresetExpanded(false);
  }, [v3Node?.id]);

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
      if (currentOrder._legacy) newOrder._legacy = currentOrder._legacy;

      setData({ inputOrder: newOrder });
    },
    [v3Node, setData],
  );

  useEffect(() => {
    setPromptValue(String(nodeData.prompt || ''));
  }, [v3Node?.id, nodeData.prompt]);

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
              ? TYPE_LABEL[finalType] || finalType
              : sourceNode?.type || '?';

      return { id: slot.id, type: finalType, label, value, sourceNodeId: slot.sourceNodeId, edgeId: slot.edgeId };
    });
  }, [v3Node, currentMode, edges, nodes, nodeOutputs]);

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

  const allModelOptions = useMemo(
    () => [
      ...(availableModels.chat || []).map((m) => ({ ...m, _cat: 'chat' as const })),
      ...(availableModels.image || []).map((m) => ({ ...m, _cat: 'image' as const })),
      ...(availableModels.audio || []).map((m) => ({ ...m, _cat: 'audio' as const })),
      ...(availableModels.video || []).map((m) => ({ ...m, _cat: 'video' as const })),
      ...(availableModels.midjourney || []).map((m) => ({ ...m, _cat: 'midjourney' as const })),
    ],
    [availableModels],
  );

  const modelTree = useMemo(() => {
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
        .map((cat) => ({ cat, label: CAT_LABELS[cat] || cat, models: entry.cats[cat] })),
    }));
  }, [allModelOptions]);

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
  const imageTaskModeHint =
    imageTaskMode === 'generate'
      ? transparentBackground
        ? '透明'
        : '生图'
      : imageTaskModeOption?.shortLabel || '生图';
  const imageTaskModeTitle =
    imageTaskMode === 'relight'
      ? `AI 重打光 · ${relightValueHint}`
      : imageTaskMode === 'multi-view'
        ? `多视角 · ${multiViewPresetLabel}`
        : imageTaskMode === 'scene-swap'
          ? `换场景 · ${sceneSwapModeLabel}`
          : imageTaskMode === 'face-edit'
            ? `人脸编辑 · ${faceEditValueHint}`
            : imageTaskModeOption?.label || '图像任务';
  const hasMask = typeof nodeData.mask === 'string' && nodeData.mask.trim().length > 0;
  const showTransparentBgToggle =
    imageTaskMode === 'generate' || imageTaskMode === 'remove-bg' || imageTaskMode === 'decompose';

  const handleImageTaskModeChange = useCallback(
    (nextMode: string) => {
      const patch: Record<string, unknown> = { imageTaskMode: nextMode };
      if (nextMode === 'decompose' || nextMode === 'remove-bg') {
        patch.background = 'transparent';
        patch.output_format = 'png';
        if (nextMode === 'decompose' && !nodeData.layerCount) patch.layerCount = 4;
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
    if (transparentBackground) setData({ background: undefined });
    else setData({ background: 'transparent', output_format: 'png' });
  }, [setData, transparentBackground]);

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
  const chatToolBadges = [
    ...(webSearchEnabled ? ['联网'] : []),
    ...(textPreset !== 'chat' ? [textPresetLabel.slice(0, 2)] : []),
    ...(batchMode ? ['批量'] : []),
    ...(storyBibleIds.length > 0 ? ['设定'] : []),
  ];
  const hasChatToolExtras = chatToolBadges.length > 0;
  const chatToolsHint =
    chatToolBadges.length > 1 ? `${chatToolBadges[0]}+${chatToolBadges.length - 1}` : chatToolBadges[0];
  const isAdvancedImageTaskActive = ADVANCED_IMAGE_TASK_MODE_SET.has(imageTaskMode);

  const handleStoryBibleSelectionChange = useCallback(
    (nextIds: string[], formattedContext: string) => {
      setData({
        storyBibleIds: nextIds,
        storyBibleContext: formattedContext,
      });
    },
    [setData],
  );

  if (!v3Node) return null;
  typeGroupsRef.current = typeGroups;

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

  const activePromptField: 'prompt' | 'systemPrompt' = currentMode === 'chat' ? 'systemPrompt' : 'prompt';
  const activePromptText = String(nodeData[activePromptField] || '');

  const orchestrationBlock = (withTopDivider: boolean) => (
    <OrchestrationControls
      withTopDivider={withTopDivider}
      batchMode={batchMode}
      batchSeparator={batchSeparator}
      hasBatchSeparator={Boolean(nodeData.batchSeparator)}
      storyBibleIds={storyBibleIds}
      storyBibleExpanded={storyBibleExpanded}
      onToggleStoryBible={() => setStoryBibleExpanded((prev) => !prev)}
      onChangeStoryBible={handleStoryBibleSelectionChange}
      onSetData={setData}
    />
  );

  const promptToolsButton = (
    <PromptToolsPopover
      nodeId={v3Node.id}
      currentMode={currentMode}
      activePromptField={activePromptField}
      activePromptText={activePromptText}
      open={openPopover === 'optimize'}
      onToggle={() => setOpenPopover(openPopover === 'optimize' ? null : 'optimize')}
      onClose={() => setOpenPopover(null)}
      onSetData={setData}
    />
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
              icon={<SlidersHorizontal size={15} />}
              label="工具"
              valueHint={chatToolsHint}
              indicator={hasChatToolExtras}
              open={openPopover === 'chatTools'}
              onToggle={() => {
                const opening = openPopover !== 'chatTools';
                if (opening) {
                  if (textPreset !== 'chat') setTextPresetExpanded(true);
                  if (storyBibleIds.length > 0) setStoryBibleExpanded(true);
                }
                setOpenPopover(opening ? 'chatTools' : null);
              }}
            >
              <div className="style-panel-popover-tools">
                <MenuGroup label="检索与场景">
                  <div className="style-panel-orchestration-group">
                    <button
                      type="button"
                      className="style-panel-inline-toggle"
                      aria-pressed={webSearchEnabled}
                      title={webSearchTitle}
                      onClick={(event) => {
                        event.stopPropagation();
                        setData({ enableWebSearch: !webSearchEnabled });
                      }}
                    >
                      <span className="story-bible-section__title">
                        <Globe size={13} aria-hidden="true" />
                        <span>{webSearchLabel}</span>
                      </span>
                      <span className="story-bible-section__meta">
                        <span className={webSearchEnabled ? 'story-bible-count-badge' : 'style-panel-state-off'}>
                          {webSearchEnabled ? '已开启' : '关闭'}
                        </span>
                      </span>
                    </button>

                    <div className="story-bible-section">
                      <button
                        type="button"
                        className="story-bible-section__trigger"
                        aria-expanded={textPresetExpanded}
                        onClick={(event) => {
                          event.stopPropagation();
                          setTextPresetExpanded((prev) => !prev);
                        }}
                      >
                        <span className="story-bible-section__title">
                          <span>文本场景预设</span>
                        </span>
                        <span className="story-bible-section__meta">
                          {textPreset !== 'chat' && <span className="story-bible-count-badge">{textPresetLabel}</span>}
                          <CaretDown
                            size={12}
                            aria-hidden="true"
                            className={
                              textPresetExpanded ? 'story-bible-section__caret is-open' : 'story-bible-section__caret'
                            }
                          />
                        </span>
                      </button>
                      {textPresetExpanded && (
                        <div className="style-panel-optimizer-list style-panel-collapsible-list">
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
                      )}
                    </div>
                  </div>
                </MenuGroup>
                {orchestrationBlock(true)}
              </div>
            </StylePanelPopoverButton>
            {promptToolsButton}
          </div>
        </TextComposer>
      )}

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
            <ImageTaskPopover
              imageTaskMode={imageTaskMode}
              imageTaskModeHint={imageTaskModeHint}
              imageTaskModeTitle={imageTaskModeTitle}
              isAdvancedImageTaskActive={isAdvancedImageTaskActive}
              advancedImageTasksExpanded={advancedImageTasksExpanded}
              onToggleAdvancedImageTasks={() => setAdvancedImageTasksExpanded((prev) => !prev)}
              hasMask={hasMask}
              transparentBackground={transparentBackground}
              showTransparentBgToggle={showTransparentBgToggle}
              upscaleScale={upscaleScale}
              upscaleMode={upscaleMode}
              decomposeLayerCount={decomposeLayerCount}
              relightConfig={relightConfig}
              multiViewPreset={multiViewPreset}
              sceneSwapMode={sceneSwapMode}
              faceEditMode={faceEditMode}
              expressionPreset={expressionPreset}
              hasExpressionPreset={Boolean(nodeData.expressionPreset)}
              open={openPopover === 'imageTaskMode'}
              onToggle={() => {
                const opening = openPopover !== 'imageTaskMode';
                if (opening && isAdvancedImageTaskActive) setAdvancedImageTasksExpanded(true);
                setOpenPopover(opening ? 'imageTaskMode' : null);
              }}
              onClose={() => setOpenPopover(null)}
              onSelectTaskMode={handleImageTaskModeChange}
              onToggleTransparentBg={handleToggleTransparentBg}
              onSetData={setData}
            />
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
              {orchestrationBlock(true)}
            </StylePanelPopoverButton>
            {promptToolsButton}
          </div>
        </div>
      )}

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
              <div className="style-panel-popover-tools">{orchestrationBlock(hasAdvancedVideoParams)}</div>
            </StylePanelPopoverButton>
            {promptToolsButton}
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
