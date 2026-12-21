import {
  ArrowClockwise,
  ArrowCounterClockwise,
  Copy,
  Download,
  FloppyDisk,
  Keyboard,
  Plus,
  Trash,
  Upload,
} from '@phosphor-icons/react';
import { APP_VERSION } from '@/domains/workflow/lib/constants';
import type { WorkflowDocument } from '@/domains/workflow/lib/store';
import { formatPrimaryShortcut } from '@/shared/runtime/shortcutLabel';
import { useAppUpdater } from '@/shared/runtime/useAppUpdater';
import { IconButton as StatusbarIconButton } from '@/ui/CanvasPrimitives';
import { GlassSurface } from '@/ui/GlassSurface';
import CanvasDocumentTab from './CanvasDocumentTab';

interface StatusBarProps {
  documents: Pick<WorkflowDocument, 'documentId' | 'name' | 'hasUnsavedChanges' | 'isExecuting'>[];
  activeDocumentId: string;
  onSelectDocument: (documentId: string) => void;
  onCloseDocument: (documentId: string) => void;
  onNewWorkflow: () => void;
  onDuplicateWorkflow: () => void;
  onDeleteWorkflow: () => void;
  onImportWorkflow: () => void;
  onExportWorkflow: () => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onSave: () => void;
  isSavingWorkflow: boolean;
  hasUnsavedChanges: boolean;
  onOpenSettings?: () => void;
}

export default function StatusBar({
  documents,
  activeDocumentId,
  onSelectDocument,
  onCloseDocument,
  onNewWorkflow,
  onDuplicateWorkflow,
  onDeleteWorkflow,
  onImportWorkflow,
  onExportWorkflow,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onSave,
  isSavingWorkflow,
  hasUnsavedChanges,
  onOpenSettings,
}: StatusBarProps) {
  const { state: updateState } = useAppUpdater();
  const hasUpdateNotice =
    updateState?.status === 'available' ||
    updateState?.status === 'downloading' ||
    updateState?.status === 'ready' ||
    updateState?.status === 'installing';
  const updatePillText =
    updateState?.status === 'downloading'
      ? `更新下载中 ${updateState.progressPercent}%`
      : updateState?.status === 'ready'
        ? `新版本 v${updateState.latestVersion} 已就绪`
        : updateState?.status === 'installing'
          ? '正在安装更新...'
          : updateState?.status === 'available' && updateState.latestVersion
            ? `发现新版本 v${updateState.latestVersion}`
            : `SueLr Studio v${APP_VERSION}`;

  return (
    <div className="workflow-statusbar">
      <GlassSurface className="workflow-statusbar__frame">
        <div className="workflow-document-tabs" data-testid="workflow-document-tabs">
          {documents.map((document) => (
            <CanvasDocumentTab
              key={document.documentId}
              {...document}
              active={document.documentId === activeDocumentId}
              onSelect={onSelectDocument}
              onClose={onCloseDocument}
            />
          ))}
        </div>

        <div className="workflow-statusbar__actions">
          <StatusbarIconButton
            icon={<ArrowCounterClockwise size={15} />}
            label="撤销"
            title={`撤销（${formatPrimaryShortcut('Z')}）`}
            onClick={onUndo}
            disabled={!canUndo}
          />
          <StatusbarIconButton
            icon={<ArrowClockwise size={15} />}
            label="重做"
            title={`重做（${formatPrimaryShortcut('Z', true)}）`}
            onClick={onRedo}
            disabled={!canRedo}
          />
          <span className="workflow-statusbar__sep" />
          <StatusbarIconButton
            icon={<Upload size={15} />}
            label="导入"
            onClick={onImportWorkflow}
            testId="workflow-import"
          />
          <StatusbarIconButton
            icon={<Download size={15} />}
            label="导出"
            onClick={onExportWorkflow}
            testId="workflow-export"
          />
          <span className="workflow-statusbar__sep" />
          <StatusbarIconButton icon={<Plus size={15} />} label="新建" onClick={onNewWorkflow} testId="workflow-new" />
          <StatusbarIconButton
            icon={<Copy size={15} />}
            label="另存为副本"
            onClick={onDuplicateWorkflow}
            testId="workflow-duplicate"
          />
          <StatusbarIconButton
            icon={<Trash size={15} />}
            label="删除"
            onClick={onDeleteWorkflow}
            testId="workflow-delete"
          />
          <StatusbarIconButton
            icon={<FloppyDisk size={15} />}
            label="保存"
            title={`保存（${formatPrimaryShortcut('S')}）`}
            onClick={onSave}
            disabled={isSavingWorkflow}
            active={hasUnsavedChanges}
            testId="workflow-save"
          />
          <span className="workflow-statusbar__sep" />
          <StatusbarIconButton
            icon={<Keyboard size={15} />}
            label="快捷键速查"
            title="快捷键速查（?）"
            onClick={() => window.dispatchEvent(new Event('workflow:open-shortcuts'))}
            testId="workflow-open-shortcuts"
          />
        </div>

        <div className="workflow-statusbar__version">
          {hasUpdateNotice && onOpenSettings ? (
            <button
              type="button"
              className="workflow-statusbar__version-pill workflow-statusbar__version-pill--update"
              onClick={onOpenSettings}
              title="点击查看更新详情"
              data-testid="workflow-update-pill"
            >
              {updatePillText}
            </button>
          ) : (
            <span className="workflow-statusbar__version-pill">SueLr Studio v{APP_VERSION}</span>
          )}
        </div>
      </GlassSurface>
    </div>
  );
}
