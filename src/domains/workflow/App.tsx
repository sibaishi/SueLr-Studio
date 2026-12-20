import { Cube } from '@phosphor-icons/react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from '@/app/bootstrap/ErrorBoundary';
import AiStylePanel from '@/domains/workflow/components/AiStylePanel';
import FloatingToolbar from '@/domains/workflow/components/FloatingToolbar';
import FlowCanvas from '@/domains/workflow/components/FlowCanvas';
import type { PendingGhostPlan } from '@/domains/workflow/components/GhostPlanOverlay';
import IoStylePanel from '@/domains/workflow/components/IoStylePanel';
import { fileRawStore } from '@/domains/workflow/components/nodes/io/fileRawStore';
import StatusBar from '@/domains/workflow/components/StatusBar';
import Toolbar from '@/domains/workflow/components/Toolbar';
import { useWorkflowConfirm, WorkflowConfirmProvider } from '@/domains/workflow/components/WorkflowConfirmDialog';
import { STYLE_PANEL_MIN_HEIGHT, StylePanelWindowContext } from '@/domains/workflow/components/WorkflowStylePanelShell';
import { useWorkflowHistory } from '@/domains/workflow/hooks/useWorkflowHistory';
import { useWorkflowImport } from '@/domains/workflow/hooks/useWorkflowImport';
import { useWorkflowPageCommands } from '@/domains/workflow/hooks/useWorkflowPageCommands';
import { captureAgentCanvasContext } from '@/domains/workflow/lib/agentCanvasContext';
import { applyAgentCanvasPlan } from '@/domains/workflow/lib/agentCanvasPlan';
import { deleteWorkflow, duplicateWorkflow, fetchWorkflow, updateWorkflow } from '@/domains/workflow/lib/api';
import type { LibraryAsset } from '@/domains/workflow/lib/api/assets';
import {
  type CanvasArrangePreferences,
  type CanvasArrangeScope,
  type CanvasLayoutMode,
  loadCanvasArrangePreferences,
  type NodeAlignAction,
  saveCanvasArrangePreferences,
} from '@/domains/workflow/lib/canvasLayout';
import { resolveWorkflowShortcutAction } from '@/domains/workflow/lib/hotkeys';
import { buildIoFilePatch } from '@/domains/workflow/lib/ioNodeFiles';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { useWorkflowPageStore } from '@/domains/workflow/lib/store/selectors';
import type { ThemeMode } from '@/shared/types';
import { useFloatingWindow } from '@/ui/useFloatingWindow';
import { buildDefaultData, getCenteredPosition } from './components/flowCanvasHelpers';
import { isWorkflowModalOpen } from './components/workflowModalIsolation';

const AgentPanel = lazy(() => import('@/domains/agent/AgentPanel'));
const ArcInlineBar = lazy(() =>
  import('@/domains/workflow/components/ArcInlineBar').then((module) => ({ default: module.ArcInlineBar })),
);
const AssetLibraryModal = lazy(() => import('@/domains/workflow/components/AssetLibraryModal'));
const AssetDockDrawer = lazy(() =>
  import('@/domains/workflow/components/asset-library/AssetDockDrawer').then((module) => ({
    default: module.AssetDockDrawer,
  })),
);
const CommandPaletteModal = lazy(() =>
  import('@/domains/workflow/components/CommandPaletteModal').then((module) => ({
    default: module.CommandPaletteModal,
  })),
);
const GhostPlanOverlay = lazy(() =>
  import('@/domains/workflow/components/GhostPlanOverlay').then((module) => ({ default: module.GhostPlanOverlay })),
);
const ResultsPanel = lazy(() => import('@/domains/workflow/components/ResultsPanel'));
const ShortcutHelpModal = lazy(() =>
  import('@/domains/workflow/components/ShortcutHelpModal').then((module) => ({ default: module.ShortcutHelpModal })),
);
const WorkflowExportModal = lazy(() => import('@/domains/workflow/components/WorkflowExportModal'));
const WorkflowImportReportModal = lazy(() => import('@/domains/workflow/components/WorkflowImportReportModal'));
const WorkflowIssueDialog = lazy(() =>
  import('@/domains/workflow/components/WorkflowImportReportModal').then((module) => ({
    default: module.WorkflowIssueDialog,
  })),
);
const WorkflowLibraryModal = lazy(() => import('@/domains/workflow/components/WorkflowLibraryModal'));

