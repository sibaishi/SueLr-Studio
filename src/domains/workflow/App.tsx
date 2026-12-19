import { Cube } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from '@/app/bootstrap/ErrorBoundary';
import AgentPanel from '@/domains/agent/AgentPanel';
import AiStylePanel from '@/domains/workflow/components/AiStylePanel';
import AssetLibraryModal from '@/domains/workflow/components/AssetLibraryModal';
import FloatingToolbar from '@/domains/workflow/components/FloatingToolbar';
import FlowCanvas from '@/domains/workflow/components/FlowCanvas';
import IoStylePanel from '@/domains/workflow/components/IoStylePanel';
import ResultsPanel from '@/domains/workflow/components/ResultsPanel';
import StatusBar from '@/domains/workflow/components/StatusBar';
import Toolbar from '@/domains/workflow/components/Toolbar';
import { useWorkflowConfirm, WorkflowConfirmProvider } from '@/domains/workflow/components/WorkflowConfirmDialog';
import WorkflowExportModal from '@/domains/workflow/components/WorkflowExportModal';
import WorkflowImportReportModal, {
  WorkflowIssueDialog,
} from '@/domains/workflow/components/WorkflowImportReportModal';
import WorkflowLibraryModal from '@/domains/workflow/components/WorkflowLibraryModal';
import { STYLE_PANEL_MIN_HEIGHT, StylePanelWindowContext } from '@/domains/workflow/components/WorkflowStylePanelShell';
import { useWorkflowHistory } from '@/domains/workflow/hooks/useWorkflowHistory';
import { useWorkflowImport } from '@/domains/workflow/hooks/useWorkflowImport';
import { useWorkflowPageCommands } from '@/domains/workflow/hooks/useWorkflowPageCommands';
import { captureAgentCanvasContext } from '@/domains/workflow/lib/agentCanvasContext';
import { applyAgentCanvasPlan } from '@/domains/workflow/lib/agentCanvasPlan';
import { deleteWorkflow, duplicateWorkflow, fetchWorkflow, updateWorkflow } from '@/domains/workflow/lib/api';
import { resolveWorkflowShortcutAction } from '@/domains/workflow/lib/hotkeys';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { useWorkflowPageStore } from '@/domains/workflow/lib/store/selectors';
import type { ThemeMode } from '@/shared/types';
import { useFloatingWindow } from '@/ui/useFloatingWindow';
import { isWorkflowModalOpen } from './components/workflowModalIsolation';

const NODE_PANEL_FLOAT_MIN_WIDTH = 420;
const NODE_PANEL_FLOAT_MIN_INITIAL_HEIGHT = 280;
const NODE_PANEL_FLOAT_GROWTH = 96;
const NODE_PANEL_FLOAT_CANVAS_INSET = 24;

interface WorkflowPageProps {
  onOpenStudioSettings?: (module?: 'connection' | 'models') => void;
  onToggleTheme?: () => void;
  themeMode: ThemeMode;
}

export default function WorkflowPage({ onOpenStudioSettings, onToggleTheme, themeMode }: WorkflowPageProps) {
  return (
    <WorkflowConfirmProvider>
      <WorkflowPageContent
        onOpenStudioSettings={onOpenStudioSettings}
        onToggleTheme={onToggleTheme}
        themeMode={themeMode}
      />
    </WorkflowConfirmProvider>
  );
}

