import {
  ArrowsHorizontal,
  CaretDown,
  CaretUp,
  Check,
  CheckSquare,
  Code,
  CodeBlock,
  Columns,
  Copy,
  DownloadSimple,
  Eye,
  FileCode,
  Link as LinkIcon,
  ListBullets,
  ListNumbers,
  MagnifyingGlass,
  Minus,
  PencilSimple,
  Quotes,
  SidebarSimple,
  Table as TableIcon,
  TextAlignLeft,
  TextB,
  TextHOne,
  TextHThree,
  TextHTwo,
  TextItalic,
  TextStrikethrough,
  X,
} from '@phosphor-icons/react';
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { formatPrimaryShortcut } from '@/shared/runtime/shortcutLabel';
import { IconButton } from './CanvasPrimitives';
import { SegmentedControl } from './FormPrimitives';
import { GlassHost } from './GlassSurface';
import { MarkdownDocument } from './MarkdownDocument';
import { TextComposer } from './TextComposer';
import {
  applyMarkdownFormat,
  computeTextStats,
  detectStructuredTextKind,
  downloadTextFile,
  extractMarkdownHeadings,
  findTextMatches,
  type MarkdownFormatAction,
  sanitizeFilename,
} from './textWorkspaceUtils';
import './text-workspace.css';

type SingleEditorMode = 'edit' | 'split' | 'preview';
type ViewerMode = 'preview' | 'source';
type WorkspaceMode = SingleEditorMode | ViewerMode;

const FORMAT_LABELS = {
  json: 'JSON',
  html: 'HTML',
  svg: 'SVG',
  markdown: 'Markdown',
  plain: '纯文本',
} as const;

const FONT_SIZE_STEPS = [13, 14, 15, 16, 18] as const;

export interface TextWorkspaceProps {
  title?: string;
  value: string;
  editable?: boolean;
  placeholder?: string;
  segments?: string[];
  onChange?: (value: string) => void;
  onSegmentsChange?: (segments: string[]) => void;
  onCompositionStart?: () => void;
  onCompositionEnd?: (value: string) => void;
  renderExtraActions?: () => ReactNode;
  closeLabel?: string;
  onClose: () => void;
  editorRef?: RefObject<HTMLTextAreaElement | null>;
  className?: string;
}

function getInitialWorkspaceMode(editable: boolean, isSegmented: boolean): WorkspaceMode {
  if (isSegmented) return editable ? 'edit' : 'preview';
  if (!editable) return 'preview';
  if (typeof window !== 'undefined' && window.innerWidth >= 920) {
    return 'split';
  }
  return 'edit';
}

