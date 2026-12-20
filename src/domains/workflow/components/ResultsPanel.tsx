import { Warning } from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ImagePreviewModal, type PreviewImageItem } from '@/domains/workflow/components/ImagePreviewModal';
import { fileRawStore } from '@/domains/workflow/components/nodes/io/fileRawStore';
import { useWorkflowConfirm } from '@/domains/workflow/components/WorkflowConfirmDialog';
import {
  type ExecutionHistoryEntry,
  fetchExecutionHistory,
  recoverExecutionVideo,
} from '@/domains/workflow/lib/api/execution';
import {
  clearGeneratedOutputs,
  fetchGeneratedOutputs,
  type GeneratedOutputFile,
} from '@/domains/workflow/lib/api/files';
import { getNodeDef } from '@/domains/workflow/lib/constants';
import { formatDurationSeconds, getExecutionStatusLabel } from '@/domains/workflow/lib/executionFormat';
import { imageFileNameFromUrl, uploadWorkflowMediaUrl } from '@/domains/workflow/lib/ioImageFiles';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { StatusNotice } from '@/ui/FeedbackPrimitives';
import { Button } from '@/ui/FormPrimitives';
import { PanelButton } from '@/ui/PanelPrimitives';
import { backfillGenerationReferences, reuseGenerationParameters } from '../lib/generationActions';

import {
  buildReadableLogs,
  formatLogsTabLabel,
  LogsList,
  type PanelTab,
  ResultsList,
  ResultsPanelView,
  RunHistoryList,
} from './ResultsPresentation';
import type { WorkspaceDrawerMode } from './RightDrawerHeader';

interface ResultsPanelProps {
  motionState?: 'entering' | 'leaving';
  onOpenSettings?: (module: 'connection' | 'models') => void;
  onSwitchDrawerMode?: (mode: WorkspaceDrawerMode) => void;
  onOpenFullLibrary?: () => void;
  onClose?: () => void;
}

