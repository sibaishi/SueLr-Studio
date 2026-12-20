import {
  ArrowsOutSimple,
  BracketsCurly,
  CornersOut,
  GitBranch,
  GitMerge,
  GridNine,
  ListBullets,
  Microphone,
  PaintBrush,
  Scissors,
  SlidersHorizontal,
  SpinnerGap,
  Stack,
  X,
} from '@phosphor-icons/react';
import type { Edge, Node } from '@xyflow/react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AiStudioEditPayload, InitialCanvasLayer, StudioTab } from '@/domains/image-studio/node-canvas/types';
import { stitchImages, transcribeAudioMedia } from '@/domains/workflow/lib/api/extensions';
import { uploadFile } from '@/domains/workflow/lib/api/files';
import { resolveWorkflowConnections } from '@/domains/workflow/lib/executionGraph';
import { getEffectiveNodeSize } from '@/domains/workflow/lib/groupLayout';
import { imageFileNameFromUrl, resolveWorkflowMediaUrl } from '@/domains/workflow/lib/ioImageFiles';
import { buildIoFilePatch, findEditableIoNode, readIoNodeFiles } from '@/domains/workflow/lib/ioNodeFiles';
import {
  collectNodeMedia,
  deriveLinkedAiNode,
  deriveLinkedIoNode,
  deriveMergedAiNode,
  expandStoryboardToCanvas,
  mergeTextNodesToIoNode,
  type NodeMediaSummary,
  OPEN_CANVAS_STUDIO_EVENT,
  type OpenCanvasStudioDetail,
  parseStoryboardShots,
  pickPreferredModelForMode,
  splitTextToDownstreamIoNodes,
} from '@/domains/workflow/lib/nodeExtensionActions';
import { getNodeVisualMeta } from '@/domains/workflow/lib/nodeModality';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { GlassSurface } from '@/ui/GlassSurface';
import './NodeQuickActionBar.css';

const NodeCanvasEditorModal = lazy(() =>
  import('@/domains/image-studio/NodeCanvasEditorModal').then((module) => ({
    default: module.NodeCanvasEditorModal,
  })),
);

interface StudioSessionState {
  nodeId: string;
  src?: string;
  initialLayers?: InitialCanvasLayer[];
  initialStudioTab: StudioTab;
  initialInpaintTaskMode?: 'inpaint' | 'erase';
  nodeLabel: string;
  onSavePaint?: (file: File) => Promise<void>;
  forceDeriveOnSave?: boolean;
}

interface BarToastState {
  tone: 'busy' | 'success' | 'error';
  message: string;
}

function resolveNodeMediaWithFallback(
  node: Node | null | undefined,
  allNodes: Node[],
  edges: Edge[],
  nodeOutputs: Record<string, Record<string, unknown>>,
): NodeMediaSummary {
  if (!node) {
    return { images: [], texts: [], audios: [], videos: [], layerLabels: [], isDecomposedLayers: false };
  }
  const direct = collectNodeMedia(node, nodeOutputs);
  if (
    direct.images.length > 0 ||
    direct.texts.length > 0 ||
    direct.audios.length > 0 ||
    direct.videos.length > 0 ||
    node.type !== 'io'
  ) {
    return direct;
  }

  const resolvedEdges = resolveWorkflowConnections(allNodes, edges).filter(
    (edge) => edge.target === node.id && (edge.targetHandle === 'input' || !edge.targetHandle),
  );
  if (resolvedEdges.length === 0) return direct;

  const images: string[] = [];
  const texts: string[] = [];
  const audios: string[] = [];
  const videos: string[] = [];
  let layerLabels: string[] = [];
  let isDecomposedLayers = false;

  for (const edge of resolvedEdges) {
    const srcNode = allNodes.find((item) => item.id === edge.source);
    const srcMedia = collectNodeMedia(srcNode, nodeOutputs);
    for (const img of srcMedia.images) {
      if (!images.includes(img)) images.push(img);
    }
    for (const txt of srcMedia.texts) {
      if (!texts.includes(txt)) texts.push(txt);
    }
    for (const aud of srcMedia.audios) {
      if (!audios.includes(aud)) audios.push(aud);
    }
    for (const vid of srcMedia.videos) {
      if (!videos.includes(vid)) videos.push(vid);
    }
    if (srcMedia.isDecomposedLayers && !isDecomposedLayers) {
      isDecomposedLayers = true;
      layerLabels = srcMedia.layerLabels;
    }
  }

  return { images, texts, audios, videos, layerLabels, isDecomposedLayers };
}