function AgentReadyNotifier({ onReady }: { onReady: () => void }) {
  useEffect(() => {
    onReady();
  }, [onReady]);
  return null;
}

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
  const [rightPanel, setRightPanel] = useState<'results' | 'agent' | 'assets' | null>(null);
  const [workspaceDrawerTab, setWorkspaceDrawerTab] = useState<'results' | 'assets'>('results');
  const rightPanelCollapsed = rightPanel === null;
  const workspaceDrawerOpen = rightPanel === 'results' || rightPanel === 'assets';
  const handleSwitchWorkspaceDrawer = useCallback((mode: 'results' | 'assets') => {
    setWorkspaceDrawerTab(mode);
    setRightPanel(mode);
  }, []);
  const handleToggleWorkspaceDrawer = useCallback(() => {
    setRightPanel((panel) => (panel === 'results' || panel === 'assets' ? null : workspaceDrawerTab));
  }, [workspaceDrawerTab]);
  const availableModels = useWorkflowStore((state) => state.availableModels);
  const [agentFloating, setAgentFloating] = useState(false);
  const [floatingAgentOpen, setFloatingAgentOpen] = useState(false);
  const agentOpen = agentFloating ? floatingAgentOpen : rightPanel === 'agent';
  const [agentMounted, setAgentMounted] = useState(false);
  const agentReadyRef = useRef(false);
  const pendingArcPromptRef = useRef<{ prompt: string; autoSend?: boolean } | null>(null);
  const shouldMountAgent = agentMounted || agentOpen;

  useEffect(() => {
    if (agentOpen) setAgentMounted(true);
  }, [agentOpen]);

  const handleAgentReady = useCallback(() => {
    agentReadyRef.current = true;
    const pending = pendingArcPromptRef.current;
    if (!pending) return;
    pendingArcPromptRef.current = null;
    window.dispatchEvent(
      new CustomEvent('workflow:arc-prompt', {
        detail: { ...pending, __replayed: true },
      }),
    );
  }, []);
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
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  const [arcInlineOpen, setArcInlineOpen] = useState(false);
  const [pendingGhostPlan, setPendingGhostPlan] = useState<PendingGhostPlan | null>(null);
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
      setWorkspaceDrawerTab('results');
      setRightPanel((panel) => (panel === 'agent' ? panel : 'results'));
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

      // Ctrl/Cmd+K: global Spotlight command palette
      if (hasPrimaryModifier && !event.shiftKey && !event.altKey && key === 'k') {
        event.preventDefault();
        setCommandPaletteOpen((open) => !open);
        return;
      }

      // Ctrl/Cmd+J: inline Arc co-creator command bar
      if (hasPrimaryModifier && !event.shiftKey && !event.altKey && key === 'j') {
        event.preventDefault();
        setArcInlineOpen((open) => !open);
        return;
      }

      // ?: shortcut & gesture cheat sheet
      if (!hasPrimaryModifier && !event.altKey && event.key === '?') {
        event.preventDefault();
        setShortcutHelpOpen((open) => !open);
        return;
      }

      // Ctrl/Cmd+B: toggle disable for selected nodes
      if (hasPrimaryModifier && !event.shiftKey && !event.altKey && key === 'b') {
        event.preventDefault();
        const state = useWorkflowStore.getState();
        const selectedIds = state.nodes.filter((n) => n.selected).map((n) => n.id);
        if (selectedIds.length > 0) state.toggleNodesDisabled(selectedIds);
        return;
      }

      // Ctrl/Cmd+P: toggle unified results & assets drawer (also switches cleanly from docked Arc)
      if (hasPrimaryModifier && !event.shiftKey && !event.altKey && key === 'p') {
        event.preventDefault();
        handleToggleWorkspaceDrawer();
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
  }, [handleCreateSelectedNodeGroup, handleExecute, handleRedo, handleSave, handleToggleWorkspaceDrawer, handleUndo]);

  useEffect(() => {
    const handleOpenSettingsEvent = (event: Event) => {
      const module = (event as CustomEvent<{ module?: 'connection' | 'models' }>).detail?.module;
      onOpenStudioSettings?.(module);
    };
    const handleToggleAssetDockEvent = () => {
      setWorkspaceDrawerTab('assets');
      setRightPanel((panel) => (panel === 'assets' ? null : 'assets'));
    };
    const handleOpenCommandPaletteEvent = () => setCommandPaletteOpen(true);
    const handleOpenShortcutsEvent = () => setShortcutHelpOpen(true);
    const handleArcPromptEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ prompt?: string; autoSend?: boolean; __replayed?: boolean }>).detail;
      if (!agentReadyRef.current && !detail?.__replayed && typeof detail?.prompt === 'string' && detail.prompt.trim()) {
        pendingArcPromptRef.current = { prompt: detail.prompt, autoSend: detail.autoSend };
      }
      setAgentMounted(true);
      if (agentFloating) setFloatingAgentOpen(true);
      else setRightPanel('agent');
    };
    const handleArcPendingPlanEvent = (event: Event) => {
      const detail = (event as CustomEvent<PendingGhostPlan | null>).detail;
      setPendingGhostPlan(detail?.plan ? detail : null);
    };
    const handleBackfillMediaEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ url?: string; kind?: 'image' | 'video'; name?: string }>).detail;
      if (!detail?.url) return;
      const newFile = {
        index: 0,
        id: fileRawStore.reserveId(),
        kind: detail.kind === 'video' ? 'video' : 'image',
        name: detail.name || (detail.kind === 'video' ? '弧光生成视频.mp4' : '弧光生成图片.png'),
        content: detail.url,
        src: detail.url,
      };
      const createdId = useWorkflowStore
        .getState()
        .addNode('io', getCenteredPosition('io', assetPositionRef.current), buildIoFilePatch([newFile]));
      if (createdId) useWorkflowStore.getState().selectNode(createdId);
    };

    window.addEventListener('workflow:open-settings', handleOpenSettingsEvent);
    window.addEventListener('workflow:toggle-asset-dock', handleToggleAssetDockEvent);
    window.addEventListener('workflow:open-command-palette', handleOpenCommandPaletteEvent);
    window.addEventListener('workflow:open-shortcuts', handleOpenShortcutsEvent);
    window.addEventListener('workflow:arc-prompt', handleArcPromptEvent);
    window.addEventListener('workflow:arc-pending-plan', handleArcPendingPlanEvent);
    window.addEventListener('workflow:backfill-media', handleBackfillMediaEvent);
    return () => {
      window.removeEventListener('workflow:open-settings', handleOpenSettingsEvent);
      window.removeEventListener('workflow:toggle-asset-dock', handleToggleAssetDockEvent);
      window.removeEventListener('workflow:open-command-palette', handleOpenCommandPaletteEvent);
      window.removeEventListener('workflow:open-shortcuts', handleOpenShortcutsEvent);
      window.removeEventListener('workflow:arc-prompt', handleArcPromptEvent);
      window.removeEventListener('workflow:arc-pending-plan', handleArcPendingPlanEvent);
      window.removeEventListener('workflow:backfill-media', handleBackfillMediaEvent);
    };
  }, [agentFloating, onOpenStudioSettings]);

  const [arrangePreferences, setArrangePreferences] = useState<CanvasArrangePreferences>(() =>
    loadCanvasArrangePreferences(),
  );

  const handleOpenNodeCatalog = useCallback(() => {
    window.dispatchEvent(new Event('workflow:open-node-catalog'));
  }, []);

  const handleAutoArrange = useCallback(
    (mode?: CanvasLayoutMode, scope?: CanvasArrangeScope) => {
      const nextMode = mode ?? arrangePreferences.mode;
      if (mode && mode !== arrangePreferences.mode) {
        const nextPrefs = { ...arrangePreferences, mode };
        setArrangePreferences(nextPrefs);
        saveCanvasArrangePreferences(nextPrefs);
      }

      const selectedIds = useWorkflowStore
        .getState()
        .nodes.filter((node) => node.selected)
        .map((node) => node.id);
      store.autoArrangeWorkflow({
        mode: nextMode,
        scope: scope ?? 'auto',
        selectedNodeIds: selectedIds,
      });

      if (arrangePreferences.fitViewAfterArrange) {
        const fitNodeIds = scope === 'selected' && selectedIds.length >= 2 ? selectedIds : undefined;
        window.dispatchEvent(
          new CustomEvent('workflow:fit-view', {
            detail: { duration: 280, nodeIds: fitNodeIds },
          }),
        );
      }
    },
    [arrangePreferences, store],
  );

  const handleToggleFitViewAfterArrange = useCallback((enabled: boolean) => {
    setArrangePreferences((prev) => {
      const next = { ...prev, fitViewAfterArrange: enabled };
      saveCanvasArrangePreferences(next);
      return next;
    });
  }, []);

  const handleAlignNodes = useCallback(
    (action: NodeAlignAction) => {
      store.alignSelectedNodes(action);
    },
    [store],
  );

  const handleCloseDocument = useCallback(
    (documentId: string) => {
      void (async () => {
        const target = useWorkflowStore.getState().documents.find((document) => document.documentId === documentId);
        if (target?.hasUnsavedChanges) {
          let discardRequested = false;
          const shouldSave = await confirm({
            title: '关闭前保存修改？',
            message: '当前标签页包含未保存修改。你可以先保存再关闭，或直接放弃修改。',
            confirmText: '保存并关闭',
            secondaryText: '放弃并关闭',
            secondaryTone: 'danger',
            cancelText: '取消',
            onSecondary: () => {
              discardRequested = true;
            },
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
          if (discardRequested) {
            await useWorkflowStore.getState().closeWorkflowDocument(documentId, { discardUnsaved: true });
          }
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
          onOpenSettings={onOpenStudioSettings}
          onToggleTheme={onToggleTheme}
          themeMode={themeMode}
          onToggleRightPanel={handleToggleWorkspaceDrawer}
          rightPanelCollapsed={!workspaceDrawerOpen}
          onToggleAgent={() => {
            if (agentFloating) setFloatingAgentOpen(!floatingAgentOpen);
            else setRightPanel(agentOpen ? null : 'agent');
          }}
          agentOpen={agentOpen}
          onToggleSnapToGrid={() => store.setSnapToGridEnabled(!store.snapToGridEnabled)}
          snapToGridEnabled={store.snapToGridEnabled}
          selectedNodeCount={store.nodes.filter((node) => node.selected).length}
          hasNodes={store.nodes.length > 0}
          arrangePreferences={arrangePreferences}
          onAutoArrange={handleAutoArrange}
          onAlignNodes={handleAlignNodes}
          onToggleFitViewAfterArrange={handleToggleFitViewAfterArrange}
        />

        {arcInlineOpen && (
          <Suspense fallback={null}>
            <ArcInlineBar
              selectedCount={store.nodes.filter((node) => node.selected).length}
              onClose={() => setArcInlineOpen(false)}
              onSubmit={(prompt) => {
                const selectedLabels = store.nodes
                  .filter((node) => node.selected)
                  .map((node) => String(node.data?.label || node.id));
                const scopedPrompt =
                  selectedLabels.length > 0 ? `针对当前选中的节点（${selectedLabels.join('、')}）：${prompt}` : prompt;
                window.dispatchEvent(
                  new CustomEvent('workflow:arc-prompt', {
                    detail: { prompt: scopedPrompt, autoSend: true },
                  }),
                );
              }}
            />
          </Suspense>
        )}

        {!arcInlineOpen && pendingGhostPlan && (
          <Suspense fallback={null}>
            <GhostPlanOverlay
              pending={pendingGhostPlan}
              onApply={(run) => {
                window.dispatchEvent(
                  new CustomEvent('workflow:arc-apply-plan', {
                    detail: { messageId: pendingGhostPlan.messageId, run },
                  }),
                );
                setPendingGhostPlan(null);
              }}
              onDismiss={() => setPendingGhostPlan(null)}
            />
          </Suspense>
        )}

        {visiblePanel === 'assets' && (
          <ErrorBoundary>
            <Suspense fallback={null}>
              <AssetDockDrawer
                motionState={panelMotion}
                onClose={() => setRightPanel(null)}
                onSwitchDrawerMode={handleSwitchWorkspaceDrawer}
                onOpenFullLibrary={() => {
                  setRightPanel(null);
                  setAssetLibraryOpen(true);
                }}
                onQuickInsert={(asset: LibraryAsset) => {
                  if (asset.type === 'text' || asset.type === 'data') {
                    const documentId = useWorkflowStore.getState().activeDocumentId;
                    void fetch(asset.url)
                      .then((response) => (response.ok ? response.text() : ''))
                      .then((textContent) => {
                        const latest = useWorkflowStore.getState();
                        if (latest.activeDocumentId !== documentId) return;
                        const createdId = latest.addNode('io', getCenteredPosition('io', assetPositionRef.current), {
                          ...buildDefaultData('io'),
                          text: textContent,
                        });
                        if (createdId) latest.selectNode(createdId);
                      })
                      .catch(() => {
                        // Ignore transient text asset read errors
                      });
                    return;
                  }
                  const kind = asset.type === 'video' || asset.type === 'audio' ? asset.type : 'image';
                  const newFile = {
                    index: 0,
                    id: fileRawStore.reserveId(),
                    kind,
                    name: asset.name,
                    content: asset.url,
                    src: asset.url,
                    thumbnail: asset.thumbnailUrl || undefined,
                  };
                  const createdId = useWorkflowStore
                    .getState()
                    .addNode('io', getCenteredPosition('io', assetPositionRef.current), buildIoFilePatch([newFile]));
                  if (createdId) useWorkflowStore.getState().selectNode(createdId);
                }}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {visiblePanel === 'results' && (
          <ErrorBoundary>
            <Suspense fallback={null}>
              <ResultsPanel
                motionState={panelMotion}
                onOpenSettings={onOpenStudioSettings}
                onSwitchDrawerMode={handleSwitchWorkspaceDrawer}
                onOpenFullLibrary={() => {
                  setRightPanel(null);
                  setAssetLibraryOpen(true);
                }}
                onClose={() => setRightPanel(null)}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {shouldMountAgent && (
          <ErrorBoundary>
            <Suspense fallback={null}>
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
              <AgentReadyNotifier onReady={handleAgentReady} />
            </Suspense>
          </ErrorBoundary>
        )}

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
          onOpenSettings={onOpenStudioSettings ? () => onOpenStudioSettings() : undefined}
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
        <Suspense fallback={null}>
          <WorkflowIssueDialog
            title="导入没有完成"
            message={importErrorMessage}
            onClose={() => setImportErrorMessage(null)}
          />
        </Suspense>
      )}

      {workflowErrorMessage && (
        <Suspense fallback={null}>
          <WorkflowIssueDialog
            title="操作没有完成"
            message={workflowErrorMessage}
            onClose={() => setWorkflowErrorMessage(null)}
          />
        </Suspense>
      )}

      {exportRequest && (
        <Suspense fallback={null}>
          <WorkflowExportModal
            references={exportRequest.references}
            busy={exportBusy}
            error={exportError}
            onClose={closeExport}
            onDownload={(withMedia) => void downloadExport(withMedia)}
          />
        </Suspense>
      )}

      {importReport && (
        <Suspense fallback={null}>
          <WorkflowImportReportModal
            fileName={importReportFileName}
            report={importReport}
            onClose={() => setImportReport(null)}
          />
        </Suspense>
      )}

      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPaletteModal
            workflows={store.workflowList}
            onClose={() => setCommandPaletteOpen(false)}
            onAddNode={(type) => {
              const createdId = useWorkflowStore
                .getState()
                .addNode(type, getCenteredPosition(type, assetPositionRef.current), buildDefaultData(type));
              if (createdId) useWorkflowStore.getState().selectNode(createdId);
            }}
            onExecute={() => void handleExecute()}
            onNewWorkflow={handleNewWorkflow}
            onSaveWorkflow={() => void handleSave()}
            onOpenWorkflow={(workflowId) => void handleSelectWorkflow(workflowId)}
            onOpenWorkflowLibrary={() => setWorkflowLibraryOpen(true)}
            onAutoArrange={() => handleAutoArrange()}
            onFitView={() => {
              window.dispatchEvent(new CustomEvent('workflow:fit-view', { detail: { duration: 240 } }));
            }}
            onToggleResults={handleToggleWorkspaceDrawer}
            onToggleAgent={() => {
              if (agentFloating) setFloatingAgentOpen((open) => !open);
              else setRightPanel((panel) => (panel === 'agent' ? null : 'agent'));
            }}
            onOpenAssetLibrary={() => setAssetLibraryOpen(true)}
            onToggleAssetDock={() => setRightPanel((panel) => (panel === 'assets' ? null : 'assets'))}
            onOpenSettings={(module) => onOpenStudioSettings?.(module === 'overview' ? undefined : module)}
            onToggleTheme={() => onToggleTheme?.()}
            onOpenShortcuts={() => setShortcutHelpOpen(true)}
          />
        </Suspense>
      )}

      {shortcutHelpOpen && (
        <Suspense fallback={null}>
          <ShortcutHelpModal onClose={() => setShortcutHelpOpen(false)} />
        </Suspense>
      )}

      {assetLibraryOpen && (
        <ErrorBoundary>
          <Suspense fallback={null}>
            <AssetLibraryModal
              position={assetPositionRef.current}
              onClose={handleCloseAssets}
              onDockToCanvas={() => {
                setAssetLibraryOpen(false);
                setRightPanel('assets');
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {workflowLibraryOpen && (
        <ErrorBoundary>
          <Suspense fallback={null}>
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
          </Suspense>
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