export default function ResultsPanel({
  motionState = 'entering',
  onOpenSettings,
  onSwitchDrawerMode,
  onOpenFullLibrary,
  onClose,
}: ResultsPanelProps) {
  const confirm = useWorkflowConfirm();
  const [tab, setTab] = useState<PanelTab>('results');
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [previewVideo, setPreviewVideo] = useState<string | null>(null);
  const [recoverySuccessNotice, setRecoverySuccessNotice] = useState<string | null>(null);
  const [generatedOutputs, setGeneratedOutputs] = useState<GeneratedOutputFile[]>([]);
  const [isLoadingOutputs, setIsLoadingOutputs] = useState(false);
  const [isClearingOutputs, setIsClearingOutputs] = useState(false);
  const [outputsError, setOutputsError] = useState<string | null>(null);
  const workflowId = useWorkflowStore((s) => s.workflowId);
  const nodes = useWorkflowStore((s) => s.nodes);
  const executionLogs = useWorkflowStore((s) => s.executionLogs);
  const readableExecutionLogCount = useMemo(() => buildReadableLogs(executionLogs).length, [executionLogs]);
  const lastExecutionStatus = useWorkflowStore((s) => s.lastExecutionStatus);
  const lastExecutionRunId = useWorkflowStore((s) => s.lastExecutionRunId);
  const lastExecutionTime = useWorkflowStore((s) => s.lastExecutionTime);
  const isExecuting = useWorkflowStore((s) => s.isExecuting);
  const workflowWarningMessage = useWorkflowStore((s) => s.workflowWarningMessage);
  const nodeWarnings = useWorkflowStore((s) => s.nodeWarnings);
  const clearExecutionLogs = useWorkflowStore((s) => s.clearExecutionLogs);
  const selectNode = useWorkflowStore((s) => s.selectNode);
  const lastExecutionError = useWorkflowStore((s) => s.lastExecutionError);
  const onNodesChange = useWorkflowStore((s) => s.onNodesChange);
  const isServerRuntime = false;

  const refreshGeneratedOutputs = useCallback(async () => {
    setIsLoadingOutputs(true);
    const result = await fetchGeneratedOutputs();
    setIsLoadingOutputs(false);
    if (result.success) {
      setGeneratedOutputs(result.data || []);
      setOutputsError(null);
      return;
    }
    setOutputsError(result.error || '读取生成文件失败');
  }, []);

  useEffect(() => {
    if (isExecuting) return;
    void refreshGeneratedOutputs();
  }, [isExecuting, lastExecutionStatus, lastExecutionRunId, lastExecutionTime, refreshGeneratedOutputs]);

  useEffect(() => {
    if (!isExecuting) return;
    void refreshGeneratedOutputs();
    const timer = window.setInterval(() => {
      void refreshGeneratedOutputs();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [isExecuting, refreshGeneratedOutputs]);

  const handleClearGeneratedOutputs = useCallback(async () => {
    const confirmed = await confirm({
      title: '清空历史输出？',
      message: '此操作会直接删除后端当前保留的临时输出文件，且无法撤回。',
      confirmText: '清空',
      cancelText: '取消',
      tone: 'danger',
    });
    if (!confirmed) return;

    setIsClearingOutputs(true);
    const result = await clearGeneratedOutputs();
    setIsClearingOutputs(false);

    if (!result.success) {
      setOutputsError(result.error || '清除服务器输出失败');
      return;
    }

    await refreshGeneratedOutputs();
  }, [confirm, refreshGeneratedOutputs]);

  const warningItems = useMemo(() => {
    return nodes
      .filter((node) => nodeWarnings[node.id])
      .map((node) => {
        const def = getNodeDef(node.type || '');
        return {
          id: node.id,
          label: def?.label || node.type || node.id,
          warning: nodeWarnings[node.id],
        };
      });
  }, [nodeWarnings, nodes]);

  const imageGallery = useMemo<PreviewImageItem[]>(() => {
    return generatedOutputs
      .filter((file) => file.type === 'image')
      .map((file) => ({
        src: file.url,
        thumbnailSrc: file.thumbnailUrl,
        name: file.name,
      }));
  }, [generatedOutputs]);
  const previewImageIndex = previewImage ? imageGallery.findIndex((item) => item.src === previewImage) : -1;

  const handleBackfillVideoToCanvas = useCallback((videoUrl: string, fileName?: string) => {
    const state = useWorkflowStore.getState();
    const nodeCount = state.nodes.length;
    const position = {
      x: 80 + (nodeCount % 6) * 34,
      y: 80 + Math.floor(nodeCount / 6) * 34,
    };
    const fileId = fileRawStore.reserveId();
    const resolvedName = fileName || imageFileNameFromUrl(videoUrl, 'video/mp4');
    const nodeId = state.addNode('io', position, {
      text: '',
      content: [videoUrl],
      _fileIds: [fileId],
      _fileKinds: ['video'],
      _fileNames: [resolvedName],
      _fileOrder: [fileId],
      _thumbnails: {},
    });
    state.onNodesChange([
      ...state.nodes
        .filter((node) => node.selected && node.id !== nodeId)
        .map(({ id }) => ({ type: 'select' as const, id, selected: false })),
      { type: 'select', id: nodeId, selected: true },
    ]);
    state.selectNode(nodeId);
    setPreviewVideo(null);
  }, []);

  const handleVideoRecovered = useCallback(
    (outputUrl: string, nodeId?: string) => {
      void refreshGeneratedOutputs();
      window.dispatchEvent(new Event('workflow:assets-updated'));
      if (nodeId) {
        const state = useWorkflowStore.getState();
        if (state.nodes.some((node) => node.id === nodeId)) {
          useWorkflowStore.setState({
            nodeOutputs: {
              ...state.nodeOutputs,
              [nodeId]: { result: outputUrl },
            },
            nodeExecStatus: {
              ...state.nodeExecStatus,
              [nodeId]: 'success',
            },
          });
        }
      }
      setRecoverySuccessNotice('视频已成功取回并保存到输出目录，可切换到「结果」标签查看或回填画布。');
    },
    [refreshGeneratedOutputs],
  );

  const handleBackfillImageToCanvas = useCallback(
    async (image: PreviewImageItem) => {
      const { activeDocumentId } = useWorkflowStore.getState();
      let url: string;
      try {
        url = await uploadWorkflowMediaUrl(image.src, image.name);
      } catch (error) {
        setOutputsError(error instanceof Error ? error.message : '无法回填图片。');
        return;
      }

      const state = useWorkflowStore.getState();
      if (state.activeDocumentId !== activeDocumentId) {
        setOutputsError('工作流已切换，请重新回填。');
        return;
      }
      const nodeCount = state.nodes.length;
      const position = {
        x: 80 + (nodeCount % 6) * 34,
        y: 80 + Math.floor(nodeCount / 6) * 34,
      };
      const fileId = fileRawStore.reserveId();
      const nodeId = state.addNode('io', position, {
        text: '',
        content: [url],
        _fileIds: [fileId],
        _fileKinds: ['image'],
        _fileOrder: [fileId],
        _fileNames: [image.name || imageFileNameFromUrl(url)],
      });
      selectNode(nodeId);
      setOutputsError(null);
      setPreviewImage(null);
    },
    [selectNode],
  );

  return (
    <ResultsPanelView
      motionState={motionState}
      tab={tab}
      onTabChange={setTab}
      status={getExecutionStatusLabel(isExecuting, lastExecutionStatus)}
      duration={formatDurationSeconds(lastExecutionTime) || '暂无记录'}
      tone={isExecuting ? 'accent' : lastExecutionStatus === 'error' ? 'danger' : 'neutral'}
      logsLabel={formatLogsTabLabel(readableExecutionLogCount, executionLogs.length)}
      onSwitchDrawerMode={onSwitchDrawerMode}
      onOpenFullLibrary={onOpenFullLibrary}
      onClose={onClose}
    >
      {isServerRuntime && tab === 'results' && generatedOutputs.length > 0 ? (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 'var(--ui-space-3)' }}>
          <PanelButton
            onClick={() => {
              void handleClearGeneratedOutputs();
            }}
            disabled={isClearingOutputs}
          >
            {isClearingOutputs ? '清除中...' : '清空服务器结果'}
          </PanelButton>
        </div>
      ) : null}

      <div className="workflow-panel__body workflow-results__body">
        {lastExecutionError && !workflowWarningMessage && (
          <StatusNotice tone="warning" className="workflow-results__banner ui-status-notice--compact" role="alert">
            <Warning size={14} />
            <div className="flex flex-1 flex-col gap-1">
              <span>{lastExecutionError}</span>
              <button
                type="button"
                className="self-start text-xs underline"
                onClick={() => {
                  window.dispatchEvent(
                    new CustomEvent('workflow:arc-prompt', {
                      detail: {
                        prompt: `当前工作流执行报错：「${lastExecutionError}」。请结合当前画布配置帮我诊断原因，并给出可直接应用的修复方案。`,
                        autoSend: true,
                      },
                    }),
                  );
                }}
              >
                让弧光诊断并修复
              </button>
            </div>
          </StatusNotice>
        )}
        {workflowWarningMessage && (
          <StatusNotice tone="warning" className="workflow-results__banner ui-status-notice--compact" role="alert">
            <Warning size={14} />
            <span>{workflowWarningMessage}</span>
          </StatusNotice>
        )}

        {warningItems.length > 0 && (
          <div className="ui-panel-card workflow-results__warning-list">
            <div className="workflow-results__section-title">启动前校验</div>
            {warningItems.map((item) => (
              <div key={item.id} className="workflow-results__warning-item">
                <span>{item.label}</span>
                <span>{item.warning}</span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="underline"
                    onClick={() => {
                      onNodesChange(
                        nodes.map((node) => ({
                          id: node.id,
                          type: 'select',
                          selected: node.id === item.id,
                        })),
                      );
                      selectNode(item.id);
                      window.dispatchEvent(new CustomEvent('workflow:focus-node', { detail: { nodeId: item.id } }));
                    }}
                  >
                    选择节点
                  </button>
                  {onOpenSettings && (item.warning.includes('API Key') || item.warning.includes('连接')) && (
                    <button type="button" className="underline" onClick={() => onOpenSettings('connection')}>
                      配置连接
                    </button>
                  )}
                  {onOpenSettings && item.warning.includes('模型') && (
                    <button type="button" className="underline" onClick={() => onOpenSettings('models')}>
                      管理项目模型
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {recoverySuccessNotice && (
          <StatusNotice tone="success" className="workflow-results__banner">
            <span className="flex-1">{recoverySuccessNotice}</span>
            <button
              type="button"
              className="underline"
              onClick={() => {
                setTab('results');
                setRecoverySuccessNotice(null);
              }}
            >
              查看结果
            </button>
          </StatusNotice>
        )}

        {tab === 'history' ? (
          <RunHistory
            key={workflowId}
            workflowId={workflowId}
            isExecuting={isExecuting}
            onRecovered={handleVideoRecovered}
          />
        ) : tab === 'results' ? (
          <ResultsList
            files={generatedOutputs}
            isLoading={isLoadingOutputs}
            error={outputsError}
            onPreviewImage={setPreviewImage}
            onPreviewVideo={setPreviewVideo}
            onBackfillVideo={handleBackfillVideoToCanvas}
            onReuseParameters={reuseGenerationParameters}
            onBackfillReferences={backfillGenerationReferences}
          />
        ) : (
          <LogsList logs={executionLogs} onClear={clearExecutionLogs} />
        )}
      </div>

      {previewVideo && (
        <ImagePreviewModal
          src=""
          videoSrc={previewVideo}
          title="视频预览"
          onClose={() => setPreviewVideo(null)}
          renderVideoActions={() => (
            <Button
              small
              variant="secondary"
              className="ui-foreground-surface"
              onClick={() => handleBackfillVideoToCanvas(previewVideo)}
            >
              回填到画布
            </Button>
          )}
        />
      )}

      {previewImage && (
        <ImagePreviewModal
          src={previewImage}
          images={previewImageIndex >= 0 ? imageGallery : [{ src: previewImage }]}
          initialIndex={Math.max(0, previewImageIndex)}
          onClose={() => setPreviewImage(null)}
          renderActions={(activeImage) => (
            <>
              <Button
                small
                variant="secondary"
                className="ui-foreground-surface"
                onClick={() => {
                  void useWorkflowStore.getState().setWorkflowCover(activeImage.src);
                }}
              >
                设为封面
              </Button>
              <Button
                small
                variant="secondary"
                className="ui-foreground-surface"
                onClick={() => {
                  void handleBackfillImageToCanvas(activeImage);
                }}
              >
                回填到画布
              </Button>
            </>
          )}
        />
      )}
    </ResultsPanelView>
  );
}

function RunHistory({
  workflowId,
  isExecuting,
  onRecovered,
}: {
  workflowId: string;
  isExecuting: boolean;
  onRecovered: (outputUrl: string, nodeId?: string) => void;
}) {
  const [entries, setEntries] = useState<ExecutionHistoryEntry[] | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [recovering, setRecovering] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState('');

  async function recover(runId: string, recoveryId: string) {
    setRecovering(recoveryId);
    setRecoveryError('');
    try {
      const matchedEntry = entries?.find((item) => item.runId === runId);
      const matchedTask = matchedEntry?.recoverableVideos?.find((item) => item.id === recoveryId);
      const result = await recoverExecutionVideo(runId, recoveryId);
      if (result.success) {
        setRefresh((value) => value + 1);
        if (result.data?.output) onRecovered(result.data.output, matchedTask?.nodeId);
      } else {
        setRecoveryError(result.error || '视频取回失败。');
      }
    } finally {
      setRecovering(null);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void fetchExecutionHistory(workflowId, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.success) {
        setEntries(result.data || []);
        setError('');
      } else {
        setError(result.error || '无法读取运行历史。');
      }
    });
    return () => controller.abort();
  }, [workflowId, isExecuting, refresh]);

  return (
    <RunHistoryList
      entries={entries}
      error={error}
      recoveryError={recoveryError}
      recovering={recovering}
      onRefresh={() => setRefresh((value) => value + 1)}
      onRecover={recover}
    />
  );
}
