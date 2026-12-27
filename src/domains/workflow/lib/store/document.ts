import * as api from '@/domains/workflow/lib/api/workflows';
import { DEFAULT_WORKFLOW_NAME } from '@/domains/workflow/lib/constants';
import { migrateGroupPortConnections } from '@/domains/workflow/lib/executionGraph';
import type {
  WorkflowImportError,
  WorkflowImportMode,
  WorkflowImportReport,
} from '@/domains/workflow/lib/persistenceTypes';
import { getDocumentViewPatch, patchActiveWorkflowDocument } from '@/domains/workflow/lib/store/documents';
import { normalizeEditorNodes } from '@/domains/workflow/lib/store/editorShared';
import { buildWorkflowPayload, gid, normalizeEdges, normalizeNodes } from '@/domains/workflow/lib/store/helpers';
import {
  deletePersistedWorkflowNodeHistory,
  loadWorkflowNodeHistory,
  saveWorkflowNodeHistory,
} from '@/domains/workflow/lib/store/nodeHistoryPersistence';
import { clearActiveRunSnapshot, type loadLocalDraft } from '@/domains/workflow/lib/store/persistence';
import { createClearedRuntimePatch } from '@/domains/workflow/lib/store/runtimeState';
import type {
  WorkflowDocument,
  WorkflowImportResult,
  WorkflowState,
  WorkflowStoreGet,
  WorkflowStoreSet,
} from '@/domains/workflow/lib/store/types';
import type { Workflow } from '@/domains/workflow/lib/types';
import { omitRetiredWorkflowNodes } from '@/shared/workflow/retired-nodes.js';

type WorkflowStoreDocumentActions = Pick<
  WorkflowState,
  | 'saveWorkflow'
  | 'loadWorkflow'
  | 'loadWorkflowDetailed'
  | 'fetchWorkflowList'
  | 'initializeWorkflowPersistence'
  | 'duplicateCurrentWorkflow'
  | 'duplicateCurrentWorkflowDetailed'
  | 'deleteCurrentWorkflow'
  | 'deleteCurrentWorkflowDetailed'
  | 'saveWorkflowDetailed'
  | 'setWorkflowCover'
  | 'exportCurrentWorkflow'
  | 'importWorkflowDataWithMode'
  | 'importWorkflowData'
>;

type DocumentActionDeps = {
  initialDraft: ReturnType<typeof loadLocalDraft>;
};

function getApiErrorMessage(result: { error?: string } | undefined, fallback: string) {
  const message = String(result?.error || '').trim();
  return message || fallback;
}

function getApiErrorStatus(result: { status?: number } | undefined) {
  return typeof result?.status === 'number' ? result.status : undefined;
}

function workspaceUnchanged(initial: WorkflowState, current: WorkflowState) {
  return (
    current.activeDocumentId === initial.activeDocumentId &&
    current.nodes === initial.nodes &&
    current.edges === initial.edges &&
    current.workflowName === initial.workflowName
  );
}

function normalizeWorkflowGraph(input: Workflow) {
  const workflow = omitRetiredWorkflowNodes(input);
  const rawNodes = normalizeNodes(workflow.nodes);
  const normalizedEdges = normalizeEdges(workflow.edges, new Set(rawNodes.map((node) => node.id)));
  const { nodes, edges } = migrateGroupPortConnections(rawNodes, normalizedEdges);
  return { nodes: normalizeEditorNodes(nodes, edges), edges };
}

function createDocumentFromWorkflow(
  workflow: Workflow,
  options: {
    documentId: string;
    sourceWorkflowId?: string;
    origin: WorkflowDocument['origin'];
    hasUnsavedChanges: boolean;
    lastSavedAt: number | null;
    fallbackName?: string;
  },
): WorkflowDocument {
  const { nodes, edges } = normalizeWorkflowGraph(workflow);
  return {
    documentId: options.documentId,
    workflowId: typeof workflow.id === 'string' ? workflow.id : gid(),
    sourceWorkflowId: options.sourceWorkflowId,
    name: typeof workflow.name === 'string' ? workflow.name : options.fallbackName || DEFAULT_WORKFLOW_NAME,
    nodes,
    edges,
    selectedNodeId: null,
    hasUnsavedChanges: options.hasUnsavedChanges,
    lastSavedAt: options.lastSavedAt,
    origin: options.origin,
    ...createClearedRuntimePatch(),
  };
}

function bindActiveDocumentAfterSave(state: WorkflowState, workflow: Workflow) {
  const workflowId = typeof workflow.id === 'string' ? workflow.id : state.workflowId;
  const savedAt = typeof workflow.updatedAt === 'number' ? workflow.updatedAt : Date.now();
  return {
    documents: patchActiveWorkflowDocument(state, {
      workflowId,
      sourceWorkflowId: workflowId,
      name: state.workflowName,
      hasUnsavedChanges: false,
      lastSavedAt: savedAt,
      origin: 'saved',
    }),
    workflowId,
    isSavingWorkflow: false,
    hasUnsavedChanges: false,
    lastSavedAt: savedAt,
  } satisfies Partial<WorkflowState>;
}

