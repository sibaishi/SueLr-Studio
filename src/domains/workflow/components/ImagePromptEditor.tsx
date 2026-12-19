import { type Ref, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type ImageBinding, imageMentions } from '@/shared/workflow/prompt-images';
import { inferImageThumbnailUrl } from './nodes/NodeMedia';
import './ImagePromptEditor.css';

type Picture = { id: string; value: string; label: string };
type Draft = { prompt: string; promptImageRefs: ImageBinding[] };
type Span = { start: number; end: number };
type Menu = Span & { query: string; active: number };
export type ImagePromptHandle = { insert: (id: string) => void };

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
  const promptImageRefs: ImageBinding[] = [];
  for (const child of root.childNodes) {
    if (child instanceof HTMLElement && child.dataset.imageId !== undefined) {
      promptImageRefs.push({ offset: prompt.length, id: child.dataset.imageId, length: child.textContent?.length });
    }
    prompt += child.textContent || '';
  }
  return { prompt, promptImageRefs };
}

function chipAt(target: EventTarget) {
  return target instanceof Element ? target.closest<HTMLElement>('[data-image-id]') : null;
}

export function ImagePromptEditor({
  editorRef,
  prompt,
  bindings,
  pictures,
  onChange,
  placeholder,
}: {
  editorRef: Ref<ImagePromptHandle>;
  prompt: string;
  bindings: unknown;
  pictures: Picture[];
  onChange: (draft: Draft) => void;
  placeholder: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const caret = useRef<number | null>(null);
  const attachmentSelection = useRef<Span | null>(null);
  const composing = useRef(false);
  const undo = useRef<Draft[]>([]);
  const redo = useRef<Draft[]>([]);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [preview, setPreview] = useState<{ src: string; x: number; y: number } | null>(null);
  const listId = useId();
  const ids = pictures.map((p) => p.id);
  const mentions = imageMentions(prompt, bindings, ids);
  const options = pictures
    .map((picture, i) => ({ ...picture, token: `@image${i + 1}` }))
    .filter(({ token }) => token.startsWith(`@${menu?.query || ''}`));
  const visible = menu && options.length > 0;
  const active = menu && menu.active < options.length ? menu.active : 0;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || composing.current) return;
    const current = readDraft(root);
    const chips = root.querySelectorAll<HTMLElement>('[data-image-id]');
    const displayed = mentions.filter(({ offset }) => !(menu?.start === offset && menu.query && options.length > 1));
    const unchanged =
      current.prompt === prompt &&
      chips.length === displayed.length &&
      displayed.every((mention, i) => {
        const { id, number, offset, token } = mention;
        const value = pictures[number - 1]?.value || '';
        return (
          current.promptImageRefs[i]?.offset === offset &&
          chips[i].dataset.imageId === id &&
          Boolean(chips[i].dataset.invalid) === !number &&
          chips[i].textContent === (number ? `@image${number}` : token) &&
          (chips[i].querySelector('img')?.getAttribute('src') || '') === (inferImageThumbnailUrl(value) || value)
        );
      });
    // Leave native text editing and IME selection intact on ordinary keystrokes.
    if (!unchanged || root.querySelector('br,div')) {
      const fragment = document.createDocumentFragment();
      let cursor = 0;
      for (const { offset, token, id, number } of displayed) {
        fragment.append(prompt.slice(cursor, offset));
        const chip = document.createElement('span');
        chip.contentEditable = 'false';
        chip.dataset.imageId = id;
        chip.className = 'image-prompt-chip';
        const picture = pictures[number - 1];
        if (picture?.value) {
          const img = document.createElement('img');
          img.alt = '';
          img.decoding = 'async';
          img.draggable = false;
          img.src = inferImageThumbnailUrl(picture.value) || picture.value;
          chip.append(img);
        }
        if (!number) chip.dataset.invalid = 'true';
        chip.append(number ? `@image${number}` : token);
        chip.title = number ? '点击替换参考图' : '引用已失效，请替换或删除';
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
    return { prompt, promptImageRefs: mentions.map(({ offset, id, length }) => ({ offset, id, length })) };
  }

  function save(draft: Draft) {
    undo.current.push(snapshot());
    if (undo.current.length > 100) undo.current.shift();
    redo.current = [];
    const refs = imageMentions(draft.prompt, draft.promptImageRefs, ids);
    onChange({ prompt: draft.prompt, promptImageRefs: refs.map(({ offset, id, length }) => ({ offset, id, length })) });
  }

  function input() {
    const root = rootRef.current;
    if (!root || composing.current) return;
    const draft = readDraft(root);
    const { end } = selection(root);
    const lastChip = draft.promptImageRefs.filter(({ offset }) => offset < end).at(-1);
    const afterChip = lastChip ? lastChip.offset + (lastChip.length ?? 0) : 0;
    const match = draft.prompt.slice(afterChip, end).match(/(?<![\w.+-])[@＠](i(?:m(?:a(?:g(?:e\d*)?)?)?)?)?$/i);
    const query = match?.[1]?.toLowerCase() || '';
    const exact = /^image\d+$/.test(query);
    if (exact && match?.[0].startsWith('＠'))
      draft.prompt = `${draft.prompt.slice(0, end - match[0].length)}@${draft.prompt.slice(end - match[0].length + 1)}`;
    const ambiguous = pictures.filter((_, i) => `image${i + 1}`.startsWith(query)).length > 1;
    setMenu(match && (!exact || ambiguous) ? { start: end - match[0].length, end, query, active: 0 } : null);
    save(draft);
  }

  function replace({ start, end }: Span, text: string, id?: string) {
    if (!rootRef.current) return;
    const draft = readDraft(rootRef.current);
    const refs = draft.promptImageRefs
      .filter((ref) => ref.offset < start || ref.offset >= end)
      .map((ref) => (ref.offset < end ? ref : { ...ref, offset: ref.offset + text.length - (end - start) }));
    if (id) refs.push({ offset: start, id, length: text.length });
    caret.current = start + text.length;
    setMenu(null);
    setPreview(null);
    save({ prompt: draft.prompt.slice(0, start) + text + draft.prompt.slice(end), promptImageRefs: refs });
  }

  function insert(id: string) {
    const index = ids.indexOf(id);
    if (index >= 0 && rootRef.current)
      replace(menu ?? attachmentSelection.current ?? selection(rootRef.current), `@image${index + 1}`, id);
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
        aria-label="生成提示词"
        aria-multiline="true"
        aria-autocomplete="list"
        aria-controls={visible ? listId : undefined}
        aria-activedescendant={visible ? `${listId}-${active}` : undefined}
        aria-invalid={mentions.some((m) => !m.number) || undefined}
        data-placeholder={pictures.length ? '输入提示词，键入 @ 引用参考图…' : placeholder}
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
          setPreview(null);
        }}
        onPaste={(event) => {
          event.preventDefault();
          event.stopPropagation();
          replace(selection(event.currentTarget), event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n'));
        }}
        onDrop={(event) => {
          event.preventDefault();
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
          const src = pictures.find((p) => p.id === chip?.dataset.imageId)?.value;
          if (!chip || !src || menu) return;
          const rect = chip.getBoundingClientRect();
          setPreview({
            src,
            x: Math.max(8, Math.min(window.innerWidth - 208, rect.left)),
            y: Math.max(8, rect.top - 210),
          });
        }}
        onPointerOut={() => setPreview(null)}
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
            for (const { offset, length } of draft.promptImageRefs) {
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
        <div id={listId} className="image-prompt-menu nowheel" role="listbox" tabIndex={-1} aria-label="选择参考图">
          {options.map(({ id, value, label, token }, i) => (
            <button
              type="button"
              key={id}
              role="option"
              aria-selected={i === active}
              id={`${listId}-${i}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insert(id)}
            >
              {value ? (
                <img alt="" decoding="async" loading="lazy" src={inferImageThumbnailUrl(value) || value} />
              ) : (
                <span>图</span>
              )}
              {token}
              <small>{label}</small>
            </button>
          ))}
        </div>
      )}
      {preview &&
        createPortal(
          <img
            className="image-prompt-preview"
            alt="参考图预览"
            decoding="async"
            src={preview.src}
            style={{ left: preview.x, top: preview.y }}
          />,
          document.body,
        )}
    </>
  );
}
