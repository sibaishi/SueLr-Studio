import type { Edge, Node } from '@xyflow/react';
import { DEFAULT_WORKFLOW_NAME } from '@/domains/workflow/lib/constants';
import { migrateGroupPortConnections } from '@/domains/workflow/lib/executionGraph';
import type { ProjectModel } from '@/domains/workflow/lib/projectModels';
import { normalizeEditorNodes } from '@/domains/workflow/lib/store/editorShared';
import { gid, normalizeEdges, normalizeNodes } from '@/domains/workflow/lib/store/helpers';
import { loadWorkflowNodeHistory } from '@/domains/workflow/lib/store/nodeHistoryPersistence';
import { loadLocalDraft } from '@/domains/workflow/lib/store/persistence';
import { createClearedRuntimePatch } from '@/domains/workflow/lib/store/runtimeState';
import type { WorkflowDocument, WorkflowState } from '@/domains/workflow/lib/store/types';
import { omitRetiredWorkflowNodes } from '@/shared/workflow/retired-nodes.js';

export const initialDraft = omitRetiredWorkflowNodes(loadLocalDraft());

type WorkflowStoreDataState = {
  documents: WorkflowDocument[];
  activeDocumentId: string;
  workflowId: string;
  workflowName: string;
  workflowList: WorkflowState['workflowList'];
  isHydratingWorkflow: boolean;
  isSavingWorkflow: boolean;
  hasUnsavedChanges: boolean;
  lastSavedAt: number | null;
  nodes: Node[];
  edges: Edge[];
  selectedNodeId: string | null;
  isExecuting: boolean;
  executionProgress: WorkflowState['executionProgress'];
  executionMessage: string | null;
  currentRunId: string | null;
  lastExecutionRunId: string | null;
  executingNodeId: string | null;
  lastExecutionStatus: WorkflowState['lastExecutionStatus'];
  lastExecutionTime: number | null;
  lastExecutionError: string | null;
  lastExecutionSummary: WorkflowState['lastExecutionSummary'];
  nodeExecStatus: WorkflowState['nodeExecStatus'];
  nodeExecutionTime: WorkflowState['nodeExecutionTime'];
  nodeExecutionStartedAt: WorkflowState['nodeExecutionStartedAt'];
  nodeExecutionActiveCounts: WorkflowState['nodeExecutionActiveCounts'];
  nodeExecutionStartedCounts: WorkflowState['nodeExecutionStartedCounts'];
  nodeExecutionCompletedCounts: WorkflowState['nodeExecutionCompletedCounts'];
  nodeRunProgress: WorkflowState['nodeRunProgress'];
  nodeExecutionExpectedCounts: WorkflowState['nodeExecutionExpectedCounts'];
  nodeErrors: WorkflowState['nodeErrors'];
  nodeWarnings: WorkflowState['nodeWarnings'];
  nodeOutputs: WorkflowState['nodeOutputs'];
  nodeInputSignatures: WorkflowState['nodeInputSignatures'];
  nodeOutputHistory: WorkflowState['nodeOutputHistory'];
  aiResultOutputs: WorkflowState['aiResultOutputs'];
  executionLogs: WorkflowState['executionLogs'];
  workflowWarningMessage: string | null;
  availableModels: WorkflowState['availableModels'];
  workflowRuntimeConfigs: WorkflowState['workflowRuntimeConfigs'];
  projectModels: ProjectModel[];
  showDebugSizes: boolean;
  snapToGridEnabled: boolean;
  edgeStyle: 'bezier' | 'smoothstep';
};

const initialDraftNodes = initialDraft ? normalizeNodes(initialDraft.nodes) : [];
const draftEdges = normalizeEdges(initialDraft?.edges, new Set(initialDraftNodes.map((node) => node.id)));
const migratedDraft = migrateGroupPortConnections(initialDraftNodes, draftEdges);
const prunedInitialDraftEdges = migratedDraft.edges;
const finalInitialDraftNodes = normalizeEditorNodes(migratedDraft.nodes, migratedDraft.edges);
const initialDocumentId = gid();
const initialWorkflowId = initialDraft?.workflowId || gid();
const initialWorkflowName = initialDraft?.workflowName || DEFAULT_WORKFLOW_NAME;

