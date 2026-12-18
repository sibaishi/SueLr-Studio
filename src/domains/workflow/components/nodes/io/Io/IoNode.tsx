import { memo } from 'react';
import { type V2WorkflowNodeProps, V2WorkflowNodeShell } from '@/domains/workflow/components/nodes/V2WorkflowNode';

function IoNode(props: V2WorkflowNodeProps) {
  return <V2WorkflowNodeShell {...props} type="io" fallbackLabel="IO" fallbackColor="#5E5CE6" />;
}

export default memo(IoNode);
