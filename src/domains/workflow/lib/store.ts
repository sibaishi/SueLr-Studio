import { create } from 'zustand';
import { fileRawStore } from '@/domains/workflow/components/nodes/io/fileRawStore';
import { syncActiveDocument } from '@/domains/workflow/lib/store/activeDocumentSync';
import { createWorkflowDocumentActions } from '@/domains/workflow/lib/store/document';
import { createWorkflowDocumentTabActions } from '@/domains/workflow/lib/store/documents';
import { createWorkflowEditorActions } from '@/domains/workflow/lib/store/editor';
import { createWorkflowExecutionActions } from '@/domains/workflow/lib/store/execution';
import {
  createInitialWorkflowState,
  createResetWorkflowState,
  initialDraft,
} from '@/domains/workflow/lib/store/initialState';
import { clearAllPersistedNodeHistory } from '@/domains/workflow/lib/store/nodeHistoryPersistence';
import type { WorkflowState } from '@/domains/workflow/lib/store/types';

export type {
  ActiveRunSnapshot,
  ExecutionLogEntry,
  NodeExecStatus,
  NodeOutputVersion,
  WorkflowDocument,
  WorkflowDraftSnapshot,
  WorkflowEditorSnapshot,
  WorkflowImportResult,
  WorkflowState,
} from '@/domains/workflow/lib/store/types';

export const useWorkflowStore = create<WorkflowState>((baseSet, get) => {
  const set: typeof baseSet = (partial) => {
    baseSet((state) => {
      const patch = typeof partial === 'function' ? partial(state) : partial;
      const nextState = { ...state, ...patch };
      if ('documents' in patch) {
        if (
          'activeDocumentId' in patch &&
          patch.activeDocumentId !== state.activeDocumentId &&
          !('nodeInputSignatures' in patch) &&
          !('nodeOutputHistory' in patch)
        ) {
          const targetDoc = nextState.documents.find((doc) => doc.documentId === nextState.activeDocumentId);
          return {
            ...nextState,
            nodeInputSignatures: targetDoc?.nodeInputSignatures ?? {},
            nodeOutputHistory: targetDoc?.nodeOutputHistory ?? {},
          };
        }
        return nextState;
      }
      const synced = syncActiveDocument(nextState);
      if (!synced.activeDocumentId) return synced;
      return {
        ...synced,
        documents: synced.documents.map((doc) =>
          doc.documentId === synced.activeDocumentId
            ? {
                ...doc,
                nodeInputSignatures: synced.nodeInputSignatures,
                nodeOutputHistory: synced.nodeOutputHistory,
              }
            : doc,
        ),
      };
    });
  };

  return {
    ...createInitialWorkflowState(),
    resetUserWorkspace: () => {
      fileRawStore.clear();
      clearAllPersistedNodeHistory();
      set({
        ...createResetWorkflowState(),
        nodeInputSignatures: {},
        nodeOutputHistory: {},
      });
    },

    patchNodeOutput: (nodeId, patch) =>
      set((s) => {
        const prev = s.nodeOutputs[nodeId] || {};
        return { nodeOutputs: { ...s.nodeOutputs, [nodeId]: { ...prev, ...patch } } };
      }),

    ...createWorkflowEditorActions(set, get),
    ...createWorkflowDocumentTabActions(set, get),
    ...createWorkflowExecutionActions(set, get),
    ...createWorkflowDocumentActions(set, get, { initialDraft }),
  };
});
