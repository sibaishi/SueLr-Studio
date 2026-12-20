import { type Ref, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  type PromptBinding,
  promptMentions,
  type ReferenceType,
  referenceIds,
  referenceLabels,
} from '@/shared/workflow/prompt-images';
import { MediaPlayer } from '@/ui/MediaPlayer';
import { VideoThumbnail } from '@/ui/VideoThumbnail';
import { inferImageThumbnailUrl } from './nodes/NodeMedia';
import './PromptReferenceEditor.css';

type Source = { type: ReferenceType; name: string; id: string; value: string; label: string };
type Draft = { prompt: string; refs: PromptBinding[] };
type Span = { start: number; end: number };
type Menu = Span & { query: string; active: number };
export type PromptEditorHandle = { insert: (id: string) => void };

function selection(root: HTMLElement): Span {
  const sel = window.getSelection();
  if (!sel?.rangeCount || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) {
    const end = root.textContent?.length ?? 0;
    return { start: end, end };
  }
  const range = sel.getRangeAt(0);
  const before = range.cloneRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  const start = before.toString().length;
  return { start, end: start + range.toString().length };
}

function placeCaret(root: HTMLElement, position: number) {
  let offset = position;
  const sel = window.getSelection();
  for (const [i, child] of Array.from(root.childNodes).entries()) {
    const size = child.textContent?.length ?? 0;
    if (offset <= size) {
      if (child.nodeType === Node.TEXT_NODE) sel?.collapse(child, offset);
      else sel?.collapse(root, i + (offset ? 1 : 0));
      return;
    }
    offset -= size;
  }
  sel?.collapse(root, root.childNodes.length);
}

// Only text and non-editable mention spans are persisted. Never read or paste HTML.
function readDraft(root: HTMLElement): Draft {
  let prompt = '';
  const refs: PromptBinding[] = [];
  for (const child of root.childNodes) {
    if (child instanceof HTMLElement && child.dataset.referenceId !== undefined) {
      refs.push({ offset: prompt.length, id: child.dataset.referenceId, length: child.textContent?.length });
    }
    prompt += child.textContent || '';
  }
  return { prompt, refs };
}

function chipAt(target: EventTarget) {
  return target instanceof Element ? target.closest<HTMLElement>('[data-reference-id]') : null;
}

