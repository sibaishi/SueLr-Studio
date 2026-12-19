import { PaperPlaneRight, Sparkle, X } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { GlassSurface } from '@/ui/GlassSurface';
import './ArcInlineBar.css';

const QUICK_PROMPTS_SELECTED = [
  '优化选中节点的提示词表达',
  '在选中节点后接一个图生视频节点',
  '检查选中节点参数并给出改进方案',
];

const QUICK_PROMPTS_CANVAS = [
  '帮我搭建一个文生图工作流',
  '分析当前画布并精简冗余节点',
  '直接生成一张高级商业摄影参考图',
];

export function ArcInlineBar({
  selectedCount,
  onSubmit,
  onClose,
}: {
  selectedCount: number;
  onSubmit: (prompt: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
    onClose();
  };

  const quickPrompts = selectedCount > 0 ? QUICK_PROMPTS_SELECTED : QUICK_PROMPTS_CANVAS;

  return (
    <GlassSurface className="arc-inline-bar" role="dialog" aria-label="弧光画布快捷指令" data-testid="arc-inline-bar">
      <form
        className="arc-inline-bar__form"
        onSubmit={(event) => {
          event.preventDefault();
          submit(value);
        }}
      >
        <span className="arc-inline-bar__icon" aria-hidden="true">
          <Sparkle size={16} weight="fill" />
        </span>
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              onClose();
            }
          }}
          placeholder={
            selectedCount > 0
              ? `已选中 ${selectedCount} 个节点，告诉弧光要怎么修改或扩展…`
              : '告诉弧光想搭建什么工作流，或直接生成素材…'
          }
          aria-label="向弧光发送画布指令"
          className="arc-inline-bar__input"
        />
        <button
          type="submit"
          className="arc-inline-bar__send"
          disabled={!value.trim()}
          aria-label="发送指令给弧光"
          title="发送（Enter）"
        >
          <PaperPlaneRight size={14} weight="fill" />
        </button>
        <button
          type="button"
          className="arc-inline-bar__close"
          onClick={onClose}
          aria-label="关闭弧光快捷指令"
          title="关闭（Esc）"
        >
          <X size={14} />
        </button>
      </form>
      <div className="arc-inline-bar__chips">
        {quickPrompts.map((prompt) => (
          <button key={prompt} type="button" className="arc-inline-bar__chip" onClick={() => submit(prompt)}>
            {prompt}
          </button>
        ))}
      </div>
    </GlassSurface>
  );
}
