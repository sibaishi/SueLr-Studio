import './long-text-editor.css';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { ModalSurface } from '@/ui/ModalSurface';
import { TextWorkspace } from '@/ui/TextWorkspace';
import {
  isolateWorkflowModalKey,
  stopWorkflowModalEvent,
  useWorkflowModalIsolation,
  workflowModalPointerBoundary,
} from '../workflowModalIsolation';

interface LongTextEditorModalProps {
  title: string;
  value: string;
  segments?: string[];
  placeholder?: string;
  onChange: (value: string) => void;
  onSegmentsChange?: (segments: string[]) => void;
  onClose: () => void;
  readOnly?: boolean;
  onCompositionStart?: () => void;
  onCompositionEnd?: (value: string) => void;
}

export function LongTextEditorModal({
  title,
  value,
  segments,
  placeholder = '粘贴/输入文本（支持 Markdown 与代码块预览）...',
  onChange,
  onSegmentsChange,
  onClose,
  readOnly = false,
  onCompositionStart,
  onCompositionEnd,
}: LongTextEditorModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  useWorkflowModalIsolation(dialogRef, () => (readOnly ? dialogRef.current : (editorRef.current ?? dialogRef.current)));

  return createPortal(
    <ModalSurface
      ariaLabel={title}
      onClose={onClose}
      size="workspace"
      rootClassName="long-text-editor-modal"
      panelClassName="long-text-editor-modal__dialog"
      panelRef={dialogRef}
      manageFocus={false}
      closeOnEscape={false}
      dialogOnPanel
      rootProps={{
        ...workflowModalPointerBoundary,
        'data-workflow-modal-overlay': '',
        onClick: stopWorkflowModalEvent,
        onMouseDown: stopWorkflowModalEvent,
      }}
      panelProps={{
        onKeyPress: stopWorkflowModalEvent,
        onPaste: stopWorkflowModalEvent,
        onKeyUp: stopWorkflowModalEvent,
        onKeyDown: (event) => {
          isolateWorkflowModalKey(event);
          if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onClose();
          }
        },
      }}
    >
      <TextWorkspace
        title={title}
        value={value}
        segments={segments}
        placeholder={placeholder}
        editable={!readOnly}
        onChange={readOnly ? undefined : onChange}
        onSegmentsChange={readOnly ? undefined : onSegmentsChange}
        onCompositionStart={onCompositionStart}
        onCompositionEnd={onCompositionEnd}
        closeLabel={readOnly ? '关闭全屏查看' : '关闭全屏编辑'}
        onClose={onClose}
        editorRef={editorRef}
        className="long-text-editor-modal__workspace"
      />
    </ModalSurface>,
    document.body,
  );
}