const initialRestoredHistory = initialDraft
  ? loadWorkflowNodeHistory(initialWorkflowId, finalInitialDraftNodes)
  : { nodeOutputHistory: {}, nodeOutputs: {}, aiResultOutputs: {} };

export function createInitialWorkflowState(): WorkflowStoreDataState {
  return {
    documents: [
      {
        documentId: initialDocumentId,
        workflowId: initialWorkflowId,
        sourceWorkflowId: initialDraft ? initialDraft.workflowId : undefined,
        name: initialWorkflowName,
        nodes: finalInitialDraftNodes,
        edges: prunedInitialDraftEdges,
        selectedNodeId: null,
        hasUnsavedChanges: Boolean(initialDraft),
        lastSavedAt: null,
        origin: 'new',
        ...createClearedRuntimePatch(),
        nodeOutputs: initialRestoredHistory.nodeOutputs,
        nodeOutputHistory: initialRestoredHistory.nodeOutputHistory,
        aiResultOutputs: initialRestoredHistory.aiResultOutputs,
      },
    ],
    activeDocumentId: initialDocumentId,
    workflowId: initialWorkflowId,
    workflowName: initialWorkflowName,
    workflowList: [],
    isHydratingWorkflow: false,
    isSavingWorkflow: false,
    hasUnsavedChanges: false,
    lastSavedAt: null,
    nodes: finalInitialDraftNodes,
    edges: prunedInitialDraftEdges,
    selectedNodeId: null,
    isExecuting: false,
    executionProgress: null,
    executionMessage: null,
    currentRunId: null,
    lastExecutionRunId: null,
    executingNodeId: null,
    lastExecutionStatus: null,
    lastExecutionTime: null,
    lastExecutionError: null,
    lastExecutionSummary: null,
    nodeExecStatus: {},
    nodeExecutionTime: {},
    nodeExecutionStartedAt: {},
    nodeExecutionActiveCounts: {},
    nodeExecutionStartedCounts: {},
    nodeExecutionCompletedCounts: {},
    nodeRunProgress: {},
    nodeExecutionExpectedCounts: {},
    nodeErrors: {},
    nodeWarnings: {},
    nodeOutputs: initialRestoredHistory.nodeOutputs,
    nodeInputSignatures: {},
    nodeOutputHistory: initialRestoredHistory.nodeOutputHistory,
    aiResultOutputs: initialRestoredHistory.aiResultOutputs,
    executionLogs: [],
    workflowWarningMessage: null,
    availableModels: { all: [], chat: [], image: [], video: [], audio: [], midjourney: [] },
    workflowRuntimeConfigs: [],
    projectModels: [],
    showDebugSizes: false,
    snapToGridEnabled: false,
    edgeStyle: 'bezier',
  };
}

export function createResetWorkflowState(): Partial<WorkflowState> {
  return {
    workflowId: gid(),
    workflowName: DEFAULT_WORKFLOW_NAME,
    workflowList: [],
    isHydratingWorkflow: false,
    isSavingWorkflow: false,
    hasUnsavedChanges: false,
    lastSavedAt: null,
    nodes: [],
    edges: [],
    selectedNodeId: null,
    isExecuting: false,
    executionProgress: null,
    executionMessage: null,
    currentRunId: null,
    lastExecutionRunId: null,
    executingNodeId: null,
    lastExecutionStatus: null,
    lastExecutionTime: null,
    lastExecutionError: null,
    lastExecutionSummary: null,
    nodeExecStatus: {},
    nodeExecutionTime: {},
    nodeExecutionStartedAt: {},
    nodeExecutionActiveCounts: {},
    nodeExecutionStartedCounts: {},
    nodeExecutionCompletedCounts: {},
    nodeRunProgress: {},
    nodeExecutionExpectedCounts: {},
    nodeErrors: {},
    nodeWarnings: {},
    nodeOutputs: {},
    aiResultOutputs: {},
    executionLogs: [],
    workflowWarningMessage: null,
    availableModels: { all: [], chat: [], image: [], video: [], audio: [], midjourney: [] },
    workflowRuntimeConfigs: [],
    projectModels: [],
    documents: [],
    activeDocumentId: '',
  };
}