function RawTextPane({
  source,
  showLineNumbers,
  wrap,
  searchQuery,
  activeMatchIndex,
}: {
  source: string;
  showLineNumbers: boolean;
  wrap: boolean;
  searchQuery: string;
  activeMatchIndex: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => (source ? source.split(/\r\n|\r|\n/) : ['']), [source]);
  const needle = searchQuery.trim().toLowerCase();

  const renderedLines = useMemo(() => {
    if (!needle) {
      return lines.map((line) => [{ text: line, matchIdx: -1 }]);
    }
    let globalMatchIdx = 0;
    return lines.map((line) => {
      const lower = line.toLowerCase();
      const parts: Array<{ text: string; matchIdx: number }> = [];
      let cursor = 0;
      while (cursor < line.length) {
        const found = lower.indexOf(needle, cursor);
        if (found === -1) {
          parts.push({ text: line.slice(cursor), matchIdx: -1 });
          break;
        }
        if (found > cursor) {
          parts.push({ text: line.slice(cursor, found), matchIdx: -1 });
        }
        parts.push({ text: line.slice(found, found + needle.length), matchIdx: globalMatchIdx });
        globalMatchIdx++;
        cursor = found + needle.length;
      }
      if (parts.length === 0) parts.push({ text: '', matchIdx: -1 });
      return parts;
    });
  }, [lines, needle]);

  useEffect(() => {
    if (!needle || activeMatchIndex < 0) return;
    const target = containerRef.current?.querySelector<HTMLElement>('[data-active-match="true"]');
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [needle, activeMatchIndex]);

  return (
    <div ref={containerRef} className="ui-text-ws__raw-scroll">
      <pre
        className={[
          'ui-text-ws__raw-code',
          wrap ? 'ui-text-ws__raw-code--wrap' : '',
          showLineNumbers ? 'ui-text-ws__raw-code--numbered' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {renderedLines.map((segments, lineIdx) => (
          <span key={lineIdx} className="ui-text-ws__raw-line">
            {showLineNumbers && (
              <span className="ui-text-ws__raw-gutter" aria-hidden="true">
                {lineIdx + 1}
              </span>
            )}
            <span className="ui-text-ws__raw-content">
              {segments.map((part, partIdx) =>
                part.matchIdx >= 0 ? (
                  <mark
                    key={partIdx}
                    className={`ui-text-ws__mark ${part.matchIdx === activeMatchIndex ? 'is-active' : ''}`}
                    data-active-match={part.matchIdx === activeMatchIndex ? 'true' : undefined}
                  >
                    {part.text}
                  </mark>
                ) : (
                  part.text || '\u200B'
                ),
              )}
            </span>
          </span>
        ))}
      </pre>
    </div>
  );
}

export function TextWorkspace({
  title,
  value,
  editable = false,
  placeholder = '输入或粘贴文本，支持 Markdown',
  segments,
  onChange,
  onSegmentsChange,
  onCompositionStart,
  onCompositionEnd,
  renderExtraActions,
  closeLabel = '关闭',
  onClose,
  editorRef: externalEditorRef,
  className = '',
}: TextWorkspaceProps) {
  const isSegmented = Boolean(segments);
  const canEdit = Boolean(editable && (isSegmented ? onSegmentsChange : onChange));
  const headingPrefix = useId().replace(/:/g, '');

  const [mode, setMode] = useState<WorkspaceMode>(() => getInitialWorkspaceMode(canEdit, isSegmented));
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [narrowReading, setNarrowReading] = useState(true);
  const [fontSizeIndex, setFontSizeIndex] = useState(1);
  const [rawLineNumbers, setRawLineNumbers] = useState(true);
  const [rawWrap, setRawWrap] = useState(true);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [copiedSegmentIdx, setCopiedSegmentIdx] = useState<number | null>(null);

  const internalEditorRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = externalEditorRef ?? internalEditorRef;
  const segmentRefs = useRef<Array<HTMLTextAreaElement | null>>([]);
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollSyncLockRef = useRef<'editor' | 'preview' | null>(null);

  // Keep mode valid if editability changes dynamically
  useEffect(() => {
    if (!canEdit && (mode === 'edit' || mode === 'split')) {
      setMode('preview');
    }
  }, [canEdit, mode]);

  useEffect(() => {
    if (!isSegmented || mode !== 'edit') return;
    segmentRefs.current.forEach((textarea) => {
      if (!textarea) return;
      textarea.style.height = 'auto';
      textarea.style.height = `${textarea.scrollHeight}px`;
    });
  }, [segments, isSegmented, mode]);

  const combinedText = useMemo(() => (segments ? segments.join('\n\n') : value || ''), [segments, value]);

  const stats = useMemo(() => computeTextStats(combinedText), [combinedText]);
  const structuredKind = useMemo(() => detectStructuredTextKind(combinedText), [combinedText]);
  const headings = useMemo(() => (isSegmented ? [] : extractMarkdownHeadings(value || '')), [isSegmented, value]);
  const matches = useMemo(
    () => (searchOpen && searchQuery.trim() ? findTextMatches(value || '', searchQuery) : []),
    [searchOpen, searchQuery, value],
  );

  useEffect(() => {
    setActiveMatchIndex(matches.length > 0 ? 0 : -1);
  }, [matches.length, searchQuery]);

  const showPreviewPane = mode === 'preview' || mode === 'split';
  const showEditorPane = canEdit && (mode === 'edit' || mode === 'split');
  const showOutlineButton = !isSegmented && showPreviewPane && headings.length > 0;
  const showOutlineSidebar = showOutlineButton && outlineOpen;

  const fontSizePx = FONT_SIZE_STEPS[fontSizeIndex] ?? 14;

  const handleCopyAll = useCallback(async () => {
    if (!combinedText) return;
    try {
      await navigator.clipboard.writeText(combinedText);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    }
    window.setTimeout(() => setCopyStatus('idle'), 1800);
  }, [combinedText]);

  const handleExport = useCallback(() => {
    if (!combinedText) return;
    const ext =
      structuredKind === 'json'
        ? 'json'
        : structuredKind === 'html'
          ? 'html'
          : structuredKind === 'svg'
            ? 'svg'
            : structuredKind === 'markdown'
              ? 'md'
              : 'txt';
    const mime =
      ext === 'md'
        ? 'text/markdown;charset=utf-8'
        : ext === 'json'
          ? 'application/json;charset=utf-8'
          : ext === 'html'
            ? 'text/html;charset=utf-8'
            : ext === 'svg'
              ? 'image/svg+xml;charset=utf-8'
              : 'text/plain;charset=utf-8';
    const baseName = sanitizeFilename((title || '').replace(/\.(md|txt|json|html|svg)$/i, ''), '文本内容');
    downloadTextFile(combinedText, `${baseName}.${ext}`, mime);
  }, [combinedText, structuredKind, title]);

  const applyFormat = useCallback(
    (action: MarkdownFormatAction) => {
      if (!canEdit || isSegmented || !onChange) return;
      const textarea = editorRef.current;
      const start = textarea ? textarea.selectionStart : value.length;
      const end = textarea ? textarea.selectionEnd : value.length;
      const result = applyMarkdownFormat(value, start, end, action);
      onChange(result.nextValue);
      window.requestAnimationFrame(() => {
        const el = editorRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(result.nextSelectionStart, result.nextSelectionEnd);
      });
    },
    [canEdit, isSegmented, onChange, editorRef, value],
  );

  const jumpToHeading = useCallback(
    (headingId: string) => {
      const targetId = `${headingPrefix}-${headingId}`;
      const el = document.getElementById(targetId);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [headingPrefix],
  );

  const selectEditorMatch = useCallback(
    (index: number) => {
      if (matches.length === 0) return;
      const normalized = ((index % matches.length) + matches.length) % matches.length;
      setActiveMatchIndex(normalized);
      const range = matches[normalized];
      const textarea = editorRef.current;
      if (textarea && showEditorPane) {
        textarea.focus();
        textarea.setSelectionRange(range.start, range.end);
      }
    },
    [matches, editorRef, showEditorPane],
  );

  const openSearch = useCallback(() => {
    setSearchOpen(true);
    if (!canEdit && mode === 'preview') {
      // Switch to source view when searching in read-only mode so every match is visibly highlighted
      setMode('source');
    }
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  }, [canEdit, mode]);

  const handleWorkspaceKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.nativeEvent.isComposing) return;
      const mod = event.metaKey || event.ctrlKey;
      if (!isSegmented && mod && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        event.stopPropagation();
        openSearch();
      }
    },
    [isSegmented, openSearch],
  );

  const handleEditorKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing) return;
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      if (key === 'b') {
        event.preventDefault();
        applyFormat('bold');
      } else if (key === 'i') {
        event.preventDefault();
        applyFormat('italic');
      } else if (key === 'k') {
        event.preventDefault();
        applyFormat('link');
      }
    },
    [applyFormat],
  );

  // Proportional scroll sync in split mode
  const handleEditorScroll = useCallback(() => {
    if (mode !== 'split' || scrollSyncLockRef.current === 'preview') return;
    const editor = editorRef.current;
    const preview = previewScrollRef.current;
    if (!editor || !preview) return;
    const maxEditorScroll = editor.scrollHeight - editor.clientHeight;
    const maxPreviewScroll = preview.scrollHeight - preview.clientHeight;
    if (maxEditorScroll <= 0 || maxPreviewScroll <= 0) return;
    scrollSyncLockRef.current = 'editor';
    preview.scrollTop = (editor.scrollTop / maxEditorScroll) * maxPreviewScroll;
    window.requestAnimationFrame(() => {
      scrollSyncLockRef.current = null;
    });
  }, [mode, editorRef]);

  const handlePreviewScroll = useCallback(() => {
    if (mode !== 'split' || scrollSyncLockRef.current === 'editor') return;
    const editor = editorRef.current;
    const preview = previewScrollRef.current;
    if (!editor || !preview) return;
    const maxEditorScroll = editor.scrollHeight - editor.clientHeight;
    const maxPreviewScroll = preview.scrollHeight - preview.clientHeight;
    if (maxEditorScroll <= 0 || maxPreviewScroll <= 0) return;
    scrollSyncLockRef.current = 'preview';
    editor.scrollTop = (preview.scrollTop / maxPreviewScroll) * maxEditorScroll;
    window.requestAnimationFrame(() => {
      scrollSyncLockRef.current = null;
    });
  }, [mode, editorRef]);

  const modeOptions = useMemo(() => {
    if (isSegmented) {
      return canEdit
        ? ([
            { value: 'edit' as const, label: '编辑' },
            { value: 'preview' as const, label: '预览' },
          ] as const)
        : ([
            { value: 'preview' as const, label: '预览' },
            { value: 'source' as const, label: '原文' },
          ] as const);
    }
    if (canEdit) {
      return [
        {
          value: 'edit' as const,
          label: (
            <span className="ui-text-ws__seg-label">
              <PencilSimple size={12} aria-hidden="true" />
              编辑
            </span>
          ),
        },
        {
          value: 'split' as const,
          label: (
            <span className="ui-text-ws__seg-label">
              <Columns size={12} aria-hidden="true" />
              分屏
            </span>
          ),
        },
        {
          value: 'preview' as const,
          label: (
            <span className="ui-text-ws__seg-label">
              <Eye size={12} aria-hidden="true" />
              预览
            </span>
          ),
        },
      ] as const;
    }
    return [
      {
        value: 'preview' as const,
        label: (
          <span className="ui-text-ws__seg-label">
            <Eye size={12} aria-hidden="true" />
            预览
          </span>
        ),
      },
      {
        value: 'source' as const,
        label: (
          <span className="ui-text-ws__seg-label">
            <FileCode size={12} aria-hidden="true" />
            原文
          </span>
        ),
      },
    ] as const;
  }, [canEdit, isSegmented]);

  return (
    <GlassHost
      as="div"
      className={`ui-text-ws ${className}`}
      style={{ '--ws-font-size': `${fontSizePx}px` } as CSSProperties}
      onKeyDown={handleWorkspaceKeyDown}
    >
      {/* Top Header / Toolbar */}
      <div className="ui-text-ws__toolbar">
        <div className="ui-text-ws__toolbar-left">
          <span className="ui-text-ws__mode-badge">{canEdit ? '编辑中' : '文本'}</span>
          {title && (
            <span className="ui-text-ws__title" title={title}>
              {title}
            </span>
          )}
        </div>

        <SegmentedControl
          label="切换文本视图模式"
          className="ui-text-ws__mode-switch"
          options={modeOptions}
          value={mode}
          onChange={(nextMode) => setMode(nextMode)}
        />

        <div className="ui-text-ws__toolbar-right">
          {showOutlineButton && (
            <IconButton
              compact
              icon={<SidebarSimple size={14} />}
              label={outlineOpen ? '收起目录大纲' : '展开目录大纲'}
              pressed={outlineOpen}
              className="ui-foreground-surface ui-text-ws__tool-btn"
              onClick={() => setOutlineOpen((prev) => !prev)}
            />
          )}
          {!isSegmented && (
            <IconButton
              compact
              icon={<MagnifyingGlass size={14} />}
              label={`查找文本（${formatPrimaryShortcut('F')}）`}
              pressed={searchOpen}
              className="ui-foreground-surface ui-text-ws__tool-btn"
              onClick={() => (searchOpen ? setSearchOpen(false) : openSearch())}
            />
          )}
          {!isSegmented && mode === 'preview' && (
            <IconButton
              compact
              icon={<ArrowsHorizontal size={14} />}
              label={narrowReading ? '切换为铺满宽屏' : '切换为居中阅读'}
              pressed={!narrowReading}
              className="ui-foreground-surface ui-text-ws__tool-btn"
              onClick={() => setNarrowReading((prev) => !prev)}
            />
          )}
          {!isSegmented && mode === 'source' && (
            <>
              <IconButton
                compact
                icon={<ListNumbers size={14} />}
                label={rawLineNumbers ? '隐藏行号' : '显示行号'}
                pressed={rawLineNumbers}
                className="ui-foreground-surface ui-text-ws__tool-btn"
                onClick={() => setRawLineNumbers((prev) => !prev)}
              />
              <IconButton
                compact
                icon={<TextAlignLeft size={14} />}
                label={rawWrap ? '关闭换行' : '开启换行'}
                pressed={rawWrap}
                className="ui-foreground-surface ui-text-ws__tool-btn"
                onClick={() => setRawWrap((prev) => !prev)}
              />
            </>
          )}
          <div className="ui-text-ws__font-controls" role="group" aria-label="字号调节">
            <button
              type="button"
              className="ui-text-ws__font-btn"
              aria-label="减小字号"
              title="减小字号"
              disabled={fontSizeIndex <= 0}
              onClick={() => setFontSizeIndex((idx) => Math.max(0, idx - 1))}
            >
              A-
            </button>
            <button
              type="button"
              className="ui-text-ws__font-btn"
              aria-label="增大字号"
              title="增大字号"
              disabled={fontSizeIndex >= FONT_SIZE_STEPS.length - 1}
              onClick={() => setFontSizeIndex((idx) => Math.min(FONT_SIZE_STEPS.length - 1, idx + 1))}
            >
              A+
            </button>
          </div>

          {renderExtraActions?.()}

          <IconButton
            compact
            icon={copyStatus === 'copied' ? <Check size={14} /> : <Copy size={14} />}
            label="复制文本"
            title={copyStatus === 'copied' ? '已复制' : copyStatus === 'failed' ? '复制失败' : '复制文本'}
            className="ui-foreground-surface ui-text-ws__tool-btn"
            disabled={!combinedText}
            onClick={() => void handleCopyAll()}
          />
          <IconButton
            compact
            icon={<DownloadSimple size={14} />}
            label="导出文件"
            title={`导出为 .${structuredKind === 'markdown' ? 'md' : structuredKind === 'plain' ? 'txt' : structuredKind}`}
            className="ui-foreground-surface ui-text-ws__tool-btn"
            disabled={!combinedText}
            onClick={handleExport}
          />
          <IconButton
            compact
            icon={<X size={16} />}
            label={closeLabel}
            className="ui-foreground-surface ui-text-ws__tool-btn"
            onClick={onClose}
          />
        </div>
      </div>

      {/* Collapsible Find Bar */}
      {searchOpen && !isSegmented && (
        <div className="ui-text-ws__search-bar" role="search" aria-label="文本内查找">
          <MagnifyingGlass size={13} className="ui-text-ws__search-icon" aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="search"
            className="ui-text-ws__search-input"
            placeholder="查找内容…"
            aria-label="查找内容"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                setSearchOpen(false);
                return;
              }
              if (event.key === 'Enter' && matches.length > 0) {
                event.preventDefault();
                selectEditorMatch(activeMatchIndex + (event.shiftKey ? -1 : 1));
              }
            }}
          />
          <span className="ui-text-ws__search-count" aria-live="polite">
            {searchQuery.trim() ? (matches.length > 0 ? `${activeMatchIndex + 1} / ${matches.length}` : '0 项') : ''}
          </span>
          <button
            type="button"
            className="ui-text-ws__search-nav"
            aria-label="上一处匹配"
            disabled={matches.length === 0}
            onClick={() => selectEditorMatch(activeMatchIndex - 1)}
          >
            <CaretUp size={13} />
          </button>
          <button
            type="button"
            className="ui-text-ws__search-nav"
            aria-label="下一处匹配"
            disabled={matches.length === 0}
            onClick={() => selectEditorMatch(activeMatchIndex + 1)}
          >
            <CaretDown size={13} />
          </button>
          <button
            type="button"
            className="ui-text-ws__search-nav"
            aria-label="关闭查找"
            onClick={() => setSearchOpen(false)}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Markdown Formatting Toolbar (Single-doc edit/split only) */}
      {showEditorPane && !isSegmented && (
        <div className="ui-text-ws__format-bar" role="toolbar" aria-label="Markdown 格式工具栏">
          <FormatBtn icon={<TextHOne size={14} />} label="一级标题" onClick={() => applyFormat('h1')} />
          <FormatBtn icon={<TextHTwo size={14} />} label="二级标题" onClick={() => applyFormat('h2')} />
          <FormatBtn icon={<TextHThree size={14} />} label="三级标题" onClick={() => applyFormat('h3')} />
          <span className="ui-text-ws__format-sep" aria-hidden="true" />
          <FormatBtn
            icon={<TextB size={14} />}
            label={`加粗（${formatPrimaryShortcut('B')}）`}
            onClick={() => applyFormat('bold')}
          />
          <FormatBtn
            icon={<TextItalic size={14} />}
            label={`斜体（${formatPrimaryShortcut('I')}）`}
            onClick={() => applyFormat('italic')}
          />
          <FormatBtn icon={<TextStrikethrough size={14} />} label="删除线" onClick={() => applyFormat('strike')} />
          <FormatBtn icon={<Code size={14} />} label="行内代码" onClick={() => applyFormat('inlineCode')} />
          <FormatBtn icon={<CodeBlock size={14} />} label="代码块" onClick={() => applyFormat('codeBlock')} />
          <span className="ui-text-ws__format-sep" aria-hidden="true" />
          <FormatBtn icon={<Quotes size={14} />} label="引用" onClick={() => applyFormat('quote')} />
          <FormatBtn icon={<ListBullets size={14} />} label="无序列表" onClick={() => applyFormat('ul')} />
          <FormatBtn icon={<ListNumbers size={14} />} label="有序列表" onClick={() => applyFormat('ol')} />
          <FormatBtn icon={<CheckSquare size={14} />} label="任务列表" onClick={() => applyFormat('task')} />
          <span className="ui-text-ws__format-sep" aria-hidden="true" />
          <FormatBtn
            icon={<LinkIcon size={14} />}
            label={`链接（${formatPrimaryShortcut('K')}）`}
            onClick={() => applyFormat('link')}
          />
          <FormatBtn icon={<TableIcon size={14} />} label="插入表格" onClick={() => applyFormat('table')} />
          <FormatBtn icon={<Minus size={14} />} label="分割线" onClick={() => applyFormat('hr')} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="ui-text-ws__body">
        {showOutlineSidebar && (
          <nav className="ui-text-ws__outline" aria-label="文档目录">
            <div className="ui-text-ws__outline-header">目录 ({headings.length})</div>
            <ul className="ui-text-ws__outline-list">
              {headings.map((heading) => (
                <li key={heading.id} style={{ '--outline-depth': Math.max(0, heading.level - 1) } as CSSProperties}>
                  <button
                    type="button"
                    className="ui-text-ws__outline-item"
                    title={heading.text}
                    onClick={() => jumpToHeading(heading.id)}
                  >
                    {heading.text}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}

        {isSegmented && segments ? (
          <div className="ui-text-ws__segments">
            {segments.map((segment, index) => (
              <section key={`segment-${index + 1}`} className="ui-text-ws__segment">
                <div className="ui-text-ws__segment-header">
                  <label className="ui-text-ws__segment-title" htmlFor={`segment-editor-${index + 1}`}>
                    片段 {index + 1}
                  </label>
                  <button
                    type="button"
                    className="ui-md__code-btn"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(segment);
                        setCopiedSegmentIdx(index);
                        window.setTimeout(() => setCopiedSegmentIdx((cur) => (cur === index ? null : cur)), 1500);
                      } catch {
                        // Clipboard unavailable
                      }
                    }}
                  >
                    {copiedSegmentIdx === index ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedSegmentIdx === index ? '已复制' : '复制'}</span>
                  </button>
                </div>
                {mode === 'edit' && canEdit ? (
                  <TextComposer
                    label={`片段 ${index + 1}`}
                    className="ui-text-ws__segment-composer"
                    textareaProps={{
                      id: `segment-editor-${index + 1}`,
                      ref: (element) => {
                        segmentRefs.current[index] = element;
                      },
                      value: segment,
                      placeholder: '输入片段内容…',
                      readOnly: !canEdit,
                      onChange: (event) => {
                        const nextSegments = [...segments];
                        nextSegments[index] = event.target.value;
                        event.currentTarget.style.height = 'auto';
                        event.currentTarget.style.height = `${event.currentTarget.scrollHeight}px`;
                        onSegmentsChange?.(nextSegments);
                      },
                      onCompositionStart,
                      onCompositionEnd: (event) => {
                        const nextSegments = [...segments];
                        nextSegments[index] = event.currentTarget.value;
                        onSegmentsChange?.(nextSegments);
                        onCompositionEnd?.(event.currentTarget.value);
                      },
                    }}
                  />
                ) : mode === 'source' ? (
                  <pre className="ui-text-ws__segment-raw">{segment}</pre>
                ) : (
                  <div className="ui-text-ws__segment-preview">
                    <MarkdownDocument source={segment} emptyPlaceholder="（空片段）" />
                  </div>
                )}
              </section>
            ))}
          </div>
        ) : (
          <div className={`ui-text-ws__panes ${mode === 'split' ? 'is-split' : ''}`}>
            {showEditorPane && (
              <div className="ui-text-ws__pane ui-text-ws__pane--editor">
                {mode === 'split' && <div className="ui-text-ws__pane-label">Markdown 编辑</div>}
                <TextComposer
                  label={title || '编辑文本'}
                  className="ui-text-ws__composer"
                  textareaProps={{
                    ref: editorRef,
                    value,
                    placeholder,
                    spellCheck: false,
                    onChange: (event) => onChange?.(event.target.value),
                    onKeyDown: handleEditorKeyDown,
                    onScroll: handleEditorScroll,
                    onCompositionStart,
                    onCompositionEnd: (event) => onCompositionEnd?.(event.currentTarget.value),
                  }}
                />
              </div>
            )}

            {showPreviewPane && (
              <div className="ui-text-ws__pane ui-text-ws__pane--preview">
                {mode === 'split' && <div className="ui-text-ws__pane-label">实时预览</div>}
                <div ref={previewScrollRef} className="ui-text-ws__preview-scroll" onScroll={handlePreviewScroll}>
                  <div className={`ui-text-ws__preview-inner ${narrowReading && mode !== 'split' ? 'is-narrow' : ''}`}>
                    <MarkdownDocument source={value} headingIdPrefix={headingPrefix} />
                  </div>
                </div>
              </div>
            )}

            {!canEdit && mode === 'source' && (
              <div className="ui-text-ws__pane ui-text-ws__pane--raw">
                <RawTextPane
                  source={value}
                  showLineNumbers={rawLineNumbers}
                  wrap={rawWrap}
                  searchQuery={searchOpen ? searchQuery : ''}
                  activeMatchIndex={activeMatchIndex}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Status Bar */}
      <div className="ui-text-ws__footer">
        <div className="ui-text-ws__footer-left">
          <span
            className="ui-text-ws__format-pill"
            title={showPreviewPane ? '可预览 Markdown、HTML、SVG、JSON 和 CSV' : undefined}
          >
            {FORMAT_LABELS[structuredKind]}
          </span>
        </div>
        <div className="ui-text-ws__footer-right">
          {segments ? (
            <span>
              {segments.length} 段 · {stats.chars} 字符
            </span>
          ) : (
            <>
              <span>{stats.chars} 字符</span>
              <span>{stats.lines} 行</span>
              <span>{stats.paragraphs} 段</span>
              {stats.codeBlocks > 0 && <span>{stats.codeBlocks} 代码块</span>}
              {stats.readingMinutes > 0 && <span>约 {stats.readingMinutes} 分钟</span>}
            </>
          )}
        </div>
      </div>
    </GlassHost>
  );
}

function FormatBtn({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="ui-text-ws__format-btn"
      aria-label={label}
      title={label}
      onMouseDown={(event) => {
        // Keep textarea selection intact when clicking toolbar buttons
        event.preventDefault();
      }}
      onClick={onClick}
    >
      {icon}
    </button>
  );
}
