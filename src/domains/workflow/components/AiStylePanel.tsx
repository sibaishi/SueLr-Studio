import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { inferImageThumbnailUrl } from '@/domains/workflow/components/nodes/NodeMedia';
import { resolveStylePanelInput } from '@/domains/workflow/components/stylePanelInputResolver';
import { WorkflowStylePanelShell } from '@/domains/workflow/components/WorkflowStylePanelShell';
import { getNodeDef } from '@/domains/workflow/lib/constants';
import { resolveWorkflowConnections } from '@/domains/workflow/lib/executionGraph';
import {
  type AiPrimaryMode,
  type AiRuntimeMode,
  getNodeVisualMeta,
  resolveAiPrimaryMode,
  resolveAiRuntimeMode,
} from '@/domains/workflow/lib/nodeModality';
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
import { AiBlankModeMenu, AiModeSwitchButton } from './ai-style-panel/AiModePicker';
import { AudioAiConsole } from './ai-style-panel/AudioAiConsole';
import {
  ADVANCED_IMAGE_TASK_MODE_SET,
  IMAGE_TASK_MODE_OPTIONS,
  MIDJOURNEY_MODE_OPTIONS,
  TEXT_PRESET_OPTIONS,
} from './ai-style-panel/constants';
import { ImageAiConsole } from './ai-style-panel/ImageAiConsole';
import { OrchestrationControls } from './ai-style-panel/OrchestrationControls';
import { PromptToolsPopover } from './ai-style-panel/PromptToolsPopover';
import { TextAiConsole } from './ai-style-panel/TextAiConsole';
import { useAiPanelDrop } from './ai-style-panel/useAiPanelDrop';
import { VideoAiConsole } from './ai-style-panel/VideoAiConsole';
import { EXPRESSION_PRESET_OPTIONS, MULTI_VIEW_PRESET_OPTIONS, SCENE_SWAP_MODE_OPTIONS } from './imageTaskOptions';
import { NodeInputAttachments } from './nodes/WorkflowContentPrimitives';
import { type PromptEditorHandle, PromptReferenceEditor } from './PromptReferenceEditor';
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

