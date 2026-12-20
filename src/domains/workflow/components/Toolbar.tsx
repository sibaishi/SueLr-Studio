import { ShareNetwork } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkflowListItem } from '@/domains/workflow/lib/api';
import { GlassBackdrop, GlassSurface } from '@/ui/GlassSurface';
import CanvasRunControls from './CanvasRunControls';

interface ToolbarProps {
  workflowName: string;
  workflows: WorkflowListItem[];
  onWorkflowNameSave: (name: string) => void;
  onOpenWorkflowLibrary: () => void;
  onExecute: () => void;
  onCancelExecution: () => void;
  rightPanelCollapsed: boolean;
  isExecuting: boolean;
}

export default function Toolbar({
  workflowName,
  workflows,
  onWorkflowNameSave,
  onOpenWorkflowLibrary,
  onExecute,
  onCancelExecution,
  rightPanelCollapsed,
  isExecuting,
}: ToolbarProps) {
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const startEditing = useCallback(() => {
    setDraftName(workflowName);
    setEditingName(true);
  }, [workflowName]);

  const commitEdit = useCallback(() => {
    setEditingName(false);
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== workflowName) {
      onWorkflowNameSave(trimmed);
    }
  }, [draftName, workflowName, onWorkflowNameSave]);

  const cancelEdit = useCallback(() => {
    setEditingName(false);
  }, []);

  useEffect(() => {
    if (editingName && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingName]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commitEdit();
      } else if (event.key === 'Escape') {
        cancelEdit();
      }
    },
    [commitEdit, cancelEdit],
  );

  return (
    <>
      <GlassSurface className="workflow-canvas-identity">
        <div className="workflow-toolbar__badge">
          <ShareNetwork size={16} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="workflow-toolbar__eyebrow">Workflow Studio</div>
          {editingName ? (
            <input
              ref={inputRef}
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onBlur={commitEdit}
              onKeyDown={handleKeyDown}
              className="workflow-toolbar__title-input"
              placeholder="未命名工作流"
            />
          ) : (
            <button
              type="button"
              className="workflow-toolbar__title workflow-toolbar__title--editable"
              onClick={startEditing}
              title={`${workflowName || '未命名工作流'}（点击编辑名称）`}
            >
              {workflowName || '未命名工作流'}
            </button>
          )}
        </div>
      </GlassSurface>

      <button
        type="button"
        className="workflow-library-fab ui-floating-surface ui-glass-host"
        onClick={onOpenWorkflowLibrary}
        data-testid="workflow-open-library"
        title={`工作流库 · ${workflows.length}`}
        aria-label="打开工作流库"
      >
        <GlassBackdrop />
        <ShareNetwork size={18} />
        {workflows.length > 0 && <span className="workflow-library-fab__badge">{workflows.length}</span>}
      </button>

      <CanvasRunControls
        className={`workflow-canvas-run-controls ${rightPanelCollapsed ? '' : 'workflow-canvas-run-controls--with-results'}`}
        isExecuting={isExecuting}
        onExecute={onExecute}
        onCancelExecution={onCancelExecution}
      />
    </>
  );
}