export function PromptReferenceEditor({
  editorRef,
  prompt,
  bindings,
  sources,
  onChange,
  placeholder,
  label,
}: {
  editorRef: Ref<PromptEditorHandle>;
  prompt: string;
  bindings: unknown;
  sources: Source[];
  onChange: (draft: Draft) => void;
  placeholder: string;
  label: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const caret = useRef<number | null>(null);
  const attachmentSelection = useRef<Span | null>(null);
  const composing = useRef(false);
  const undo = useRef<Draft[]>([]);
  const redo = useRef<Draft[]>([]);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [preview, setPreview] = useState<{ item: Source; x: number; y: number; above: boolean } | null>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const cancelClose = () => window.clearTimeout(closeTimer.current);
  const closeSoon = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setPreview(null), 220);
  };
  useLayoutEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const listId = useId();
  const ids = referenceIds(sources);
  const mentions = promptMentions(prompt, bindings, ids);
  const byId = new Map(sources.map((item) => [item.id, item]));
  const all = sources.map((item) => ({ ...item, token: `@${item.type}${ids[item.type].indexOf(item.id) + 1}` }));
  const options = all.filter(
    ({ token, label, type }) =>
      !menu?.query ||
      token.startsWith(`@${menu.query}`) ||
      label.toLowerCase().includes(menu.query) ||
      referenceLabels[type].includes(menu.query),
  );
  const visible = menu && options.length > 0;
  const active = menu && menu.active < options.length ? menu.active : 0;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || composing.current) return;
    const current = readDraft(root);
    const chips = root.querySelectorAll<HTMLElement>('[data-reference-id]');
    const displayed = mentions.filter(({ offset }) => !(menu?.start === offset && menu.query && options.length > 1));
    const unchanged =
      current.prompt === prompt &&
      chips.length === displayed.length &&
      displayed.every((mention, i) => {
        const { id, number, offset, token, type } = mention;
        const source = number ? byId.get(id) : undefined;
        const value = type === 'image' ? source?.value || '' : '';
        return (
          current.refs[i]?.offset === offset &&
          chips[i].dataset.referenceId === id &&
          chips[i].dataset.kind === type &&
          chips[i].dataset.name === (type === 'text' ? source?.name : undefined) &&
          Boolean(chips[i].dataset.invalid) === !number &&
          chips[i].textContent === (number ? `@${type}${number}` : token) &&
          (chips[i].querySelector('img')?.getAttribute('src') || '') === (inferImageThumbnailUrl(value) || value)
        );
      });
    // Leave native text editing and IME selection intact on ordinary keystrokes.
    if (!unchanged || root.querySelector('br,div')) {
      const fragment = document.createDocumentFragment();
      let cursor = 0;
      for (const { offset, token, id, number, type } of displayed) {
        fragment.append(prompt.slice(cursor, offset));
        const chip = document.createElement('span');
        chip.contentEditable = 'false';
        chip.dataset.referenceId = id;
        chip.className = 'image-prompt-chip';
        chip.dataset.kind = type;
        const source = number ? byId.get(id) : undefined;
        if (type === 'image') chip.dataset.imageId = id;
        if (type === 'text' && source) chip.dataset.name = source.name;
        if (type === 'image' && source?.value) {
          const img = document.createElement('img');
          img.alt = '';
          img.decoding = 'async';
          img.draggable = false;
          img.src = inferImageThumbnailUrl(source.value) || source.value;
          chip.append(img);
        }
        if (!number) chip.dataset.invalid = 'true';
        chip.append(number ? `@${type}${number}` : token);
        chip.setAttribute('aria-label', source ? `${source.label}，点击替换` : '引用已失效，请替换或删除');
        fragment.append(chip);
        cursor = offset + token.length;
      }
      fragment.append(prompt.slice(cursor));
      const pos = caret.current ?? selection(root).end;
      root.replaceChildren(fragment);
      if (document.activeElement === root) placeCaret(root, pos);
    }
    if (caret.current !== null) {
      root.focus();
      placeCaret(root, caret.current);
      caret.current = null;
    }
  });

  useLayoutEffect(() => {
    if (visible) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [visible, active, listId]);

  function snapshot(): Draft {
    return { prompt, refs: mentions.map(({ offset, id, length }) => ({ offset, id, length })) };
  }

  function save(draft: Draft) {
    undo.current.push(snapshot());
    if (undo.current.length > 100) undo.current.shift();
    redo.current = [];
    const refs = promptMentions(draft.prompt, draft.refs, ids);
    onChange({ prompt: draft.prompt, refs: refs.map(({ offset, id, length }) => ({ offset, id, length })) });
  }

  function input() {
    const root = rootRef.current;
    if (!root || composing.current) return;
    const draft = readDraft(root);
    const { end } = selection(root);
    const lastChip = draft.refs.filter(({ offset }) => offset < end).at(-1);
    const afterChip = lastChip ? lastChip.offset + (lastChip.length ?? 0) : 0;
    const match = draft.prompt.slice(afterChip, end).match(/(?<![\w.+-])[@＠]([\p{L}\p{N}_-]*)$/u);
    const query = match?.[1]?.toLowerCase() || '';
    const exact = /^(text|image|video|audio)\d+$/.test(query);
    if (exact && match?.[0].startsWith('＠'))
      draft.prompt = `${draft.prompt.slice(0, end - match[0].length)}@${draft.prompt.slice(end - match[0].length + 1)}`;
    const ambiguous = all.filter((item) => item.token.startsWith(`@${query}`)).length > 1;
    setMenu(match && (!exact || ambiguous) ? { start: end - match[0].length, end, query, active: 0 } : null);
    save(draft);
  }

  function replace({ start, end }: Span, text: string, id?: string) {
    if (!rootRef.current) return;
    const draft = readDraft(rootRef.current);
    const refs = draft.refs
      .filter((ref) => ref.offset < start || ref.offset >= end)
      .map((ref) => (ref.offset < end ? ref : { ...ref, offset: ref.offset + text.length - (end - start) }));
    if (id) refs.push({ offset: start, id, length: text.length });
    caret.current = start + text.length;
    setMenu(null);
    setPreview(null);
    save({ prompt: draft.prompt.slice(0, start) + text + draft.prompt.slice(end), refs });
  }

  function insert(id: string) {
    const item = all.find((source) => source.id === id);
    if (item && rootRef.current)
      replace(menu ?? attachmentSelection.current ?? selection(rootRef.current), item.token, id);
  }
  useImperativeHandle(editorRef, () => ({ insert }));

  return (
    <>
      <div
        ref={rootRef}
        className="image-prompt-input nodrag nowheel"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        tabIndex={0}
        aria-label={label}
        aria-multiline="true"
        aria-autocomplete="list"
        aria-controls={visible ? listId : undefined}
        aria-activedescendant={visible ? `${listId}-${active}` : undefined}
        aria-invalid={mentions.some((m) => !m.number) || undefined}
        data-placeholder={placeholder}
        data-empty={!prompt || undefined}
        onCompositionStart={() => {
          composing.current = true;
          setMenu(null);
        }}
        onCompositionEnd={() => {
          composing.current = false;
          input();
        }}
        onInput={input}
        onFocus={() => {
          attachmentSelection.current = null;
        }}
        onBlur={(event) => {
          // Keep the insertion point without cancelling the native drag gesture on the image.
          if (event.relatedTarget instanceof Element && event.relatedTarget.closest('.image-prompt-attachment')) {
            attachmentSelection.current = menu ?? selection(event.currentTarget);
          }
          setMenu(null);
          if (!(event.relatedTarget instanceof Element && event.relatedTarget.closest('.image-prompt-preview')))
            closeSoon();
        }}
        onPaste={(event) => {
          event.preventDefault();
          event.stopPropagation();
          replace(selection(event.currentTarget), event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n'));
        }}
        onDrop={(event) => {
          event.preventDefault();
          if (event.dataTransfer.types.includes('text/plain') && !event.dataTransfer.types.includes('Files'))
            event.stopPropagation();
        }}
        onPointerDown={(event) => {
          event.stopPropagation();
          setPreview(null);
          const chip = chipAt(event.target);
          if (!chip) {
            setMenu(null);
            return;
          }
          event.preventDefault();
          event.currentTarget.focus();
          const range = document.createRange();
          range.selectNodeContents(event.currentTarget);
          range.setEndBefore(chip);
          const start = range.toString().length;
          setMenu({ start, end: start + (chip.textContent?.length ?? 0), query: '', active: 0 });
        }}
        onPointerOver={(event) => {
          const chip = chipAt(event.target);
          const item = byId.get(chip?.dataset.referenceId || '');
          if (!chip || !item || menu) return;
          const rect = chip.getBoundingClientRect();
          const panelTop = chip.closest('.workflow-style-panel-shell')?.getBoundingClientRect().top ?? rect.top;
          const top = panelTop > 218 ? panelTop : rect.top;
          cancelClose();
          setPreview({
            item,
            x: Math.max(8, Math.min(window.innerWidth - 268, rect.left)),
            above: top > 218,
            y: top > 218 ? top - 8 : rect.bottom + 8,
          });
        }}
        onPointerOut={closeSoon}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (composing.current || event.nativeEvent.isComposing) return;
          const { key, currentTarget: root } = event;
          const modified = event.ctrlKey || event.metaKey;
          if (modified && ['b', 'i', 'u'].includes(key.toLowerCase())) {
            event.preventDefault();
            return;
          }
          if (modified && ['z', 'y'].includes(key.toLowerCase())) {
            event.preventDefault();
            const redoAction = event.shiftKey || key.toLowerCase() === 'y';
            const draft = (redoAction ? redo : undo).current.pop();
            if (draft) {
              (redoAction ? undo : redo).current.push(snapshot());
              setMenu(null);
              caret.current = draft.prompt.length;
              onChange(draft);
            }
            return;
          }
          if (menu && key === 'Escape') {
            event.preventDefault();
            setMenu(null);
            return;
          }
          if (menu && visible && (key === 'ArrowUp' || key === 'ArrowDown')) {
            event.preventDefault();
            setMenu({ ...menu, active: (active + (key === 'ArrowDown' ? 1 : -1) + options.length) % options.length });
            return;
          }
          if (visible && (key === 'Tab' || (key === 'Enter' && !event.shiftKey))) {
            event.preventDefault();
            insert(options[active].id);
            return;
          }
          if (key.startsWith('Arrow') || key === 'Home' || key === 'End') setMenu(null);
          if (
            (key === 'Home' || key === 'End') &&
            !event.shiftKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
          ) {
            const sel = window.getSelection() as
              | (Selection & { modify?: (a: string, d: string, g: string) => void })
              | null;
            if (sel?.modify) {
              event.preventDefault();
              sel.modify('move', key === 'Home' ? 'backward' : 'forward', 'lineboundary');
              return;
            }
          }
          const pos = selection(root);
          if (key === 'Enter') {
            event.preventDefault();
            replace(pos, '\n');
          } else if ((key === 'Backspace' || key === 'Delete') && pos.start === pos.end) {
            const draft = readDraft(root);
            for (const { offset, length } of draft.refs) {
              const end = offset + (length ?? 0);
              if ((key === 'Backspace' ? end : offset) === pos.start) {
                event.preventDefault();
                replace({ start: offset, end }, '');
                break;
              }
            }
          }
        }}
      />
      {visible && (
        <div id={listId} className="image-prompt-menu nowheel" role="listbox" tabIndex={-1} aria-label="选择上游素材">
          {options.map(({ id, type, value, label, token }, i) => (
            <button
              type="button"
              key={id}
              role="option"
              aria-selected={i === active}
              id={`${listId}-${i}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insert(id)}
            >
              <span className="reference-option-icon" data-kind={type}>
                {type === 'image' && value ? (
                  <img alt="" decoding="async" loading="lazy" src={inferImageThumbnailUrl(value) || value} />
                ) : type === 'video' && value ? (
                  <VideoThumbnail src={value} fallback="视" />
                ) : (
                  { text: '文', image: '图', video: '视', audio: '音' }[type]
                )}
              </span>
              <span className="reference-option-body">
                <strong>{label}</strong>
                {type === 'text' && <small>{value.trim().slice(0, 80) || '运行时读取上游输出'}</small>}
              </span>
              <code>{token}</code>
            </button>
          ))}
        </div>
      )}
      {preview &&
        createPortal(
          <div
            className="image-prompt-preview"
            data-kind={preview.item.type}
            onPointerEnter={cancelClose}
            onPointerLeave={closeSoon}
            style={{ left: preview.x, top: preview.y, transform: preview.above ? 'translateY(-100%)' : undefined }}
          >
            {preview.item.type === 'image' && preview.item.value && (
              <img alt="参考图预览" decoding="async" src={preview.item.value} />
            )}
            {preview.item.type === 'video' && preview.item.value && (
              <MediaPlayer kind="video" aria-label="参考视频预览" muted preload="metadata" src={preview.item.value} />
            )}
            {preview.item.type === 'audio' && preview.item.value && (
              <MediaPlayer kind="audio" aria-label="参考音频试听" preload="none" src={preview.item.value} />
            )}
            <strong>{preview.item.label}</strong>
            {preview.item.type === 'text' && <p>{preview.item.value.slice(0, 300) || '运行时读取上游输出'}</p>}
          </div>,
          document.body,
        )}
    </>
  );
}
