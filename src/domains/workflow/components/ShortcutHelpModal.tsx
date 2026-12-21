import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { formatPrimaryShortcut } from '@/shared/runtime/shortcutLabel';
import { DialogCloseButton, DialogHeader } from '@/ui/DialogPrimitives';
import { ModalSurface } from '@/ui/ModalSurface';
import {
  isolateWorkflowModalKey,
  stopWorkflowModalEvent,
  useWorkflowModalIsolation,
  workflowModalPointerBoundary,
} from './workflowModalIsolation';
import './CommandPaletteModal.css';

const getShortcutGroups = () => [
  {
    title: '效率快捷键',
    items: [
      { label: '全局命令面板', keys: formatPrimaryShortcut('K') },
      { label: '弧光画布快捷指令', keys: formatPrimaryShortcut('J') },
      { label: '运行当前工作流', keys: formatPrimaryShortcut('Enter', true) },
      { label: '将选中节点编组', keys: 'Alt + G' },
      { label: '禁用 / 启用选中节点', keys: formatPrimaryShortcut('B') },
      { label: '打开 / 收起结果面板', keys: formatPrimaryShortcut('P') },
      { label: '保存工作流', keys: formatPrimaryShortcut('S') },
      { label: '撤销 / 重做', keys: `${formatPrimaryShortcut('Z')} / ${formatPrimaryShortcut('Z', true)}` },
      { label: '复制 / 粘贴节点', keys: `${formatPrimaryShortcut('C')} / ${formatPrimaryShortcut('V')}` },
      { label: '删除选中节点', keys: 'Delete / Backspace' },
      { label: '快捷键速查', keys: '?' },
    ],
  },
  {
    title: '画布高频手势',
    items: [
      { label: '双击空白画布', keys: '快速新建节点' },
      { label: '右键空白画布', keys: '新建节点 / 整理 / 粘贴' },
      { label: '按住 Space + 拖动', keys: '平移画布' },
      { label: '按住 Alt + 拖动穿过连线', keys: '刀切连线' },
      { label: '双击任意连线', keys: '删除连线' },
      { label: '拖动节点压在连线上', keys: '自动插入流程链路' },
      { label: '框选多个节点', keys: '显示批量连接虚拟输出口' },
      { label: '拖出资产抽屉或本地文件', keys: '自动创建或追加到 IO 节点' },
    ],
  },
];

export function ShortcutHelpModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useWorkflowModalIsolation(dialogRef);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <ModalSurface
      ariaLabel="快捷键与画布手势"
      rootClassName="command-palette-overlay"
      panelClassName="shortcut-help-panel"
      panelRef={dialogRef}
      onClose={onClose}
      manageFocus={false}
      closeOnEscape={false}
      dialogOnPanel
      rootProps={{
        ...workflowModalPointerBoundary,
        'data-workflow-modal-overlay': '',
        'data-testid': 'shortcut-help-modal',
        onClick: stopWorkflowModalEvent,
        onMouseDown: (event) => {
          event.stopPropagation();
          if (event.target === event.currentTarget) onClose();
        },
      }}
      panelProps={{
        onMouseDown: stopWorkflowModalEvent,
        onKeyDown: (event) => {
          isolateWorkflowModalKey(event);
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onClose();
          }
        },
      }}
    >
      <DialogHeader
        eyebrow="Shortcuts & Gestures"
        title="快捷键与画布手势"
        description="掌握高频组合键与手势，在画布中更顺滑地创作。"
        actions={<DialogCloseButton label="关闭快捷键速查" onClick={onClose} />}
      />
      <div className="shortcut-help__grid">
        {getShortcutGroups().map((group) => (
          <div key={group.title} className="shortcut-help__section">
            <div className="shortcut-help__section-title">{group.title}</div>
            {group.items.map((item) => (
              <div key={item.label} className="shortcut-help__row">
                <span>{item.label}</span>
                <kbd className="command-palette__kbd">{item.keys}</kbd>
              </div>
            ))}
          </div>
        ))}
      </div>
    </ModalSurface>,
    document.body,
  );
}