function WorkflowPageContent({ onOpenStudioSettings, onToggleTheme, themeMode }: WorkflowPageProps) {
  const confirm = useWorkflowConfirm();
  const store = useWorkflowPageStore();
  const [rightPanel, setRightPanel] = useState<'results' | 'agent' | null>(null);
  const rightPanelCollapsed = rightPanel === null;
  const resultsOpen = rightPanel === 'results';
  const availableModels = useWorkflowStore((state) => state.availableModels);
  const [agentFloating, setAgentFloating] = useState(false);
  const [floatingAgentOpen, setFloatingAgentOpen] = useState(false);
  const agentOpen = agentFloating ? floatingAgentOpen : rightPanel === 'agent';
  const flowArea = useRef<HTMLDivElement>(null);
  const nodePanelWindow = useFloatingWindow({
    minWidth: NODE_PANEL_FLOAT_MIN_WIDTH,
    minHeight: STYLE_PANEL_MIN_HEIGHT,
  });
  const [nodePanelFloating, setNodePanelFloating] = useState(false);

  function toggleNodePanelMode() {
    if (nodePanelFloating) {
      setNodePanelFloating(false);
      return;
    }

    const canvas = flowArea.current?.getBoundingClientRect();
    const docked = nodePanelWindow.panel.current?.getBoundingClientRect();
    if (!canvas || !docked) return;

    const canvasPadding = NODE_PANEL_FLOAT_CANVAS_INSET * 2;
    const width = Math.max(
      NODE_PANEL_FLOAT_MIN_WIDTH,
      Math.min(docked.width + NODE_PANEL_FLOAT_GROWTH, canvas.width - canvasPadding),
    );
    const height = Math.max(
      STYLE_PANEL_MIN_HEIGHT,
      Math.min(
        Math.max(NODE_PANEL_FLOAT_MIN_INITIAL_HEIGHT, docked.height + NODE_PANEL_FLOAT_GROWTH),
        canvas.height - canvasPadding,
      ),
    );
    nodePanelWindow.place({
      x: canvas.left + (canvas.width - width) / 2,
      y: canvas.top + (canvas.height - height) / 2,
      width,
      height,
    });
    setNodePanelFloating(true);
  }

  function toggleAgentMode() {
    if (agentFloating) {
      setAgentFloating(false);
      setFloatingAgentOpen(false);
      setRightPanel('agent');
    } else {
      setAgentFloating(true);
      setFloatingAgentOpen(true);
      setRightPanel(null);
    }
  }
  const [lastOpenPanel, setLastOpenPanel] = useState<typeof rightPanel>(null);
  const visiblePanel = rightPanel ?? lastOpenPanel;
  const panelMotion = rightPanel ? 'entering' : 'leaving';
  const assetPositionRef = useRef({ x: 300, y: 200 });
  const [assetLibraryOpen, setAssetLibraryOpen] = useState(false);
  const handleCloseAssets = useCallback(() => setAssetLibraryOpen(false), []);
  const [workflowLibraryOpen, setWorkflowLibraryOpen] = useState(false);
  const [workflowLibraryBusy, setWorkflowLibraryBusy] = useState(false);
  const [workflowErrorMessage, setWorkflowErrorMessage] = useState<string | null>(null);
  const lastClosedSourceWorkflowIdRef = useRef<string | undefined>(undefined);
  const handleCloseDocumentRef = useRef<(documentId: string) => void>(() => {});
  const handleSelectWorkflowRef = useRef<(workflowId: string) => Promise<void>>(async () => {});
  const { canUndo, canRedo, handleUndo, handleRedo, resetHistory } = useWorkflowHistory(store);

  useEffect(() => {
    void useWorkflowStore.getState().initializeWorkflowPersistence();
  }, []);

  useEffect(() => {
    void useWorkflowStore.getState().fetchModels();
  }, []);

  useEffect(() => {
    void useWorkflowStore.getState().restoreExecutionRun();
  }, []);

  useEffect(() => {
    if (!store.currentRunId) return;

    const timer = window.setInterval(() => {
      void useWorkflowStore.getState().syncExecutionRunStatus();
    }, 3000);

    return () => window.clearInterval(timer);
  }, [store.currentRunId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      useWorkflowStore.getState().persistLocalDraft();
    }, 300);
    const flush = () => {
      useWorkflowStore.getState().persistLocalDraft();
    };
    window.addEventListener('beforeunload', flush);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('beforeunload', flush);
    };
  }, [store.workflowId, store.workflowName, store.nodes, store.edges]);

  const workflowWarningMessage = useWorkflowStore((state) => state.workflowWarningMessage);
  const nodeWarnings = useWorkflowStore((state) => state.nodeWarnings);
  useEffect(() => {
    if (workflowWarningMessage || store.isExecuting) {
      setRightPanel((panel) => panel ?? 'results');
    }
  }, [nodeWarnings, workflowWarningMessage, store.isExecuting]);

  useEffect(() => {
    if (rightPanel) {
      setLastOpenPanel(rightPanel);
      return;
    }

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setLastOpenPanel(null);
      return;
    }

    const timer = window.setTimeout(() => setLastOpenPanel(null), 250);
    return () => window.clearTimeout(timer);
  }, [rightPanel]);

  const {
    importInputRef,
    importReport,
    importReportFileName,
    importErrorMessage,
    handleImportClick,
    handleImportWorkflow,
    setImportReport,
    setImportErrorMessage,
  } = useWorkflowImport({
    store,
    resetHistory,
    clearWorkflowError: () => setWorkflowErrorMessage(null),
  });
  const {
    handleViewportCenterChange,
    handleSave,
    handleExecute,
    handleCreateSelectedNodeGroup,
    handleCancelExecution,
    handleNewWorkflow,
    handleSelectWorkflow,
    handleDuplicateWorkflow,
    handleDeleteWorkflow,
    handleExportWorkflow,
    exportRequest,
    exportBusy,
    exportError,
    closeExport,
    downloadExport,
  } = useWorkflowPageCommands({
    store,
    resetHistory,
    setWorkflowErrorMessage,
    confirm,
  });
  const handleCanvasCenterChange = useCallback(
    (position: { x: number; y: number }) => {
      assetPositionRef.current = position;
      handleViewportCenterChange(position);
    },
    [handleViewportCenterChange],
  );
  handleSelectWorkflowRef.current = handleSelectWorkflow;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isWorkflowModalOpen()) return;
      const target = event.target as HTMLElement | null;
      const tagName = target?.tagName;
      if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || target?.isContentEditable) return;

      const hasPrimaryModifier = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      // Ctrl/Cmd+B: toggle disable for selected nodes
      if (hasPrimaryModifier && !event.shiftKey && !event.altKey && key === 'b') {
        event.preventDefault();
        const state = useWorkflowStore.getState();
        const selectedIds = state.nodes.filter((n) => n.selected).map((n) => n.id);
        if (selectedIds.length > 0) state.toggleNodesDisabled(selectedIds);
        return;
      }

      // Ctrl/Cmd+P: toggle right panel
      if (hasPrimaryModifier && !event.shiftKey && !event.altKey && key === 'p') {
        event.preventDefault();
        setRightPanel((panel) => (panel === 'results' ? null : panel === null ? 'results' : panel));
        return;
      }

      // Ctrl/Cmd+S: force save
      if (hasPrimaryModifier && !event.shiftKey && !event.altKey && key === 's') {
        event.preventDefault();
        void handleSave();
        return;
      }

      // Electron-only tab/document shortcuts
      if (window.electronAPI) {
        // Ctrl/Cmd+W: close current document tab
        if (hasPrimaryModifier && !event.shiftKey && !event.altKey && key === 'w') {
          event.preventDefault();
          const state = useWorkflowStore.getState();
          if (state.documents.length > 1) {
            const activeDoc = state.documents.find((d) => d.documentId === state.activeDocumentId);
            if (activeDoc?.sourceWorkflowId) {
              lastClosedSourceWorkflowIdRef.current = activeDoc.sourceWorkflowId;
            }
            void handleCloseDocumentRef.current(state.activeDocumentId);
          }
          return;
        }

        // Ctrl/Cmd+Shift+T: reopen last closed document
        if (hasPrimaryModifier && event.shiftKey && !event.altKey && key === 't') {
          event.preventDefault();
          const sourceId = lastClosedSourceWorkflowIdRef.current;
          if (sourceId) {
            lastClosedSourceWorkflowIdRef.current = undefined;
            void handleSelectWorkflowRef.current(sourceId);
          }
          return;
        }

        // Ctrl/Cmd+Tab: next document tab
        if (hasPrimaryModifier && !event.shiftKey && !event.altKey && event.key === 'Tab') {
          event.preventDefault();
          const state = useWorkflowStore.getState();
          const idx = state.documents.findIndex((d) => d.documentId === state.activeDocumentId);
          if (idx >= 0) {
            const nextIdx = (idx + 1) % state.documents.length;
            state.setActiveWorkflowDocument(state.documents[nextIdx].documentId);
          }
          return;
        }

        // Ctrl/Cmd+Shift+Tab: previous document tab
        if (hasPrimaryModifier && event.shiftKey && !event.altKey && event.key === 'Tab') {
          event.preventDefault();
          const state = useWorkflowStore.getState();
          const idx = state.documents.findIndex((d) => d.documentId === state.activeDocumentId);
          if (idx >= 0) {
            const prevIdx = (idx - 1 + state.documents.length) % state.documents.length;
            state.setActiveWorkflowDocument(state.documents[prevIdx].documentId);
          }
          return;
        }
      }

      const action = resolveWorkflowShortcutAction(event);
      if (!action) return;

      event.preventDefault();

      if (action === 'group') {
        handleCreateSelectedNodeGroup();
        return;
      }

      if (action === 'run') {
        void handleExecute();
        return;
      }

      if (action === 'undo') {
        handleUndo();
        return;
      }

      if (action === 'redo') {
        handleRedo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleCreateSelectedNodeGroup, handleExecute, handleRedo, handleSave, handleUndo]);

  const handleOpenNodeCatalog = useCallback(() => {
    window.dispatchEvent(new Event('workflow:open-node-catalog'));
  }, []);

  const handleCloseDocument = useCallback(
    (documentId: string) => {
      void (async () => {
        const target = useWorkflowStore.getState().documents.find((document) => document.documentId === documentId);
        if (target?.hasUnsavedChanges) {
          const shouldSave = await confirm({
            title: '关闭前保存修改？',
            message: '这个标签页有未保存修改。可以先保存再关闭，或继续选择是否放弃修改。',
            confirmText: '先保存',
            cancelText: '继续关闭',
          });
          if (shouldSave) {
            if (target.documentId !== useWorkflowStore.getState().activeDocumentId) {
              useWorkflowStore.getState().setActiveWorkflowDocument(target.documentId);
            }
            const saved = await useWorkflowStore.getState().saveWorkflow();
            if (!saved) return;
            await useWorkflowStore.getState().closeWorkflowDocument(target.documentId, { discardUnsaved: true });
            return;
          }
          const discard = await confirm({
            title: '放弃未保存修改？',
            message: '关闭后，这个标签页里的未保存修改会被丢弃。',
            confirmText: '放弃并关闭',
            cancelText: '返回编辑',
            tone: 'danger',
          });
          if (!discard) return;
          await useWorkflowStore.getState().closeWorkflowDocument(documentId, { discardUnsaved: true });
          return;
        }
        await useWorkflowStore.getState().closeWorkflowDocument(documentId);
      })();
    },
    [confirm],
  );
  handleCloseDocumentRef.current = handleCloseDocument;

  const handleLibraryOpenWorkflow = useCallback(
    (workflowId: string) => {
      void (async () => {
        await handleSelectWorkflow(workflowId);
        setWorkflowLibraryOpen(false);
      })();
    },
    [handleSelectWorkflow],
  );

  const handleLibraryRenameWorkflow = useCallback(async (workflowId: string, name: string) => {
    setWorkflowLibraryBusy(true);
    try {
      const workflowResult = await fetchWorkflow(workflowId);
      if (!workflowResult.success || !workflowResult.data) return false;
      const updateResult = await updateWorkflow(workflowId, { ...workflowResult.data, name });
      if (!updateResult.success) return false;

      await useWorkflowStore.getState().fetchWorkflowList();
      const state = useWorkflowStore.getState();
      const openedDocument = state.documents.find((document) => document.sourceWorkflowId === workflowId);
      if (openedDocument) {
        const documents = state.documents.map((document) =>
          document.documentId === openedDocument.documentId ? { ...document, name } : document,
        );
        useWorkflowStore.setState({
          documents,
          ...(state.activeDocumentId === openedDocument.documentId ? { workflowName: name } : {}),
        });
      }
      setWorkflowErrorMessage(null);
      return true;
    } finally {
      setWorkflowLibraryBusy(false);
    }
  }, []);

  const handleLibraryDeleteWorkflow = useCallback(async (workflowId: string) => {
    setWorkflowLibraryBusy(true);
    try {
      const result = await deleteWorkflow(workflowId);
      if (!result.success) return false;
      const workflowStore = useWorkflowStore.getState();
      const openedDocument = workflowStore.documents.find((document) => document.sourceWorkflowId === workflowId);
      if (openedDocument) {
        await workflowStore.closeWorkflowDocument(openedDocument.documentId, { discardUnsaved: true });
      }
      await useWorkflowStore.getState().fetchWorkflowList();
      setWorkflowErrorMessage(null);
      return true;
    } finally {
      setWorkflowLibraryBusy(false);
    }
  }, []);

  const handleLibraryDuplicateWorkflow = useCallback(async (workflowId: string) => {
    setWorkflowLibraryBusy(true);
    try {
      const result = await duplicateWorkflow(workflowId);
      if (!result.success) return false;
      await useWorkflowStore.getState().fetchWorkflowList();
      setWorkflowErrorMessage(null);
      return true;
    } finally {
      setWorkflowLibraryBusy(false);
    }
  }, []);

  return (
    <div
      className="workflow-page flex h-full w-full min-w-0 flex-col overflow-hidden"
      data-right-panel={rightPanelCollapsed ? 'closed' : 'open'}
      data-testid="workflow-page"
    >
      <div className="workflow-canvas-surface relative min-h-0 min-w-0 flex-1 overflow-hidden">
        <Toolbar
          workflowName={store.workflowName}
          workflows={store.workflowList}
          onWorkflowNameSave={store.setWorkflowName}
          onOpenWorkflowLibrary={() => setWorkflowLibraryOpen(true)}
          onExecute={handleExecute}
          onCancelExecution={handleCancelExecution}
          rightPanelCollapsed={rightPanelCollapsed}
          isExecuting={store.isExecuting}
        />
        <div
          ref={flowArea}
          className={`workflow-flow-area ${rightPanelCollapsed ? '' : 'workflow-flow-area--with-results'}`}
        >
          <FlowCanvas onViewportCenterChange={handleCanvasCenterChange} />
        </div>
        {!store.isHydratingWorkflow && store.nodes.length === 0 && <EmptyCanvasHint />}
        <FloatingToolbar
          onAddNode={handleOpenNodeCatalog}
          onOpenAssetLibrary={() => setAssetLibraryOpen(true)}
          onOpenSettings={onOpenStudioSettings}
          onToggleTheme={onToggleTheme}
          themeMode={themeMode}
          onToggleRightPanel={() => setRightPanel(resultsOpen ? null : 'results')}
          rightPanelCollapsed={!resultsOpen}
          onToggleAgent={() => {
            if (agentFloating) setFloatingAgentOpen(!floatingAgentOpen);
            else setRightPanel(agentOpen ? null : 'agent');
          }}
          agentOpen={agentOpen}
          onToggleSnapToGrid={() => store.setSnapToGridEnabled(!store.snapToGridEnabled)}
          snapToGridEnabled={store.snapToGridEnabled}
          onAutoArrange={store.autoArrangeWorkflow}
        />

        {visiblePanel === 'results' && (
          <ErrorBoundary>
            <ResultsPanel motionState={panelMotion} onOpenSettings={onOpenStudioSettings} />
          </ErrorBoundary>
        )}

        <ErrorBoundary>
          <AgentPanel
            captureCanvas={captureAgentCanvasContext}
            applyCanvasPlan={applyAgentCanvasPlan}
            runCanvas={handleExecute}
            hidden={agentFloating ? !floatingAgentOpen : visiblePanel !== 'agent'}
            motionState={agentFloating ? 'entering' : panelMotion}
            floating={agentFloating}
            onToggleMode={toggleAgentMode}
            onClose={() => setFloatingAgentOpen(false)}
            models={{
              chat: availableModels.chat,
              image: availableModels.image,
              video: availableModels.video,
            }}
          />
        </ErrorBoundary>

        <StatusBar
          documents={store.documents}
          activeDocumentId={store.activeDocumentId}
          onSelectDocument={store.setActiveWorkflowDocument}
          onCloseDocument={handleCloseDocument}
          onNewWorkflow={handleNewWorkflow}
          onDuplicateWorkflow={handleDuplicateWorkflow}
          onDeleteWorkflow={handleDeleteWorkflow}
          onImportWorkflow={handleImportClick}
          onExportWorkflow={handleExportWorkflow}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={canUndo}
          canRedo={canRedo}
          onSave={handleSave}
          isSavingWorkflow={store.isSavingWorkflow}
          hasUnsavedChanges={store.hasUnsavedChanges}
        />

        <StylePanelWindowContext.Provider
          value={{
            floating: nodePanelFloating,
            bounds: nodePanelWindow.bounds,
            panelRef: nodePanelWindow.panel,
            begin: nodePanelWindow.begin,
            move: nodePanelWindow.move,
            end: nodePanelWindow.end,
            onToggle: toggleNodePanelMode,
          }}
        >
          <AiStylePanel />
          <IoStylePanel />
        </StylePanelWindowContext.Provider>
      </div>

      {importErrorMessage && (
        <WorkflowIssueDialog
          title="导入没有完成"
          message={importErrorMessage}
          onClose={() => setImportErrorMessage(null)}
        />
      )}

      {workflowErrorMessage && (
        <WorkflowIssueDialog
          title="操作没有完成"
          message={workflowErrorMessage}
          onClose={() => setWorkflowErrorMessage(null)}
        />
      )}

      {exportRequest && (
        <WorkflowExportModal
          references={exportRequest.references}
          busy={exportBusy}
          error={exportError}
          onClose={closeExport}
          onDownload={(withMedia) => void downloadExport(withMedia)}
        />
      )}

      {importReport && (
        <WorkflowImportReportModal
          fileName={importReportFileName}
          report={importReport}
          onClose={() => setImportReport(null)}
        />
      )}

      {assetLibraryOpen && (
        <ErrorBoundary>
          <AssetLibraryModal position={assetPositionRef.current} onClose={handleCloseAssets} />
        </ErrorBoundary>
      )}

      {workflowLibraryOpen && (
        <ErrorBoundary>
          <WorkflowLibraryModal
            workflows={store.workflowList}
            activeWorkflowId={store.workflowId}
            openDocumentWorkflowIds={store.documents
              .map((document) => document.sourceWorkflowId)
              .filter((workflowId): workflowId is string => Boolean(workflowId))}
            isBusy={workflowLibraryBusy}
            onClose={() => setWorkflowLibraryOpen(false)}
            onOpenWorkflow={handleLibraryOpenWorkflow}
            onRenameWorkflow={handleLibraryRenameWorkflow}
            onDeleteWorkflow={handleLibraryDeleteWorkflow}
            onDuplicateWorkflow={handleLibraryDuplicateWorkflow}
          />
        </ErrorBoundary>
      )}

      <input
        ref={importInputRef}
        data-testid="workflow-import-file"
        type="file"
        accept=".json,.zip,application/json,application/zip"
        className="hidden"
        onChange={handleImportWorkflow}
      />
    </div>
  );
}

function EmptyCanvasHint() {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
      <div className="workflow-empty-state" data-testid="workflow-empty-canvas">
        <div className="workflow-empty-state__icon">
          <Cube size={28} />
        </div>
        <div className="workflow-empty-state__title">从这里开始搭建你的工作流</div>
        <div className="workflow-empty-state__body">
          点击左侧“+”按钮或双击画布空白处添加 IO / AI 节点，再用连线把创作步骤串起来。
        </div>
      </div>
    </div>
  );
}
