import { describeWorkflowArchiveAsset } from '@/domains/workflow/lib/workflowArchive';
import { DialogFooter, DialogHeader } from '@/ui/DialogPrimitives';
import { StatusNotice } from '@/ui/FeedbackPrimitives';
import { Button } from '@/ui/FormPrimitives';
import { ModalSurface } from '@/ui/ModalSurface';

export default function WorkflowExportModal({
  references,
  busy,
  error,
  onClose,
  onDownload,
}: {
  references: string[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onDownload: (withMedia: boolean) => void;
}) {
  const files = references.map((url) => ({ url, ...describeWorkflowArchiveAsset(url) }));
  const blockedCount = files.filter((file) => file.reason).length;
  return (
    <ModalSurface
      ariaLabel="导出工作流"
      rootClassName="workflow-import-modal"
      panelClassName="workflow-import-modal__dialog"
      onClose={onClose}
      closeOnRootClick
      isolateKeyboard
    >
      <DialogHeader className="workflow-import-modal__header" title="导出工作流" />
      <div className="workflow-import-modal__body">
        <p className="workflow-import-modal__item">
          {blockedCount > 0
            ? `${blockedCount} 个素材无法打包，仍可仅导出工作流。`
            : `引用了 ${files.length} 个本地素材，可随工作流打包。`}
        </p>
        <ul className="workflow-import-modal__list">
          {files.map(({ url, name, reason }) => (
            <li key={url} className="workflow-import-modal__item break-all">
              {name}
              {reason && ` · ${reason}`}
            </li>
          ))}
        </ul>
        {error && (
          <StatusNotice tone="error" role="alert">
            {error}
          </StatusNotice>
        )}
        {busy && <StatusNotice role="status">正在打包素材…</StatusNotice>}
      </div>
      <DialogFooter className="workflow-import-modal__footer">
        <Button small variant="secondary" disabled={busy} onClick={onClose}>
          取消
        </Button>
        <Button small variant="secondary" disabled={busy} onClick={() => onDownload(false)}>
          仅导出工作流（JSON）
        </Button>
        <Button small disabled={busy || blockedCount > 0} onClick={() => onDownload(true)}>
          连同素材导出（ZIP）
        </Button>
      </DialogFooter>
    </ModalSurface>
  );
}
