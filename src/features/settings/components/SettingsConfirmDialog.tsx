import { createPortal } from 'react-dom';
import { DialogCloseButton, DialogFooter, DialogHeader } from '@/ui/DialogPrimitives';
import { Button } from '@/ui/FormPrimitives';
import { ModalSurface } from '@/ui/ModalSurface';

type SettingsConfirmDialogProps = {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'default';
  onConfirm: () => void;
  onCancel: () => void;
};

export function SettingsConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'danger',
  onConfirm,
  onCancel,
}: SettingsConfirmDialogProps) {
  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <ModalSurface
      ariaLabel={title}
      rootClassName="settings-confirm-modal"
      panelClassName={`settings-confirm-modal__dialog settings-confirm-modal__dialog--${tone}`}
      onClose={onCancel}
      closeOnRootClick
      isolateKeyboard
      dialogOnPanel
    >
      <DialogHeader
        className="settings-confirm-modal__header"
        eyebrow="操作确认"
        title={title}
        actions={<DialogCloseButton label="关闭确认框" onClick={onCancel} />}
      />
      <div className="settings-confirm-modal__body">{message}</div>
      <DialogFooter className="settings-confirm-modal__footer">
        <Button small variant="secondary" onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button small variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </DialogFooter>
    </ModalSurface>,
    document.body,
  );
}