function getNodeDisplayLabel(node: Node | null | undefined, fallbackIndex?: number): string {
  const custom = String((node?.data as Record<string, unknown> | undefined)?.label || '').trim();
  if (custom) return custom;
  if (node?.type === 'ai') return fallbackIndex !== undefined ? `AI 图 ${fallbackIndex + 1}` : 'AI 节点';
  return fallbackIndex !== undefined ? `图片 ${fallbackIndex + 1}` : 'IO 节点';
}

export default function NodeQuickActionBar() {
  const nodes = useWorkflowStore((state) => state.nodes);
  const nodeOutputs = useWorkflowStore((state) => state.nodeOutputs);
  const edges = useWorkflowStore((state) => state.edges);
  const isExecuting = useWorkflowStore((state) => state.isExecuting);

  const selectedNodes = useMemo(
    () => nodes.filter((node) => node.selected && (node.type === 'io' || node.type === 'ai')),
    [nodes],
  );
  const selectedNode = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const selectedNodeId = selectedNode?.id ?? null;

  const [studioSession, setStudioSession] = useState<StudioSessionState | null>(null);
  const [toast, setToast] = useState<BarToastState | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const isBusy = toast?.tone === 'busy';

  const showToast = useCallback((next: BarToastState | null, autoDismissMs?: number) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(next);
    if (next && autoDismissMs && autoDismissMs > 0) {
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, autoDismissMs);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Allow AiContent.tsx (or any node surface) to open Canvas Studio directly
  useEffect(() => {
    const handleOpenStudio = (event: Event) => {
      const detail = (event as CustomEvent<OpenCanvasStudioDetail>).detail;
      if (!detail?.nodeId) return;
      setStudioSession({
        nodeId: detail.nodeId,
        src: detail.src,
        onSavePaint: detail.onSavePaint,
        initialLayers: detail.initialLayers,
        initialInpaintTaskMode: detail.initialInpaintTaskMode,
        initialStudioTab: detail.initialStudioTab ?? 'draw',
        nodeLabel: detail.nodeLabel || '画板工作室',
      });
    };
    window.addEventListener(OPEN_CANVAS_STUDIO_EVENT, handleOpenStudio);
    return () => window.removeEventListener(OPEN_CANVAS_STUDIO_EVENT, handleOpenStudio);
  }, []);

  const media = useMemo(
    () => resolveNodeMediaWithFallback(selectedNode, nodes, edges, nodeOutputs),
    [edges, nodeOutputs, nodes, selectedNode],
  );

  const multiImageEntries = useMemo(() => {
    if (selectedNodes.length < 2) return [];
    const entries: Array<{ node: Node; primaryImage: string; label: string }> = [];
    selectedNodes.forEach((node, idx) => {
      const resolved = resolveNodeMediaWithFallback(node, nodes, edges, nodeOutputs);
      if (resolved.images.length > 0) {
        entries.push({
          node,
          primaryImage: resolved.images[0],
          label: getNodeDisplayLabel(node, idx),
        });
      }
    });
    return entries;
  }, [edges, nodeOutputs, nodes, selectedNodes]);

  const multiTextEntries = useMemo(() => {
    if (selectedNodes.length < 2) return [];
    const entries: Array<{ node: Node; text: string; label: string }> = [];
    selectedNodes.forEach((node, idx) => {
      const resolved = resolveNodeMediaWithFallback(node, nodes, edges, nodeOutputs);
      const text = resolved.texts.join('\n\n').trim();
      if (text) {
        entries.push({
          node,
          text,
          label: getNodeDisplayLabel(node, idx),
        });
      }
    });
    return entries;
  }, [edges, nodeOutputs, nodes, selectedNodes]);

  const isMultiImageSelection = selectedNodes.length >= 2 && multiImageEntries.length >= 2;
  const isMultiTextSelection = selectedNodes.length >= 2 && multiTextEntries.length >= 2;
  const isMultiSelection = isMultiImageSelection || isMultiTextSelection;

  const hasImages = media.images.length > 0;
  const primaryImage = media.images[0] || '';
  const hasTexts = media.texts.length > 0;
  const hasAudioOrVideo = media.audios.length > 0 || media.videos.length > 0;
  const primaryAudioOrVideo = media.audios[0] || media.videos[0] || '';
  const combinedText = useMemo(() => media.texts.join('\n\n').trim(), [media.texts]);
  const storyboardShots = useMemo(() => (combinedText ? parseStoryboardShots(combinedText) : []), [combinedText]);
  const canExpandStoryboard = storyboardShots.length >= 2;

  const openSingleImageStudio = useCallback(
    (tab: StudioTab) => {
      if (!selectedNodeId || !primaryImage) return;
      setStudioSession({
        nodeId: selectedNodeId,
        src: primaryImage,
        initialStudioTab: tab,
        initialInpaintTaskMode: 'inpaint',
        nodeLabel: getNodeDisplayLabel(selectedNode),
      });
    },
    [primaryImage, selectedNode, selectedNodeId],
  );

  const deriveSingleImageEnhancement = useCallback(
    async (kind: 'upscale' | 'remove-bg') => {
      if (!selectedNodeId || !primaryImage || isBusy || isExecuting) return;
      const preset =
        kind === 'upscale'
          ? {
              label: 'AI 放大',
              mode: 'image' as const,
              imageTaskMode: 'upscale' as const,
              upscaleScale: '2x',
              upscaleMode: 'faithful',
            }
          : {
              label: '智能抠图',
              mode: 'image' as const,
              imageTaskMode: 'remove-bg' as const,
              background: 'transparent',
              output_format: 'png',
            };
      const store = useWorkflowStore.getState();
      const source = findEditableIoNode(selectedNodeId, store.nodes, store.edges);
      const files = source ? readIoNodeFiles(source.data) : [];
      let referenceId = selectedNodeId;
      if (
        selectedNode?.type === 'io' &&
        (!source || source.data.text || files.length !== 1 || files[0].src !== primaryImage)
      ) {
        const reference = await resolveWorkflowMediaUrl(primaryImage);
        const id = deriveLinkedIoNode(selectedNodeId, { label: '参考图', imageUrls: [reference], select: false });
        if (id) referenceId = id;
      }
      deriveLinkedAiNode(referenceId, { ...preset, autoRun: true });
    },
    [isBusy, isExecuting, primaryImage, selectedNode?.type, selectedNodeId],
  );

  const pickRightmostMultiAnchorId = useCallback((): string | null => {
    if (multiImageEntries.length === 0) return null;
    let best = multiImageEntries[0].node;
    let bestRight = best.position.x + getEffectiveNodeSize(best).width;
    for (let i = 1; i < multiImageEntries.length; i += 1) {
      const candidate = multiImageEntries[i].node;
      const right = candidate.position.x + getEffectiveNodeSize(candidate).width;
      if (right > bestRight) {
        best = candidate;
        bestRight = right;
      }
    }
    return best.id;
  }, [multiImageEntries]);

  const handleMultiStitchImages = useCallback(async () => {
    if (multiImageEntries.length < 2 || isBusy) return;
    const anchorNodeId = pickRightmostMultiAnchorId();
    if (!anchorNodeId) return;
    const targets = multiImageEntries.slice(0, 16);
    showToast({ tone: 'busy', message: `正在拼接 ${targets.length} 张图片...` });
    try {
      const resolvedUrls = await Promise.all(targets.map((entry) => resolveWorkflowMediaUrl(entry.primaryImage)));
      const result = await stitchImages({ images: resolvedUrls, layout: 'grid', format: 'png' });
      if (!result.image) {
        throw new Error('拼图未返回有效图片');
      }
      deriveLinkedIoNode(anchorNodeId, {
        label: `多图拼图 (${result.count}张)`,
        imageUrls: [result.image],
      });
      showToast({ tone: 'success', message: `已将 ${result.count} 张图片拼接到新 IO 节点` }, 2800);
    } catch (error) {
      showToast({ tone: 'error', message: error instanceof Error ? error.message : '多图拼接失败' }, 5000);
    }
  }, [isBusy, multiImageEntries, pickRightmostMultiAnchorId, showToast]);

  const handleMultiOpenLayerFusion = useCallback(() => {
    if (multiImageEntries.length < 2 || isBusy) return;
    const anchorNodeId = pickRightmostMultiAnchorId();
    if (!anchorNodeId) return;
    setStudioSession({
      nodeId: anchorNodeId,
      initialLayers: multiImageEntries.map((entry, idx) => ({
        src: entry.primaryImage,
        name: entry.label || `图层 ${idx + 1}`,
      })),
      initialStudioTab: 'draw',
      nodeLabel: `多图融合 (${multiImageEntries.length}层)`,
      forceDeriveOnSave: true,
    });
  }, [isBusy, multiImageEntries, pickRightmostMultiAnchorId]);

  const handleExpandStoryboard = useCallback(() => {
    if (!selectedNodeId || !combinedText) return;
    const { createdCount } = expandStoryboardToCanvas(selectedNodeId, combinedText);
    if (createdCount > 0) {
      showToast({ tone: 'success', message: `已展开 ${createdCount} 组分镜节点` }, 2800);
    } else {
      showToast({ tone: 'error', message: '未解析到可展开的分镜列表' }, 3500);
    }
  }, [combinedText, selectedNodeId, showToast]);

  const handleSplitText = useCallback(() => {
    if (!selectedNodeId || !combinedText) return;
    const { createdCount } = splitTextToDownstreamIoNodes(selectedNodeId, combinedText, 'auto');
    if (createdCount > 0) {
      showToast({ tone: 'success', message: `已拆分为 ${createdCount} 个文本 IO 节点` }, 2800);
    } else {
      showToast({ tone: 'error', message: '未找到可拆分的文本片段' }, 3500);
    }
  }, [combinedText, selectedNodeId, showToast]);

  const handleTranscribeAudio = useCallback(async () => {
    if (!selectedNodeId || !primaryAudioOrVideo || isBusy) return;
    showToast({ tone: 'busy', message: '正在将音视频转为文字...' });
    try {
      const resolvedUrl = await resolveWorkflowMediaUrl(primaryAudioOrVideo);
      const result = await transcribeAudioMedia({ mediaUrl: resolvedUrl });
      const transcript = String(result.text || '').trim();
      if (!transcript) {
        throw new Error('未识别到有效语音文本');
      }
      deriveLinkedIoNode(selectedNodeId, {
        label: '转写文本',
        text: transcript,
      });
      showToast({ tone: 'success', message: '已提取转写文本到新 IO 节点' }, 2800);
    } catch (error) {
      showToast({ tone: 'error', message: error instanceof Error ? error.message : '音视频转文字失败' }, 5000);
    }
  }, [isBusy, primaryAudioOrVideo, selectedNodeId, showToast]);

  const handleMultiMergeTexts = useCallback(() => {
    if (multiTextEntries.length < 2 || isBusy) return;
    const newId = mergeTextNodesToIoNode(multiTextEntries.map((entry) => entry.node.id));
    if (newId) {
      showToast({ tone: 'success', message: `已合并 ${multiTextEntries.length} 段文本到新 IO 节点` }, 2800);
    } else {
      showToast({ tone: 'error', message: '未找到可合并的有效文本' }, 3500);
    }
  }, [isBusy, multiTextEntries, showToast]);

  const handleMultiDeriveMergedAi = useCallback(() => {
    if (multiTextEntries.length < 2 || isBusy) return;
    const chosenModel = pickPreferredModelForMode('chat');
    if (!chosenModel) {
      showToast({ tone: 'error', message: '请先在「设置 → 模型库」中启用至少一个对话模型' }, 4500);
      return;
    }
    const newId = deriveMergedAiNode(
      multiTextEntries.map((entry) => entry.node.id),
      {
        mode: 'chat',
        label: '多文本融合',
        model: chosenModel,
      },
    );
    if (newId) {
      showToast({ tone: 'success', message: `已将 ${multiTextEntries.length} 个文本节点按模板连入 AI 节点` }, 2800);
    }
  }, [isBusy, multiTextEntries, showToast]);

  const handleSavePaint = useCallback(
    async (file: File, activeSrc?: string) => {
      if (!studioSession) return;
      if (studioSession.onSavePaint) {
        await studioSession.onSavePaint(file);
        return;
      }
      const uploaded = await uploadFile(file);
      if (!uploaded.success || !uploaded.url) {
        throw new Error(uploaded.error || '图片上传失败');
      }

      const store = useWorkflowStore.getState();
      const editableIo = studioSession.forceDeriveOnSave
        ? null
        : findEditableIoNode(studioSession.nodeId, store.nodes, store.edges);
      if (editableIo) {
        const files = readIoNodeFiles((editableIo.data || {}) as Record<string, unknown>);
        const targetSrc = activeSrc || studioSession.src;
        const targetIndex = targetSrc ? files.findIndex((item) => item.src === targetSrc) : -1;
        const nextEntry = {
          index: targetIndex >= 0 ? files[targetIndex].index : files.length,
          content: uploaded.url,
          kind: 'image',
          name: file.name || imageFileNameFromUrl(uploaded.url),
          src: uploaded.url,
        };
        const nextFiles =
          targetIndex >= 0
            ? files.map((item, idx) => (idx === targetIndex ? { ...item, ...nextEntry } : item))
            : [...files, nextEntry];
        store.updateNodeData(editableIo.id, buildIoFilePatch(nextFiles));
        return;
      }

      // Source is an AI node or passthrough IO node — derive a lossless IO node to the right
      deriveLinkedIoNode(studioSession.nodeId, {
        label: '画板输出',
        imageUrls: [uploaded.url],
      });
    },
    [studioSession],
  );

  const handleSaveAsNewNode = useCallback(
    async (file: File) => {
      if (!studioSession) return;
      const uploaded = await uploadFile(file);
      if (!uploaded.success || !uploaded.url) {
        throw new Error(uploaded.error || '图片上传失败');
      }
      deriveLinkedIoNode(studioSession.nodeId, {
        label: '画板派生图',
        imageUrls: [uploaded.url],
      });
    },
    [studioSession],
  );

  const handleRunAiEdit = useCallback(
    async (payload: AiStudioEditPayload) => {
      if (!studioSession) return;
      const [uploadedImage, uploadedMask] = await Promise.all([
        uploadFile(payload.imageFile),
        uploadFile(payload.maskFile),
      ]);
      if (!uploadedImage.success || !uploadedImage.url) {
        throw new Error(uploadedImage.error || '底图上传失败');
      }
      if (!uploadedMask.success || !uploadedMask.url) {
        throw new Error(uploadedMask.error || '蒙版上传失败');
      }

      const baseLabel =
        payload.taskMode === 'outpaint' ? '扩图底图' : payload.taskMode === 'erase' ? '消除底图' : '重绘底图';
      const aiLabel =
        payload.taskMode === 'outpaint' ? '自由扩图' : payload.taskMode === 'erase' ? '智能消除' : '局部重绘';

      const baseIoId = deriveLinkedIoNode(studioSession.nodeId, {
        label: baseLabel,
        imageUrls: [uploadedImage.url],
        select: false,
      });

      const upstreamId = baseIoId || studioSession.nodeId;
      deriveLinkedAiNode(upstreamId, {
        label: aiLabel,
        mode: 'image',
        imageTaskMode: payload.taskMode,
        mask: uploadedMask.url,
        prompt: payload.prompt,
        ...(payload.ratio && payload.ratio !== '自由' ? { ratio: payload.ratio } : {}),
        autoRun: true,
      });

      setStudioSession(null);
    },
    [studioSession],
  );

  const quickBarAccent = useMemo(() => {
    if (!selectedNode || (selectedNode.type !== 'ai' && selectedNode.type !== 'io')) return undefined;
    return getNodeVisualMeta(selectedNode.type, selectedNode.data as Record<string, unknown>).color;
  }, [selectedNode]);

  const showSingleBar = Boolean(selectedNode && (hasImages || hasTexts || hasAudioOrVideo));
  const showBar = showSingleBar || isMultiSelection;
  if (!showBar && !studioSession) {
    return null;
  }

  return (
    <>
      {showBar && (
        <div
          ref={barRef}
          className="node-quick-action-bar-anchor"
          data-multi-select={isMultiSelection || undefined}
          data-testid="node-quick-action-bar"
          style={
            quickBarAccent
              ? ({
                  '--color-accent': quickBarAccent,
                  '--t-blue': quickBarAccent,
                } as React.CSSProperties)
              : undefined
          }
        >
          {toast && (
            <GlassSurface
              className="node-quick-action-bar__toast nodrag nopan"
              data-tone={toast.tone}
              role="status"
              aria-live="polite"
            >
              {toast.tone === 'busy' && <SpinnerGap size={12} weight="bold" className="node-quick-action-bar__spin" />}
              <span>{toast.message}</span>
              {toast.tone !== 'busy' && (
                <button
                  type="button"
                  className="node-quick-action-bar__toast-close"
                  aria-label="关闭提示"
                  onClick={() => showToast(null)}
                >
                  <X size={11} weight="bold" />
                </button>
              )}
            </GlassSurface>
          )}

          <GlassSurface
            className="node-quick-action-bar nodrag nopan"
            role="toolbar"
            aria-label="节点快捷操作"
            onPointerDown={(event) => event.stopPropagation()}
          >
            {isMultiImageSelection && (
              <div className="node-quick-action-bar__group" role="group" aria-label="多图快捷操作">
                <span className="node-quick-action-bar__count">已选 {multiImageEntries.length} 图</span>
                <span className="node-quick-action-bar__divider" aria-hidden="true" />
                <button
                  type="button"
                  className="node-quick-action-bar__btn"
                  disabled={isBusy}
                  onClick={() => void handleMultiStitchImages()}
                  title="将所选图片拼接到新 IO 节点"
                >
                  <GridNine size={13} weight="bold" aria-hidden="true" />
                  <span>拼图</span>
                </button>
                <button
                  type="button"
                  className="node-quick-action-bar__btn"
                  data-accent="true"
                  disabled={isBusy}
                  onClick={handleMultiOpenLayerFusion}
                  title="将所选图片作为叠加图层导入画板进行融合与调色"
                >
                  <Stack size={13} weight="bold" aria-hidden="true" />
                  <span>图层融合</span>
                </button>
              </div>
            )}

            {isMultiImageSelection && isMultiTextSelection && (
              <span className="node-quick-action-bar__divider" aria-hidden="true" />
            )}

            {isMultiTextSelection && (
              <div className="node-quick-action-bar__group" role="group" aria-label="多文本快捷操作">
                <span className="node-quick-action-bar__count">已选 {multiTextEntries.length} 文本</span>
                <span className="node-quick-action-bar__divider" aria-hidden="true" />
                <button
                  type="button"
                  className="node-quick-action-bar__btn"
                  disabled={isBusy}
                  onClick={handleMultiMergeTexts}
                  title="按从上到下顺序将所选文本合并到一个独立 IO 节点（本地零费用）"
                >
                  <GitMerge size={13} weight="bold" aria-hidden="true" />
                  <span>合并文本</span>
                </button>
                <button
                  type="button"
                  className="node-quick-action-bar__btn"
                  data-accent="true"
                  disabled={isBusy || isExecuting}
                  onClick={handleMultiDeriveMergedAi}
                  title="将所选文本节点按 {{1}}、{{2}} 模板变量连入新的 AI 节点"
                >
                  <BracketsCurly size={13} weight="bold" aria-hidden="true" />
                  <span>模板连入 AI</span>
                </button>
              </div>
            )}

            {showSingleBar && hasImages && (
              <div className="node-quick-action-bar__group" role="group" aria-label="图片快捷操作">
                <button
                  type="button"
                  className="node-quick-action-bar__btn"
                  data-accent="true"
                  disabled={isBusy}
                  onClick={() => openSingleImageStudio('color')}
                  title="在图像工作室打开进行调色与精修"
                >
                  <SlidersHorizontal size={13} weight="bold" aria-hidden="true" />
                  <span>调色</span>
                </button>
                <button
                  type="button"
                  className="node-quick-action-bar__btn"
                  disabled={isBusy}
                  onClick={() => openSingleImageStudio('inpaint')}
                  title="在图像工作室涂抹蒙版进行局部重绘或智能消除"
                >
                  <PaintBrush size={13} weight="bold" aria-hidden="true" />
                  <span>重绘</span>
                </button>
                <button
                  type="button"
                  className="node-quick-action-bar__btn"
                  disabled={isBusy}
                  onClick={() => openSingleImageStudio('outpaint')}
                  title="在图像工作室扩展画幅进行自由扩图"
                >
                  <CornersOut size={13} weight="bold" aria-hidden="true" />
                  <span>扩图</span>
                </button>
                <span className="node-quick-action-bar__divider" aria-hidden="true" />
                <button
                  type="button"
                  className="node-quick-action-bar__btn"
                  disabled={isBusy || isExecuting}
                  onClick={() => void deriveSingleImageEnhancement('upscale')}
                  title="一键派生下游 2x 高清放大节点并运行"
                >
                  <ArrowsOutSimple size={13} weight="bold" aria-hidden="true" />
                  <span>放大</span>
                </button>
                <button
                  type="button"
                  className="node-quick-action-bar__btn"
                  disabled={isBusy || isExecuting}
                  onClick={() => void deriveSingleImageEnhancement('remove-bg')}
                  title="一键派生下游智能抠图节点并运行"
                >
                  <Scissors size={13} weight="bold" aria-hidden="true" />
                  <span>抠图</span>
                </button>
              </div>
            )}

            {showSingleBar && hasImages && (hasTexts || hasAudioOrVideo) && (
              <span className="node-quick-action-bar__divider" aria-hidden="true" />
            )}

            {showSingleBar && hasTexts && (
              <div className="node-quick-action-bar__group">
                {canExpandStoryboard && (
                  <button
                    type="button"
                    className="node-quick-action-bar__btn"
                    data-accent="true"
                    disabled={isBusy}
                    onClick={handleExpandStoryboard}
                    title={`检测到 ${storyboardShots.length} 个分镜镜头，一键展开为画布 IO → AI 生图流水线`}
                  >
                    <GitBranch size={13} weight="bold" aria-hidden="true" />
                    <span>展开分镜</span>
                  </button>
                )}
                <button
                  type="button"
                  className="node-quick-action-bar__btn"
                  disabled={isBusy}
                  onClick={handleSplitText}
                  title="将文本按段落/序号/JSON 拆分为多个独立 IO 节点"
                >
                  <ListBullets size={13} weight="bold" aria-hidden="true" />
                  <span>拆分为多节点</span>
                </button>
              </div>
            )}

            {showSingleBar && hasTexts && hasAudioOrVideo && (
              <span className="node-quick-action-bar__divider" aria-hidden="true" />
            )}

            {showSingleBar && hasAudioOrVideo && (
              <div className="node-quick-action-bar__group">
                <button
                  type="button"
                  className="node-quick-action-bar__btn"
                  data-accent={!hasTexts || undefined}
                  disabled={isBusy}
                  onClick={() => void handleTranscribeAudio()}
                  title="通过语音识别将音视频内容提取为独立文本 IO 节点"
                >
                  <Microphone size={13} weight="bold" aria-hidden="true" />
                  <span>音视频转文字</span>
                </button>
              </div>
            )}
          </GlassSurface>
        </div>
      )}

      {studioSession && (
        <Suspense fallback={null}>
          <NodeCanvasEditorModal
            src={studioSession.src}
            initialLayers={studioSession.initialLayers}
            initialStudioTab={studioSession.initialStudioTab}
            initialInpaintTaskMode={studioSession.initialInpaintTaskMode}
            nodeLabel={studioSession.nodeLabel}
            onClose={() => setStudioSession(null)}
            onSavePaint={handleSavePaint}
            onSaveAsNewNode={handleSaveAsNewNode}
            onRunAiEdit={handleRunAiEdit}
          />
        </Suspense>
      )}
    </>
  );
}