export function createWorkflowDocumentActions(
  set: WorkflowStoreSet,
  get: WorkflowStoreGet,
  deps: DocumentActionDeps,
): WorkflowStoreDocumentActions {
  return {
    saveWorkflowDetailed: async () => {
      const state = get();
      const activeDocument = state.documents.find((document) => document.documentId === state.activeDocumentId);
      const targetWorkflowId = activeDocument?.sourceWorkflowId;
      const workflowData = buildWorkflowPayload(
        targetWorkflowId || state.workflowId || gid(),
        state.workflowName,
        state.nodes,
        state.edges,
      );

      set({ isSavingWorkflow: true });

      if (targetWorkflowId) {
        const updateResult = await api.updateWorkflow(targetWorkflowId, workflowData);
        if (!updateResult.success) {
          set({ isSavingWorkflow: false });
          return {
            success: false,
            code: 'WORKFLOW_SAVE_FAILED',
            message: getApiErrorMessage(updateResult, '保存工作流失败'),
            status: getApiErrorStatus(updateResult),
          };
        }

        await get().fetchWorkflowList();
        set(bindActiveDocumentAfterSave(get(), (updateResult.data || workflowData) as Workflow));
        get().persistLocalDraft();
        return { success: true, data: { workflowId: targetWorkflowId } };
      }

      const createResult = await api.createWorkflow({ ...workflowData, id: workflowData.id || gid() });
      if (!createResult.success || !createResult.data) {
        set({ isSavingWorkflow: false });
        return {
          success: false,
          code: 'WORKFLOW_SAVE_FAILED',
          message: getApiErrorMessage(createResult, '保存工作流失败'),
          status: getApiErrorStatus(createResult),
        };
      }

      const savedWorkflow = createResult.data as Workflow;
      const previousWorkflowId = get().workflowId;
      await get().fetchWorkflowList();
      set(bindActiveDocumentAfterSave(get(), savedWorkflow));
      const updatedState = get();
      if (savedWorkflow.id && savedWorkflow.id !== previousWorkflowId) {
        saveWorkflowNodeHistory(
          savedWorkflow.id,
          updatedState.nodes,
          updatedState.nodeOutputHistory,
          updatedState.nodeOutputs,
        );
      }
      get().persistLocalDraft();
      return { success: true, data: { workflowId: savedWorkflow.id } };
    },

    saveWorkflow: async () => {
      const result = await get().saveWorkflowDetailed();
      return result.success;
    },

    loadWorkflowDetailed: async (id, options) => {
      const initial = get();
      const alreadyOpen = initial.documents.find((document) => document.sourceWorkflowId === id);
      if (alreadyOpen) {
        clearActiveRunSnapshot();
        get().setActiveWorkflowDocument(alreadyOpen.documentId);
        return { success: true, data: { workflowId: id } };
      }

      const result = await api.fetchWorkflow(id);
      if (!result.success || !result.data) {
        return {
          success: false,
          code: 'WORKFLOW_LOAD_FAILED',
          message: getApiErrorMessage(result, '加载工作流失败'),
          status: getApiErrorStatus(result),
        };
      }

      if (options?.restoreOnStartup && !workspaceUnchanged(initial, get())) {
        return { success: true, data: { workflowId: id } };
      }
      clearActiveRunSnapshot();

      const workflow = result.data as Workflow;
      const baseDocument = createDocumentFromWorkflow(workflow, {
        documentId: gid(),
        sourceWorkflowId: id,
        origin: 'saved',
        hasUnsavedChanges: false,
        lastSavedAt: typeof workflow.updatedAt === 'number' ? workflow.updatedAt : Date.now(),
      });
      const restoredHistory = loadWorkflowNodeHistory(baseDocument.workflowId, baseDocument.nodes);
      const document: WorkflowDocument = {
        ...baseDocument,
        nodeOutputs: restoredHistory.nodeOutputs,
        nodeOutputHistory: restoredHistory.nodeOutputHistory,
        aiResultOutputs: restoredHistory.aiResultOutputs,
      };

      set({
        documents: [...patchActiveWorkflowDocument(get()), document],
        ...getDocumentViewPatch(document),
        nodeInputSignatures: {},
      });
      get().persistLocalDraft();
      return { success: true, data: { workflowId: id } };
    },

    loadWorkflow: async (id) => {
      const result = await get().loadWorkflowDetailed(id);
      return result.success;
    },

    fetchWorkflowList: async () => {
      const result = await api.fetchWorkflows();
      if (result.success && result.data) {
        set({ workflowList: result.data });
      }
    },

    initializeWorkflowPersistence: async () => {
      const initial = get();
      set({ isHydratingWorkflow: true });
      try {
        await get().fetchWorkflowList();
        const current = get();
        if (!deps.initialDraft && current.workflowList.length > 0 && workspaceUnchanged(initial, current)) {
          await current.loadWorkflowDetailed(current.workflowList[0].id, { restoreOnStartup: true });
        }
      } finally {
        set({ isHydratingWorkflow: false });
      }
    },

    duplicateCurrentWorkflowDetailed: async () => {
      const state = get();
      const result = await api.createWorkflow(
        buildWorkflowPayload(gid(), `${state.workflowName} (副本)`, state.nodes, state.edges),
      );
      if (!result.success || !result.data) {
        return {
          success: false,
          code: 'WORKFLOW_DUPLICATE_FAILED',
          message: getApiErrorMessage(result, '复制工作流失败'),
          status: getApiErrorStatus(result),
        };
      }

      const savedWorkflow = result.data as Workflow;
      await get().fetchWorkflowList();
      set({
        ...bindActiveDocumentAfterSave(get(), savedWorkflow),
        workflowName: typeof savedWorkflow.name === 'string' ? savedWorkflow.name : `${state.workflowName} (副本)`,
      });
      get().persistLocalDraft();
      return { success: true, data: { workflowId: savedWorkflow.id } };
    },

    duplicateCurrentWorkflow: async () => {
      const result = await get().duplicateCurrentWorkflowDetailed();
      return result.success;
    },

    deleteCurrentWorkflowDetailed: async () => {
      const state = get();
      const activeDocument = state.documents.find((document) => document.documentId === state.activeDocumentId);
      const sourceWorkflowId = activeDocument?.sourceWorkflowId;
      const existsInList = Boolean(
        sourceWorkflowId && state.workflowList.some((workflow) => workflow.id === sourceWorkflowId),
      );

      if (sourceWorkflowId && existsInList) {
        const result = await api.deleteWorkflow(sourceWorkflowId);
        if (!result.success) {
          return {
            success: false,
            code: 'WORKFLOW_DELETE_FAILED',
            message: getApiErrorMessage(result, '删除工作流失败'),
            status: getApiErrorStatus(result),
          };
        }
        deletePersistedWorkflowNodeHistory(sourceWorkflowId);
      }

      await get().fetchWorkflowList();

      if (activeDocument) {
        await get().closeWorkflowDocument(activeDocument.documentId, { discardUnsaved: true });
      }

      get().persistLocalDraft();
      return { success: true, data: { workflowId: sourceWorkflowId } };
    },

    deleteCurrentWorkflow: async () => {
      const result = await get().deleteCurrentWorkflowDetailed();
      return result.success;
    },

    setWorkflowCover: async (coverUrl) => {
      const state = get();
      const activeDocument = state.documents.find((d) => d.documentId === state.activeDocumentId);
      const targetWorkflowId = activeDocument?.sourceWorkflowId || state.workflowId;
      if (!targetWorkflowId) return false;

      const fetched = await api.fetchWorkflow(targetWorkflowId);
      if (!fetched.success || !fetched.data) return false;

      const updated = { ...fetched.data, coverUrl };
      const result = await api.updateWorkflow(targetWorkflowId, updated);
      if (!result.success) return false;

      await get().fetchWorkflowList();
      return true;
    },

    exportCurrentWorkflow: () => {
      const state = get();
      return buildWorkflowPayload(state.workflowId, state.workflowName, state.nodes, state.edges);
    },

    importWorkflowDataWithMode: async (payload, mode, fallbackName) => {
      if (!payload || typeof payload !== 'object') {
        return { success: false, report: null, error: { message: '导入失败：文件格式不正确。' } };
      }

      const importResult =
        mode === 'generate_new_id'
          ? await api.importWorkflowDraft(payload as Record<string, unknown>)
          : await api.importWorkflow(payload as Record<string, unknown>, mode);
      if (!importResult.success || !importResult.data) {
        return {
          success: false,
          report: null,
          error: (importResult as { importError?: WorkflowImportError }).importError || {
            message: importResult.error || '导入失败',
          },
        };
      }

      const record = importResult.data as Workflow;
      const importedName = fallbackName || (typeof record.name === 'string' ? record.name : DEFAULT_WORKFLOW_NAME);
      const document = createDocumentFromWorkflow(
        { ...record, id: typeof record.id === 'string' ? record.id : gid(), name: importedName },
        {
          documentId: gid(),
          origin: 'imported',
          hasUnsavedChanges: true,
          lastSavedAt: null,
          fallbackName,
        },
      );

      clearActiveRunSnapshot();
      set({
        documents: [...patchActiveWorkflowDocument(get()), document],
        ...getDocumentViewPatch(document),
        nodeInputSignatures: {},
        nodeOutputHistory: {},
      });

      get().persistLocalDraft();
      return {
        success: true,
        report: (importResult as { report?: WorkflowImportReport }).report || null,
        error: null,
      };
    },

    importWorkflowData: async (payload, fallbackName) => {
      return get().importWorkflowDataWithMode(
        payload,
        'generate_new_id' satisfies WorkflowImportMode,
        fallbackName,
      ) as Promise<WorkflowImportResult>;
    },
  };
}
