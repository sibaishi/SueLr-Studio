import {
  getNodeDataDefaults,
  getNodeDef,
  getNodeTypeLabel,
  getRegisteredNodeTypes,
  getRequiredInputs,
  isExecutableNodeType,
  resolveDynamicPortCount,
  supportsDisabledPassthrough,
  WORKFLOW_NODE_REGISTRY,
} from '@/shared/workflow/node-registry';

export const NODE_REGISTRY = WORKFLOW_NODE_REGISTRY;

export {
  getNodeDataDefaults,
  getNodeDef,
  getNodeTypeLabel,
  getRegisteredNodeTypes,
  getRequiredInputs,
  isExecutableNodeType,
  resolveDynamicPortCount,
  supportsDisabledPassthrough,
};