const ALLOWED_CATS_BY_PRIMARY_MODE: Record<AiPrimaryMode, ReadonlyArray<string>> = {
  chat: ['chat'],
  image: ['image', 'midjourney'],
  video: ['video'],
  audio: ['audio'],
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
  const promptEditor = useRef<PromptEditorHandle>(null);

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

  const selectedModel = v3Node ? String(((v3Node.data || {}) as Record<string, unknown>).model || '') : '';

  const isModelMatch = (m: { value: string; modelId: string }, modelValue: string) =>
    String(m.value) === modelValue || String(m.modelId) === modelValue;

  const inferModeFromModel = useCallback(
    (modelValue: string): AiRuntimeMode | null => {
      if (!modelValue) return null;
      if ((availableModels.image || []).some((m) => isModelMatch(m, modelValue))) return 'image';
      if ((availableModels.audio || []).some((m) => isModelMatch(m, modelValue))) return 'audio';
      if ((availableModels.video || []).some((m) => isModelMatch(m, modelValue))) return 'video';
      if ((availableModels.chat || []).some((m) => isModelMatch(m, modelValue))) return 'chat';
      if ((availableModels.midjourney || []).some((m) => isModelMatch(m, modelValue))) return 'midjourney';
      return null;
    },
    [availableModels],
  );

  const runtimeMode = resolveAiRuntimeMode(nodeData, inferModeFromModel);
  const primaryMode = resolveAiPrimaryMode(nodeData, inferModeFromModel);

  const modelCounts = useMemo<Record<AiPrimaryMode, number>>(
    () => ({
      chat: (availableModels.chat || []).length,
      image: (availableModels.image || []).length + (availableModels.midjourney || []).length,
      video: (availableModels.video || []).length,
      audio: (availableModels.audio || []).length,
    }),
    [availableModels],
  );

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
    if (!primaryMode) return [];
    const allowedCats = ALLOWED_CATS_BY_PRIMARY_MODE[primaryMode];
    const allowedSet = new Set(allowedCats);
    const localConfigs: ApiConfig[] = loadJSON('ai_configs', []);
    const configLabelMap = new Map(
      localConfigs.map((c, i) => [c.id, c.name?.trim() || c.base?.trim() || `API 配置 ${i + 1}`]),
    );

    const configs = new Map<string, { configName: string; cats: Record<string, typeof allModelOptions> }>();
    for (const m of allModelOptions) {
      if (!allowedSet.has(m._cat)) continue;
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

    return Array.from(configs, ([configId, entry]) => ({
      configName: entry.configName,
      configId,
      cats: allowedCats
        .filter((cat) => entry.cats[cat]?.length)
        .map((cat) => ({ cat, label: CAT_LABELS[cat] || cat, models: entry.cats[cat] })),
    }));
  }, [allModelOptions, primaryMode]);

  const modelLabel = useMemo(() => {
    for (const cfg of modelTree) {
      for (const cat of cfg.cats) {
        const found = cat.models.find((m) => m.value === selectedModel || m.modelId === selectedModel);
        if (found) return found.label;
      }
    }
    return selectedModel || '选择模型';
  }, [modelTree, selectedModel]);

  const pickDefaultModelForPrimaryMode = useCallback(
    (targetMode: AiPrimaryMode): { model: string; runtime: AiRuntimeMode } => {
      const savedMap =
        nodeData._modeModels && typeof nodeData._modeModels === 'object' && !Array.isArray(nodeData._modeModels)
          ? (nodeData._modeModels as Record<string, string>)
          : {};
      const allowedCats = new Set(ALLOWED_CATS_BY_PRIMARY_MODE[targetMode]);
      const candidates = allModelOptions.filter((m) => allowedCats.has(m._cat));
      const remembered = savedMap[targetMode];
      if (remembered) {
        const match = candidates.find((m) => isModelMatch(m, remembered));
        if (match) {
          return { model: match.value, runtime: match._cat === 'midjourney' ? 'midjourney' : targetMode };
        }
      }
      const first = candidates[0];
      if (first) {
        return { model: first.value, runtime: first._cat === 'midjourney' ? 'midjourney' : targetMode };
      }
      return { model: '', runtime: targetMode };
    },
    [allModelOptions, nodeData._modeModels],
  );

  const handlePrimaryModeSelect = useCallback(
    (targetMode: AiPrimaryMode) => {
      const existingMap =
        nodeData._modeModels && typeof nodeData._modeModels === 'object' && !Array.isArray(nodeData._modeModels)
          ? { ...(nodeData._modeModels as Record<string, string>) }
          : {};
      if (primaryMode && selectedModel) {
        existingMap[primaryMode] = selectedModel;
      }
      const next = pickDefaultModelForPrimaryMode(targetMode);
      const patch: Record<string, unknown> = {
        mode: next.runtime,
        model: next.model,
        _modeModels: existingMap,
      };
      if (next.runtime === 'image' && next.model && !supportsImageResolution(next.model, nodeData.imageResolution)) {
        patch.imageResolution = 'auto';
      }
      if (next.runtime === 'video' && next.model) {
        const capabilities = resolveVideoModelCapabilities(next.model);
        if (!supportsVideoDuration(next.model, Number(nodeData.duration ?? 5))) {
          patch.duration = capabilities.durations?.[0] ?? 5;
        }
        if (!supportsVideoRatio(next.model, String(nodeData.ratio ?? 'auto'))) {
          patch.ratio = 'auto';
        }
        if (!supportsVideoResolution(next.model, String(nodeData.videoResolution ?? 'auto'))) {
          patch.videoResolution = 'auto';
        }
        if (!capabilities.firstLastFrame && nodeData.firstLastFrame) {
          patch.firstLastFrame = false;
        }
      }
      setData(patch);
      setOpenPopover(null);
    },
    [nodeData, pickDefaultModelForPrimaryMode, primaryMode, selectedModel, setData],
  );

  const handleModelChange = useCallback(
    (value: string) => {
      const inferred = inferModeFromModel(value);
      const nextMode: AiRuntimeMode = inferred ?? runtimeMode ?? 'chat';
      const nextPrimary: AiPrimaryMode = nextMode === 'midjourney' ? 'image' : nextMode;
      const existingMap =
        nodeData._modeModels && typeof nodeData._modeModels === 'object' && !Array.isArray(nodeData._modeModels)
          ? { ...(nodeData._modeModels as Record<string, string>) }
          : {};
      existingMap[nextPrimary] = value;

      const patch: Record<string, unknown> = { model: value, mode: nextMode, _modeModels: existingMap };
      if (nextMode === 'image' && !supportsImageResolution(value, nodeData.imageResolution)) {
        patch.imageResolution = 'auto';
      } else if (nextMode === 'video') {
        const capabilities = resolveVideoModelCapabilities(value);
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
      }
      setData(patch);
      setOpenPopover(null);
    },
    [inferModeFromModel, nodeData, runtimeMode, setData],
  );

  const effectiveModeForInputs = runtimeMode ?? 'chat';
  const rawInputs: InputThumb[] = useMemo(() => {
    if (!v3Node || !runtimeMode) return [];
    const filterResult = filterAiInputSlots(v3Node.id, effectiveModeForInputs, edges, nodes);
    return filterResult.acceptedSlots.map((slot) => {
      const { sourceNode, type: finalType, value } = resolveStylePanelInput(slot, nodes, edges, nodeOutputs);
      const fileNames = sourceNode?.data._fileNames;
      const fileName = Array.isArray(fileNames) && slot.fileIdx !== undefined ? fileNames[slot.fileIdx] : undefined;
      const label =
        typeof fileName === 'string' && fileName
          ? fileName
          : finalType === 'text' && slot.sourceNodeType === 'io'
            ? '文本'
            : slot.sourceNodeType === 'io'
              ? `文件${(slot.fileIdx ?? 0) + 1}`
              : finalType !== 'text'
                ? TYPE_LABEL[finalType] || finalType
                : sourceNode?.type || '?';

      return { id: slot.id, type: finalType, label, value, sourceNodeId: slot.sourceNodeId, edgeId: slot.edgeId };
    });
  }, [v3Node, runtimeMode, effectiveModeForInputs, edges, nodes, nodeOutputs]);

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

  const seedream = isSeedream55(selectedModel);
  const imageResolutionOptions = useMemo(
    () =>
      resolveImageModelCapabilities(selectedModel).resolutions.map((value) => ({
        label: value === 'auto' ? (seedream ? '1.5K' : 'auto') : value.toUpperCase(),
        value,
      })),
    [seedream, selectedModel],
  );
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
    if (!v3Node || runtimeMode !== 'video') return { image: 0, video: 0, audio: 0 };
    const expanded = expandAiInputSlots(v3Node.id, edges, nodes);
    const counts = { image: 0, video: 0, audio: 0 };
    for (const slot of expanded) {
      const resolved = resolveStylePanelInput(slot, nodes, edges, nodeOutputs);
      if (resolved.type === 'image') counts.image += 1;
      else if (resolved.type === 'video') counts.video += 1;
      else if (resolved.type === 'audio') counts.audio += 1;
    }
    return counts;
  }, [runtimeMode, edges, nodeOutputs, nodes, v3Node]);
  const imageInputCount = rawVideoInputCounts.image;
  const isSeedance25 = resolveSeedanceVersion(selectedModel) === '2.5';
  const videoInputCount = rawVideoInputCounts.video;
  const audioInputCount = rawVideoInputCounts.audio;
  const hasAdvancedVideoParams =
    videoCapabilities.watermark || videoCapabilities.generateAudio || videoCapabilities.firstLastFrame;
  const videoParamWarnings = useMemo(() => {
    if (runtimeMode !== 'video') return [];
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
    runtimeMode,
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

  const activePromptField = runtimeMode === 'chat' ? 'systemPrompt' : 'prompt';
  const activePromptText = String(nodeData[activePromptField] || '');
  const refsKey = activePromptField === 'systemPrompt' ? 'systemPromptRefs' : 'promptRefs';
  const sources = TYPE_ORDER_KEYS.flatMap((type) =>
    (typeGroups[type] || []).flatMap((group) =>
      group.items.map((item) => ({
        ...item,
        name: group.sourceNodeLabel,
        label: type === 'text' ? group.sourceNodeLabel : `${group.sourceNodeLabel} · ${item.label}`,
      })),
    ),
  );
  const renderEditor = (placeholder: string, label = '生成提示词') => (
    <PromptReferenceEditor
      key={v3Node.id + activePromptField}
      editorRef={promptEditor}
      label={label}
      prompt={activePromptText}
      bindings={nodeData[refsKey] ?? (activePromptField === 'prompt' ? nodeData.promptImageRefs : undefined)}
      sources={sources}
      onChange={({ prompt, refs }) =>
        setData({
          [activePromptField]: prompt,
          [refsKey]: refs,
          ...(activePromptField === 'prompt' ? { promptImageRefs: undefined } : {}),
        })
      }
      placeholder={placeholder}
    />
  );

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
      currentMode={runtimeMode || 'chat'}
      activePromptField={activePromptField}
      activePromptText={activePromptText}
      open={openPopover === 'optimize'}
      onToggle={() => setOpenPopover(openPopover === 'optimize' ? null : 'optimize')}
      onClose={() => setOpenPopover(null)}
      onSetData={setData}
    />
  );

  const modeSwitchButton = primaryMode ? (
    <AiModeSwitchButton
      activeMode={primaryMode}
      modelCounts={modelCounts}
      open={openPopover === 'aiMode'}
      onToggle={() => setOpenPopover(openPopover === 'aiMode' ? null : 'aiMode')}
      onSelectMode={handlePrimaryModeSelect}
    />
  ) : null;

  const panelAccentColor = getNodeVisualMeta('ai', nodeData).color;

  return (
    <WorkflowStylePanelShell
      accentColor={panelAccentColor}
      dropActive={panelDropActive}
      onDragOver={handlePanelDragOver}
      onDragLeave={handlePanelDragLeave}
      onDrop={handlePanelDrop}
      attachments={
        rawInputs.length > 0 ? (
          <NodeInputAttachments
            groups={typeGroups}
            onReorder={handleGroupReorder}
            resolveThumbnail={inferImageThumbnailUrl}
            imageBadgeMode={
              runtimeMode === 'video'
                ? videoFirstLastFrame
                  ? 'first-last'
                  : imageInputCount === 1 && videoInputCount === 0 && audioInputCount === 0
                    ? 'first-only'
                    : 'index'
                : 'index'
            }
            onInsertReference={(id) => promptEditor.current?.insert(id)}
          />
        ) : undefined
      }
    >
      {!primaryMode && <AiBlankModeMenu modelCounts={modelCounts} onSelectMode={handlePrimaryModeSelect} />}

      {primaryMode === 'chat' && (
        <TextAiConsole
          promptEditor={renderEditor('输入系统提示词，键入 @ 引用上游素材…', '系统提示词')}
          modeSwitchButton={modeSwitchButton}
          modelTree={modelTree}
          selectedModel={selectedModel}
          modelLabel={modelLabel}
          webSearchEnabled={webSearchEnabled}
          webSearchLabel={webSearchLabel}
          webSearchTitle={webSearchTitle}
          textPreset={textPreset}
          textPresetLabel={textPresetLabel}
          textPresetExpanded={textPresetExpanded}
          hasChatToolExtras={hasChatToolExtras}
          chatToolsHint={chatToolsHint}
          storyBibleCount={storyBibleIds.length}
          openPopover={openPopover}
          onSetOpenPopover={setOpenPopover}
          onToggleTextPresetExpanded={() => setTextPresetExpanded((prev) => !prev)}
          onExpandStoryBible={() => setStoryBibleExpanded(true)}
          onSelectModel={handleModelChange}
          onSetData={setData}
          orchestrationBlock={orchestrationBlock(true)}
          promptToolsButton={promptToolsButton}
        />
      )}

      {primaryMode === 'image' && (
        <ImageAiConsole
          nodeId={v3Node.id}
          nodeLabel={String(nodeData.label || '').trim()}
          isMidjourney={runtimeMode === 'midjourney'}
          nodeData={nodeData}
          imagePromptEditor={renderEditor('输入图像提示词，键入 @ 引用上游素材…')}
          modeSwitchButton={modeSwitchButton}
          modelTree={modelTree}
          selectedModel={selectedModel}
          modelLabel={modelLabel}
          seedream={seedream}
          imageResolutionOptions={imageResolutionOptions}
          imageResolution={imageResolution}
          imageFormat={imageFormat}
          imageBatchCount={imageBatchCount}
          ratioHint={ratioHint}
          sizeHint={sizeHint}
          formatHint={formatHint}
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
          mjMode={mjMode}
          mjModeHint={mjModeHint}
          mjAr={mjAr}
          hasOrchestrationExtras={hasOrchestrationExtras}
          orchestrationMoreHint={orchestrationMoreHint}
          storyBibleCount={storyBibleIds.length}
          openPopover={openPopover}
          onSetOpenPopover={setOpenPopover}
          onExpandAdvancedImageTasks={() => setAdvancedImageTasksExpanded(true)}
          onExpandStoryBible={() => setStoryBibleExpanded(true)}
          onSelectModel={handleModelChange}
          onSelectTaskMode={handleImageTaskModeChange}
          onToggleTransparentBg={handleToggleTransparentBg}
          onSetData={setData}
          orchestrationBlock={orchestrationBlock(true)}
          promptToolsButton={promptToolsButton}
        />
      )}

      {primaryMode === 'video' && (
        <VideoAiConsole
          videoPromptEditor={renderEditor('描述画面与运镜，键入 @ 引用上游素材…')}
          modeSwitchButton={modeSwitchButton}
          modelTree={modelTree}
          selectedModel={selectedModel}
          modelLabel={modelLabel}
          videoDurationOptions={videoDurationOptions}
          videoDuration={videoDuration}
          durationHint={durationHint}
          videoRatioOptions={videoRatioOptions}
          videoRatio={videoRatio}
          videoResolutionOptions={videoResolutionOptions}
          videoResolution={videoResolution}
          videoResolutionHint={videoResolutionHint}
          hasResolutions={videoCapabilities.resolutions.length > 0}
          videoFirstLastFrame={videoFirstLastFrame}
          videoWatermark={videoWatermark}
          videoGenerateAudio={videoGenerateAudio}
          supportsFirstLastFrame={videoCapabilities.firstLastFrame}
          supportsWatermark={videoCapabilities.watermark}
          supportsGenerateAudio={videoCapabilities.generateAudio}
          videoParamWarnings={videoParamWarnings}
          hasOrchestrationExtras={hasOrchestrationExtras}
          orchestrationMoreHint={orchestrationMoreHint}
          storyBibleCount={storyBibleIds.length}
          openPopover={openPopover}
          onSetOpenPopover={setOpenPopover}
          onExpandStoryBible={() => setStoryBibleExpanded(true)}
          onSelectModel={handleModelChange}
          onSetData={setData}
          orchestrationBlock={orchestrationBlock(hasAdvancedVideoParams)}
          promptToolsButton={promptToolsButton}
        />
      )}

      {primaryMode === 'audio' && (
        <AudioAiConsole
          promptEditor={renderEditor('输入要合成的内容，键入 @ 引用上游文本…', '合成文本')}
          voice={String(nodeData.voice ?? '')}
          modeSwitchButton={modeSwitchButton}
          modelTree={modelTree}
          selectedModel={selectedModel}
          modelLabel={modelLabel}
          openPopover={openPopover}
          onSetOpenPopover={setOpenPopover}
          onSelectModel={handleModelChange}
          onSetData={setData}
        />
      )}
    </WorkflowStylePanelShell>
  );
}
