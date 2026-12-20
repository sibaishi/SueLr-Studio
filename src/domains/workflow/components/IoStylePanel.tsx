import { BracketsCurly, Globe, SpinnerGap, X } from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createThumbnailFromBlob } from '@/domains/workflow/components/flowCanvasHelpers';
import { inferImageThumbnailUrl } from '@/domains/workflow/components/nodes/NodeMedia';
import { resolveStylePanelInput } from '@/domains/workflow/components/stylePanelInputResolver';
import {
  StylePanelPopoverButton,
  WorkflowStylePanelShell,
} from '@/domains/workflow/components/WorkflowStylePanelShell';
import { fetchReadableUrlApi, parseDocumentFile } from '@/domains/workflow/lib/api/extensions';
import { uploadFile } from '@/domains/workflow/lib/api/files';
import { getNodeDef } from '@/domains/workflow/lib/constants';
import { resolveWorkflowConnections } from '@/domains/workflow/lib/executionGraph';
import { saveUploadedIoFile } from '@/domains/workflow/lib/ioImageFiles';
import { buildIoFilePatch, readIoNodeFiles } from '@/domains/workflow/lib/ioNodeFiles';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { expandAiInputSlots, type InputOrderMap, readInputOrder } from '@/domains/workflow/lib/store/helpers';
import { MenuGroup, MenuItem } from '@/ui/MenuPrimitives';
import { TextComposer } from '@/ui/TextComposer';
import { addIoFiles } from '../lib/addIoFiles';
import FileSourceButton from './FileSourceButton';
import { fileRawStore, uploadUrlStore } from './nodes/io/fileRawStore';
import {
  NodeAttachmentChip,
  NodeAttachmentStrip,
  NodeAttachmentThumbnail,
  NodeInputAttachments,
} from './nodes/WorkflowContentPrimitives';
import './stylePanelExtensions.css';

const ALLOWED_EXTENSIONS =
  /\.(png|jpg|jpeg|gif|webp|avif|bmp|svg|mp4|webm|mov|mkv|mp3|wav|ogg|aac|flac|pdf|docx|txt|md|markdown|json|csv|tsv|log|xml|html|css|js|ts|tsx|jsx|py|java|c|cpp|h|hpp|cs|go|rs|php|rb|sh|bat|ps1|yaml|yml)$/i;
const TEXT_EXTENSIONS =
  /\.(pdf|txt|md|markdown|json|csv|tsv|log|xml|html|css|js|ts|tsx|jsx|py|java|c|cpp|h|hpp|cs|go|rs|php|rb|sh|bat|ps1|yaml|yml)$/i;
const STRUCTURED_DOC_EXTENSIONS = /\.(docx|csv|tsv)$/i;
const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PDF_EXTENSION = /\.pdf$/i;
const PDF_FALLBACK_MESSAGE = '该 PDF 为扫描件或加密压缩格式，请先转为图片或 Markdown/TXT 导入';
const IMAGE_EXTENSIONS = /\.(png|jpg|jpeg|gif|webp|avif|bmp|svg)$/i;
const VIDEO_EXTENSIONS = /\.(mp4|webm|mov|mkv)$/i;
const AUDIO_EXTENSIONS = /\.(mp3|wav|ogg|aac|flac)$/i;

type FileKind = 'image' | 'video' | 'audio' | 'other';
const KIND_ORDER: Record<FileKind, number> = { image: 0, video: 1, audio: 2, other: 3 };

interface FileThumb {
  _id: number;
  name: string;
  kind: FileKind;
  thumbnail: string;
  objectUrl: string;
  uploadedUrl?: string;
}
type InputThumb = {
  id: string;
  type: 'text' | 'image' | 'video' | 'audio';
  label: string;
  value: string;
  sourceNodeId: string;
  edgeId: string;
};

function isPersistentFileUrl(value: unknown) {
  const str = String(value || '');
  return /^(\/api\/|https?:\/\/|data:)/.test(str);
}

function buildPersistentContentSignature(value: unknown) {
  if (!Array.isArray(value)) return '';
  return value.map((item) => (isPersistentFileUrl(item) ? String(item) : '')).join('\u0001');
}

function buildStringArraySignature(value: unknown) {
  if (!Array.isArray(value)) return '';
  return value.map((item) => String(item || '')).join('\u0001');
}

function classifyFile(file: File): FileKind {
  if (IMAGE_EXTENSIONS.test(file.name) || file.type.startsWith('image/')) return 'image';
  if (VIDEO_EXTENSIONS.test(file.name) || file.type.startsWith('video/')) return 'video';
  if (AUDIO_EXTENSIONS.test(file.name) || file.type.startsWith('audio/')) return 'audio';
  return 'other';
}

function decodePdfBytes(bytes: number[]): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  const arr = new Uint8Array(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(arr);
  } catch {
    return new TextDecoder('latin1').decode(arr);
  }
}

function decodePdfLiteralString(raw: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      bytes.push(raw.charCodeAt(i) & 0xff);
      continue;
    }
    const next = raw[i + 1];
    if (next === undefined) break;
    i += 1;
    if (next === '\r') {
      if (raw[i + 1] === '\n') i += 1;
      continue;
    }
    if (next === '\n') continue;
    if (next === 'n') bytes.push(10);
    else if (next === 'r') bytes.push(13);
    else if (next === 't') bytes.push(9);
    else if (next === 'b') bytes.push(8);
    else if (next === 'f') bytes.push(12);
    else if (next >= '0' && next <= '7') {
      let oct = next;
      if (raw[i + 1] >= '0' && raw[i + 1] <= '7') {
        oct += raw[i + 1];
        i += 1;
      }
      if (raw[i + 1] >= '0' && raw[i + 1] <= '7') {
        oct += raw[i + 1];
        i += 1;
      }
      bytes.push(Number.parseInt(oct, 8) & 0xff);
    } else {
      bytes.push(next.charCodeAt(0) & 0xff);
    }
  }
  return decodePdfBytes(bytes);
}

function decodePdfHexString(hex: string): string {
  const cleaned = hex.replace(/\s+/g, '');
  if (!cleaned || /[^0-9a-fA-F]/.test(cleaned)) return '';
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 2) {
    bytes.push(Number.parseInt(padded.slice(i, i + 2), 16));
  }
  return decodePdfBytes(bytes);
}

function readPdfLiteralAt(source: string, openIdx: number): { text: string; nextIdx: number } {
  let depth = 0;
  let i = openIdx;
  let content = '';
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\' && i + 1 < source.length) {
      content += ch + source[i + 1];
      i += 2;
      continue;
    }
    if (ch === '(') {
      if (depth > 0) content += ch;
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === ')') {
      depth -= 1;
      i += 1;
      if (depth === 0) break;
      content += ch;
      continue;
    }
    if (depth > 0) content += ch;
    i += 1;
  }
  return { text: decodePdfLiteralString(content), nextIdx: i };
}

function extractPdfPlainText(arrayBuffer: ArrayBuffer): string {
  const source = new TextDecoder('latin1').decode(new Uint8Array(arrayBuffer));
  const blocks = source.match(/BT\b[\s\S]*?\bET\b/g);
  if (!blocks || blocks.length === 0) return '';

  const lines: string[] = [];
  for (const block of blocks) {
    let buffer = '';
    let i = 0;
    while (i < block.length) {
      const ch = block[i];
      if (ch === '(') {
        const { text, nextIdx } = readPdfLiteralAt(block, i);
        const rest = block.slice(nextIdx, nextIdx + 12);
        if (/^\s*(?:Tj|'|")/.test(rest)) {
          buffer += text;
          if (/^\s*['"]/.test(rest)) {
            lines.push(buffer);
            buffer = '';
          }
        }
        i = nextIdx;
        continue;
      }
      if (ch === '<' && block[i + 1] !== '<') {
        const closeIdx = block.indexOf('>', i + 1);
        if (closeIdx > i) {
          const rest = block.slice(closeIdx + 1, closeIdx + 13);
          if (/^\s*(?:Tj|'|")/.test(rest)) {
            buffer += decodePdfHexString(block.slice(i + 1, closeIdx));
          }
          i = closeIdx + 1;
          continue;
        }
      }
      if (ch === '[') {
        let j = i + 1;
        let segment = '';
        while (j < block.length && block[j] !== ']') {
          if (block[j] === '(') {
            const { text, nextIdx } = readPdfLiteralAt(block, j);
            segment += text;
            j = nextIdx;
            continue;
          }
          if (block[j] === '<' && block[j + 1] !== '<') {
            const closeIdx = block.indexOf('>', j + 1);
            if (closeIdx > j) {
              segment += decodePdfHexString(block.slice(j + 1, closeIdx));
              j = closeIdx + 1;
              continue;
            }
          }
          const numMatch = block.slice(j).match(/^-?\d+(?:\.\d+)?/);
          if (numMatch) {
            if (Number(numMatch[0]) <= -180 && segment && !segment.endsWith(' ')) segment += ' ';
            j += numMatch[0].length;
            continue;
          }
          j += 1;
        }
        if (block[j] === ']') {
          const rest = block.slice(j + 1, j + 10);
          if (/^\s*TJ\b/.test(rest)) buffer += segment;
          i = j + 1;
          continue;
        }
      }
      if (ch === 'T' && (block[i + 1] === '*' || block[i + 1] === 'd' || block[i + 1] === 'D') && buffer.trim()) {
        lines.push(buffer);
        buffer = '';
        i += 2;
        continue;
      }
      i += 1;
    }
    if (buffer.trim()) lines.push(buffer);
  }

  const rawText = lines
    .map((line) => line.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (rawText.length < 2) return '';
  const nonSpace = rawText.replace(/\s+/g, '');
  if (nonSpace.length < 2) return '';
  const readableMatches = nonSpace.match(
    /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffefA-Za-z0-9.,!?;:'"()[\]{}\-_/+@#%&*=<>~`]/g,
  );
  const readableCount = readableMatches?.length ?? 0;
  if (readableCount / nonSpace.length < 0.72) return '';
  if (!/[\u4e00-\u9fffA-Za-z0-9]/.test(nonSpace)) return '';
  return rawText;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function formatParsedDocNotice(parsed: {
  format: 'docx' | 'csv' | 'tsv' | 'text';
  rowCount?: number;
  charCount: number;
}): string {
  if (parsed.format === 'docx') {
    return `已解析 Word 文档（${parsed.charCount.toLocaleString('zh-CN')} 字）`;
  }
  if (parsed.format === 'csv' || parsed.format === 'tsv') {
    const label = parsed.format.toUpperCase();
    if (typeof parsed.rowCount === 'number' && Number.isFinite(parsed.rowCount)) {
      return `已解析 ${label}（${parsed.rowCount.toLocaleString('zh-CN')} 行）`;
    }
    return `已解析 ${label}（${parsed.charCount.toLocaleString('zh-CN')} 字）`;
  }
  return `已解析文档（${parsed.charCount.toLocaleString('zh-CN')} 字）`;
}

function sortFilesByOrder(files: FileThumb[], fileOrder: number[]) {
  const orderMap = new Map(fileOrder.map((id, i) => [id, i]));
  return [...files].sort((a, b) => {
    const kd = (KIND_ORDER[a.kind] ?? 99) - (KIND_ORDER[b.kind] ?? 99);
    if (kd !== 0) return kd;
    const ai = orderMap.get(a._id);
    const bi = orderMap.get(b._id);
    if (ai !== undefined && bi !== undefined) return ai - bi;
    if (ai !== undefined) return -1;
    if (bi !== undefined) return 1;
    return 0;
  });
}

export default function IoStylePanel() {
  const nodes = useWorkflowStore((s) => s.nodes);
  const canvasEdges = useWorkflowStore((s) => s.edges);
  const edges = useMemo(() => resolveWorkflowConnections(nodes, canvasEdges), [nodes, canvasEdges]);
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const nodeOutputs = useWorkflowStore((s) => s.nodeOutputs);

  // Only show panel when exactly one panel-capable node is selected across all types
  const ioNode = (() => {
    const selectedPanelNodes = nodes.filter((n) => n.selected && (n.type === 'io' || n.type === 'ai'));
    if (selectedPanelNodes.length !== 1) return null;
    return selectedPanelNodes[0].type === 'io' ? selectedPanelNodes[0] : null;
  })();
  const selectedNodeId = ioNode?.id;
  const nodeData = (ioNode?.data || {}) as Record<string, unknown>;
  const hasUpstream = !!selectedNodeId && edges.some((e) => e.target === selectedNodeId);

  const [srcDraggedIdx, setSrcDraggedIdx] = useState<number | null>(null);
  const [srcDragOverIdx, setSrcDragOverIdx] = useState<number | null>(null);
  const [openPopover, setOpenPopover] = useState<'url' | 'vars' | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [fetchingUrl, setFetchingUrl] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [docNotice, setDocNotice] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const typeGroupsRef = useRef<typeof inputGroups>({});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const urlAbortRef = useRef<AbortController | null>(null);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setOpenPopover(null);
    setUrlError(null);
    setDocNotice(null);
    setCopiedToken(null);
    urlAbortRef.current?.abort();
    urlAbortRef.current = null;
    setFetchingUrl(false);
  }, [selectedNodeId]);

  useEffect(
    () => () => {
      urlAbortRef.current?.abort();
    },
    [],
  );

  const [textValue, setTextValue] = useState('');
  const [files, setFiles] = useState<FileThumb[]>([]);
  // Refs to avoid stale closures in syncTimer (external changes via drop/paste
  // can arrive between effect creation and timer fire)
  const filesRef = useRef(files);
  filesRef.current = files;
  const textValueRef = useRef(textValue);
  textValueRef.current = textValue;
  const selectedNodeIdRef = useRef(selectedNodeId);
  selectedNodeIdRef.current = selectedNodeId;

  const setData = useCallback(
    (patch: Record<string, unknown>) => {
      if (selectedNodeId) updateNodeData(selectedNodeId, patch);
    },
    [selectedNodeId, updateNodeData],
  );

  // Detect when data.content is in execution-origin format (text + URLs mixed,
  // no _fileKinds metadata) and needs migration to upstream IO format.
  const needsMigration = useMemo(() => {
    if (hasUpstream) return false;
    const content = nodeData.content;
    if (!Array.isArray(content) || content.length === 0) return false;
    const fileKinds = (nodeData._fileKinds as string[]) || [];
    // Execution-origin data: _fileKinds is empty or shorter than content
    if (fileKinds.length === 0 || fileKinds.length < content.length) return true;
    // Content contains plain-text items mixed with file URLs
    return content.some((item) => {
      const s = String(item);
      return s.trim() && !/^(https?:\/\/|\/api\/|data:|blob:)/.test(s);
    });
  }, [hasUpstream, nodeData.content, nodeData._fileKinds]);

  // Migrate execution-format data.content to upstream IO format:
  // extract text → data.text, split file URLs → data.content with proper _fileKinds.
  const migrateContent = useCallback(() => {
    const storedFiles = readIoNodeFiles(nodeData);
    const media = [];
    const textParts = [];
    for (const file of storedFiles) {
      if (!file.src || /^(https?:\/\/|\/api\/|data:|blob:)/.test(file.src)) media.push(file);
      else textParts.push(file.src);
    }
    const existingText = String(nodeData.text || '');
    const preservedText = /^(https?:\/\/|\/api\/|data:|blob:)/.test(existingText) ? '' : existingText;

    setData({
      text: textParts.length ? textParts.join('\n') : preservedText,
      ...buildIoFilePatch(media),
    });
  }, [nodeData, setData]);

  // Run migration when transitioning from midstream to upstream
  useEffect(() => {
    if (needsMigration) migrateContent();
  }, [needsMigration, migrateContent]);

  const buildFilesFromData = useCallback(() => {
    const fileIds: number[] = (nodeData._fileIds as number[]) || [];
    const fileKinds: string[] = (nodeData._fileKinds as string[]) || [];
    const fileNames: string[] = (nodeData._fileNames as string[]) || [];
    const contentArr = Array.isArray(nodeData.content) ? (nodeData.content as string[]) : [];

    // Iterate by _fileIds when available (normal path); fall back to content
    // length for migration path where _fileIds is intentionally empty.
    const count = fileIds.length > 0 ? fileIds.length : contentArr.length;

    return Array.from({ length: count }, (_, idx) => {
      const fid = fileIds[idx] ?? -1;
      const rec = fid >= 0 ? fileRawStore.get(fid) : undefined;
      const entry = contentArr[idx] || '';

      // When content is an empty placeholder (drop/paste before upload completes),
      // we still produce the entry — rendering falls back to objectUrl for thumbnails.
      let kind: FileKind = (fileKinds[idx] as FileKind) || 'other';
      if (kind === 'other') {
        if (entry.startsWith('data:video/') || /\.(mp4|webm|mov|mkv|m4v)(\?|$)/i.test(entry)) kind = 'video';
        else if (entry.startsWith('data:audio/') || /\.(mp3|wav|ogg|aac|flac|m4a)(\?|$)/i.test(entry)) kind = 'audio';
        else kind = 'image';
      }
      return {
        _id: fid,
        name: fileNames[idx] || rec?.name || '',
        kind,
        thumbnail: entry,
        objectUrl: rec?.objectUrl || '',
      };
    }).filter((f) => f._id >= 0 || f.thumbnail) as FileThumb[];
  }, [nodeData._fileIds, nodeData._fileKinds, nodeData._fileNames, nodeData.content]);

  // Initialize local state when the selected node or upstream status changes
  useEffect(() => {
    if (hasUpstream) return;
    setTextValue(String(nodeData.text || ''));
    setFiles(buildFilesFromData());
  }, [selectedNodeId, hasUpstream, nodeData.text, buildFilesFromData]);

  const persistentContentSignature = buildPersistentContentSignature(nodeData.content);
  const fileNamesSignature = buildStringArraySignature(nodeData._fileNames);
  // Include _fileIds length so external additions (e.g. drop/paste on same node) trigger re-sync
  const fileIdsLen = Array.isArray(nodeData._fileIds) ? (nodeData._fileIds as number[]).length : 0;

  useEffect(() => {
    if (hasUpstream) return;
    if (syncTimerRef.current !== null) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      const currentFiles = filesRef.current;
      const currentTextValue = textValueRef.current;
      const currentSelectedNodeId = selectedNodeIdRef.current;
      if (!currentSelectedNodeId) return;

      // Read latest node data from store (not closure) to avoid overwriting
      // content written by addFilesToCanvas or scheduleContentFlush.
      const storeState = useWorkflowStore.getState();
      const latestNode = storeState.nodes.find((n) => n.id === currentSelectedNodeId);
      const latestData = (latestNode?.data || {}) as Record<string, unknown>;
      const existingContent: string[] = Array.isArray(latestData.content) ? (latestData.content as string[]) : [];
      const existingNames: string[] = Array.isArray(latestData._fileNames) ? (latestData._fileNames as string[]) : [];
      const existingIds = Array.isArray(latestData._fileIds) ? latestData._fileIds : [];

      const sorted = sortFilesByOrder(currentFiles, (latestData._fileOrder as number[]) || []);
      const fileUrls: string[] = sorted.map((f) => {
        const serverUrl = uploadUrlStore.get(f._id);
        if (serverUrl) return serverUrl;
        return f._id < 0 ? f.thumbnail : existingContent[existingIds.indexOf(f._id)] || '';
      });
      const fileNames = sorted.map((f) => f.name || existingNames[existingIds.indexOf(f._id)] || '');
      const patch = {
        text: currentTextValue || '',
        content: fileUrls,
        _fileIds: sorted.filter((f) => f._id >= 0).map((f) => f._id),
        _fileKinds: sorted.map((f) => f.kind),
        _fileNames: fileNames,
      };
      const changed = Object.entries(patch).some(([key, value]) => {
        const existing = latestData[key];
        return Array.isArray(value)
          ? !Array.isArray(existing) ||
              existing.length !== value.length ||
              value.some((item, i) => item !== existing[i])
          : value !== existing;
      });
      if (changed) setData(patch);
    }, 300);
    return () => {
      if (syncTimerRef.current !== null) clearTimeout(syncTimerRef.current);
    };
  }, [textValue, files, persistentContentSignature, fileNamesSignature, fileIdsLen]);

  // ── file ops ──
  const isPdfFile = (file: File) => PDF_EXTENSION.test(file.name) || file.type === 'application/pdf';
  const isStructuredDocFile = (file: File) =>
    STRUCTURED_DOC_EXTENSIONS.test(file.name) ||
    file.type === DOCX_MIME_TYPE ||
    file.type === 'text/csv' ||
    file.type === 'text/tab-separated-values';
  const isTextFile = (file: File) =>
    TEXT_EXTENSIONS.test(file.name) || file.type.startsWith('text/') || file.type === 'application/json';
  const handleFileUpload = async (fileList: FileList) => {
    const targetNodeId = selectedNodeIdRef.current;
    const newFiles: FileThumb[] = [];
    for (const file of Array.from(fileList)) {
      if (
        !ALLOWED_EXTENSIONS.test(file.name) &&
        !file.type.startsWith('image/') &&
        !file.type.startsWith('video/') &&
        !file.type.startsWith('audio/') &&
        !file.type.startsWith('text/') &&
        file.type !== 'application/pdf' &&
        file.type !== DOCX_MIME_TYPE
      )
        continue;
      if (isPdfFile(file)) {
        try {
          const buffer = await file.arrayBuffer();
          const extracted = extractPdfPlainText(buffer);
          if (!extracted) {
            setDocNotice(PDF_FALLBACK_MESSAGE);
            continue;
          }
          if (selectedNodeIdRef.current !== targetNodeId) continue;
          const prev = textValueRef.current;
          const nextText = `${prev}${prev ? '\n' : ''}[${file.name}]\n${extracted}\n`;
          setTextValue(nextText);
          textValueRef.current = nextText;
          if (targetNodeId) updateNodeData(targetNodeId, { text: nextText });
          setDocNotice(`已解析 PDF 文档（${extracted.length.toLocaleString('zh-CN')} 字）`);
        } catch {
          setDocNotice(PDF_FALLBACK_MESSAGE);
        }
        continue;
      }
      if (isStructuredDocFile(file)) {
        setDocNotice(`正在解析 ${file.name}…`);
        try {
          const buffer = await file.arrayBuffer();
          const dataBase64 = arrayBufferToBase64(buffer);
          const parsed = await parseDocumentFile({ fileName: file.name, dataBase64 });
          if (selectedNodeIdRef.current !== targetNodeId) continue;
          const extracted = String(parsed.text || '').trim();
          if (!extracted) {
            setDocNotice(`未能从 ${file.name} 提取到有效文本内容`);
            continue;
          }
          const prev = textValueRef.current;
          const nextText = `${prev}${prev ? '\n' : ''}[${file.name}]\n${extracted}\n`;
          setTextValue(nextText);
          textValueRef.current = nextText;
          if (targetNodeId) updateNodeData(targetNodeId, { text: nextText });
          setDocNotice(formatParsedDocNotice(parsed));
        } catch (err) {
          if (selectedNodeIdRef.current !== targetNodeId) continue;
          setDocNotice(
            err instanceof Error && err.message ? `解析 ${file.name} 失败：${err.message}` : `解析 ${file.name} 失败`,
          );
        }
        continue;
      }
      if (isTextFile(file)) {
        setDocNotice(null);
        const text = await file.text();
        if (selectedNodeIdRef.current !== targetNodeId) continue;
        setTextValue((prev) => `${prev}${prev ? '\n' : ''}[${file.name}]\n${text}\n`);
        continue;
      }
      const kind = classifyFile(file);
      const thumbnail = kind === 'image' ? await createThumbnailFromBlob(file).catch(() => '') : '';
      // Avoid reading large video/audio files into renderer heap as base64; uploadFile persists them to disk.
      const base64 =
        kind === 'image'
          ? await new Promise<string>((r) => {
              const reader = new FileReader();
              reader.onload = () => r(String(reader.result));
              reader.readAsDataURL(file);
            })
          : '';
      const id = fileRawStore.add(file, file.name, base64);
      const entry: FileThumb = {
        _id: id,
        name: file.name,
        kind,
        thumbnail,
        objectUrl: fileRawStore.getObjectUrl(id) || '',
      };
      newFiles.push(entry);
      // Upload to backend for persistence across page refreshes
      uploadFile(file)
        .then((result) => {
          if (result.success && result.url) {
            saveUploadedIoFile(id, result.url, result.fileName || file.name);
            // trigger sync timer via files reference change so it picks up the URL
            setFiles((prev) => [...prev]);
          }
        })
        .catch(() => {
          /* upload failed, blob URL fallback is fine */
        });
    }
    if (newFiles.length > 0) setFiles((prev) => [...prev, ...newFiles]);
  };
  const removeFile = useCallback((idx: number) => {
    setFiles((prev) => {
      const entry = prev[idx];
      if (entry && entry._id >= 0) fileRawStore.remove(entry._id);
      return prev.filter((_, i) => i !== idx);
    });
  }, []);

  // ═══ V3-STYLE UPSTREAM INPUTS (slot expansion, same as AiStylePanel) ═══
  const rawInputs: InputThumb[] = selectedNodeId
    ? expandAiInputSlots(selectedNodeId, edges, nodes).map((slot) => {
        const { sourceNode, type: finalType, value } = resolveStylePanelInput(slot, nodes, edges, nodeOutputs);

        const label =
          slot.sourceNodeType === 'io' && slot.type === 'text'
            ? '文本'
            : slot.sourceNodeType === 'io'
              ? `文件${(slot.fileIdx ?? 0) + 1}`
              : sourceNode?.type || '?';

        return {
          id: slot.id,
          type: finalType as InputThumb['type'],
          label,
          value,
          sourceNodeId: slot.sourceNodeId,
          edgeId: slot.edgeId,
        };
      })
    : [];

  const TYPE_ORDER_KEYS = ['text', 'image', 'video', 'audio'] as const;

  // ── type-grouped per-file items (upstream mode) ──
  const inputGroups = useMemo(() => {
    const groups: Record<
      string,
      {
        sourceNodeId: string;
        sourceNodeLabel: string;
        items: { id: string; edgeId: string; value: string; label: string; type: string }[];
      }[]
    > = {};
    const inputOrder = readInputOrder(ioNode);

    // Sort rawInputs: type group order → within type, order by inputOrder[type]
    const edgeOrderMap = new Map<string, number>();
    for (const type of TYPE_ORDER_KEYS) {
      const order = inputOrder[type];
      if (order) {
        order.forEach((eid, i) => {
          edgeOrderMap.set(eid, i);
        });
      }
    }

    for (const type of TYPE_ORDER_KEYS) {
      const typeInputs = rawInputs
        .filter((x) => x.type === type)
        .sort(
          (a, b) =>
            (edgeOrderMap.get(a.edgeId) ?? Number.POSITIVE_INFINITY) -
            (edgeOrderMap.get(b.edgeId) ?? Number.POSITIVE_INFINITY),
        );
      if (typeInputs.length === 0) continue;

      const nodeGroups: (typeof groups)[string] = [];
      let currentGroup: (typeof nodeGroups)[number] | null = null;

      for (const input of typeInputs) {
        if (!currentGroup || currentGroup.sourceNodeId !== input.sourceNodeId) {
          const src = nodes.find((n) => n.id === input.sourceNodeId);
          const srcDef = getNodeDef(src?.type || '');
          const srcData = src?.data as Record<string, unknown> | undefined;
          const nodeLabel =
            (typeof srcData?.label === 'string' ? srcData.label : '') || srcDef?.label || input.sourceNodeId;
          currentGroup = { sourceNodeId: input.sourceNodeId, sourceNodeLabel: nodeLabel, items: [] };
          nodeGroups.push(currentGroup);
        }
        currentGroup.items.push({
          id: input.id,
          edgeId: input.edgeId,
          value: input.value,
          label: input.label,
          type: input.type,
        });
      }

      groups[type] = nodeGroups;
    }

    return groups;
  }, [rawInputs, nodes, ioNode]);

  typeGroupsRef.current = inputGroups;

  const handleGroupReorder = useCallback(
    (type: string, fromIdx: number, toIdx: number) => {
      const group = typeGroupsRef.current[type];
      if (!group || group.length === 0 || fromIdx === toIdx) return;
      const reordered = [...group.map((e) => e.items[0]?.edgeId || '')];
      const [moved] = reordered.splice(fromIdx, 1);
      reordered.splice(toIdx, 0, moved);

      const currentOrder = readInputOrder(ioNode);
      const newOrder: InputOrderMap = {};
      for (const t of TYPE_ORDER_KEYS) {
        if (t === type) newOrder[t] = reordered;
        else if (typeGroupsRef.current[t]) newOrder[t] = typeGroupsRef.current[t].map((e) => e.items[0]?.edgeId || '');
      }
      if (currentOrder._legacy) newOrder._legacy = currentOrder._legacy;

      setData({ inputOrder: newOrder });
    },
    [ioNode, setData],
  );

  // source mode: sort user files (V3-style)
  const fileOrder: number[] = (nodeData._fileOrder as number[]) || [];
  const sortedFiles = useMemo(() => sortFilesByOrder(files, fileOrder), [files, fileOrder]);

  const handleFetchUrl = useCallback(async () => {
    if (!selectedNodeId || fetchingUrl) return;
    const trimmed = urlInput.trim();
    if (!trimmed) {
      setUrlError('请输入网页链接');
      return;
    }
    if (!/^https?:\/\//i.test(trimmed)) {
      setUrlError('仅支持 http:// 或 https:// 网页链接');
      return;
    }

    urlAbortRef.current?.abort();
    const controller = new AbortController();
    urlAbortRef.current = controller;
    const targetNodeId = selectedNodeId;

    setFetchingUrl(true);
    setUrlError(null);
    try {
      const res = await fetchReadableUrlApi(trimmed, undefined, controller.signal);
      if (controller.signal.aborted || selectedNodeIdRef.current !== targetNodeId) return;
      const heading = res.title?.trim() ? `# ${res.title.trim()}\n\n` : '';
      const formatted = `${heading}${res.content}`;
      const prev = textValueRef.current;
      const nextText = prev.trim() ? `${prev}\n\n${formatted}` : formatted;
      setTextValue(nextText);
      textValueRef.current = nextText;
      updateNodeData(targetNodeId, { text: nextText });
      setUrlInput('');
      setOpenPopover(null);
    } catch (err) {
      if (controller.signal.aborted) return;
      setUrlError(err instanceof Error && err.message ? err.message : '抓取网页正文失败，请检查链接');
    } finally {
      if (urlAbortRef.current === controller) {
        urlAbortRef.current = null;
        setFetchingUrl(false);
      }
    }
  }, [fetchingUrl, selectedNodeId, updateNodeData, urlInput]);

  const upstreamTextVars = useMemo(() => {
    const groups = inputGroups.text || [];
    const vars: Array<{ token: string; description: string }> = [];
    const seenTokens = new Set<string>();
    groups.forEach((group, idx) => {
      const indexToken = `{{${idx + 1}}}`;
      if (!seenTokens.has(indexToken)) {
        seenTokens.add(indexToken);
        vars.push({ token: indexToken, description: `第 ${idx + 1} 项 · ${group.sourceNodeLabel}` });
      }
      const cleanLabel = group.sourceNodeLabel.trim();
      if (cleanLabel) {
        const namedToken = `{{${cleanLabel}}}`;
        if (!seenTokens.has(namedToken)) {
          seenTokens.add(namedToken);
          vars.push({ token: namedToken, description: `按节点名引用 · ${cleanLabel}` });
        }
      }
    });
    return vars;
  }, [inputGroups.text]);

  const templateQuickVars = useMemo(() => {
    if (upstreamTextVars.length > 0) return upstreamTextVars;
    const vars: Array<{ token: string; description: string }> = [
      { token: '{{1}}', description: '第 1 项上游文本' },
      { token: '{{2}}', description: '第 2 项上游文本' },
    ];
    const seen = new Set(vars.map((v) => v.token));
    for (const node of nodes) {
      if (node.id === selectedNodeId || (node.type !== 'io' && node.type !== 'ai')) continue;
      const label = typeof node.data?.label === 'string' ? node.data.label.trim() : '';
      if (!label) continue;
      const token = `{{${label}}}`;
      if (!seen.has(token)) {
        seen.add(token);
        vars.push({ token, description: `引用节点 · ${label}` });
      }
      if (vars.length >= 6) break;
    }
    return vars;
  }, [nodes, selectedNodeId, upstreamTextVars]);

  const insertTemplateToken = useCallback(
    (token: string) => {
      const textarea = textareaRef.current;
      const prev = textValueRef.current;
      let nextText: string;
      let nextCaret: number;
      if (textarea) {
        const start = textarea.selectionStart ?? prev.length;
        const end = textarea.selectionEnd ?? start;
        nextText = `${prev.slice(0, start)}${token}${prev.slice(end)}`;
        nextCaret = start + token.length;
      } else {
        nextText = `${prev}${token}`;
        nextCaret = nextText.length;
      }
      setTextValue(nextText);
      textValueRef.current = nextText;
      setData({ text: nextText });
      setOpenPopover(null);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      });
    },
    [setData],
  );

  const copyTemplateToken = useCallback((token: string) => {
    void navigator.clipboard?.writeText(token).catch(() => {});
    setCopiedToken(token);
    setTimeout(() => {
      setCopiedToken((current) => (current === token ? null : current));
    }, 1400);
  }, []);

  if (!ioNode) return null;

  const attachments = (
    <>
      {hasUpstream && rawInputs.length > 0 && (
        <NodeInputAttachments
          groups={inputGroups}
          onReorder={handleGroupReorder}
          resolveThumbnail={inferImageThumbnailUrl}
        />
      )}

      {/* ── SOURCE MODE: user-uploaded file chips ── */}
      {!hasUpstream && (
        <NodeAttachmentStrip
          aria-label="上传附件"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFileUpload(e.dataTransfer.files);
          }}
        >
          {sortedFiles.map((f, idx) => (
            <NodeAttachmentChip
              key={f._id >= 0 ? f._id : `p${idx}`}
              draggable
              onDragStart={(e) => {
                setSrcDraggedIdx(idx);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(f._id));
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                setSrcDragOverIdx(idx);
              }}
              onDragLeave={() => setSrcDragOverIdx(null)}
              onDrop={(e) => {
                e.preventDefault();
                if (srcDraggedIdx !== null && srcDraggedIdx !== idx) {
                  const current = sortedFiles;
                  if (current.length > 0) {
                    const reordered = current.map((x) => x._id);
                    const [moved] = reordered.splice(srcDraggedIdx, 1);
                    reordered.splice(idx, 0, moved);
                    setData({ _fileOrder: reordered });
                  }
                  setSrcDraggedIdx(null);
                  setSrcDragOverIdx(null);
                } else {
                  setSrcDraggedIdx(null);
                  setSrcDragOverIdx(null);
                }
              }}
              onDragEnd={() => {
                setSrcDraggedIdx(null);
                setSrcDragOverIdx(null);
              }}
              dragging={srcDraggedIdx === idx}
              dropTarget={srcDragOverIdx === idx}
              title={f.name || '暂无内容（拖动可调整顺序）'}
            >
              <NodeAttachmentThumbnail type={f.kind} src={f.objectUrl || f.thumbnail} label={f.name} compact />
              <span className="workflow-attachment-label" title={f.name}>
                {f.name || '?'}
              </span>
              <button
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  const realIdx = files.findIndex((x) => x._id === f._id);
                  if (realIdx >= 0) removeFile(realIdx);
                }}
                type="button"
                className="workflow-attachment-remove"
                aria-label={`移除 ${f.name || '附件'}`}
                title="移除"
              >
                ×
              </button>
            </NodeAttachmentChip>
          ))}
          {selectedNodeId && (
            <div className="io-header-tools nodrag">
              <FileSourceButton
                className="node-v2-secondary-button nodrag"
                label="添加文件（支持 PDF / Word (.docx) / CSV / TXT / MD 及图片音视频）"
                onLocal={() => fileInputRef.current?.click()}
                assetLimit={48}
                onAssets={(assets) => addIoFiles(selectedNodeId, assets)}
              >
                添加文件
              </FileSourceButton>
              <StylePanelPopoverButton
                icon={fetchingUrl ? <SpinnerGap size={14} className="style-panel-spin" /> : <Globe size={14} />}
                label="抓取网页"
                iconOnly
                title={fetchingUrl ? '正在抓取网页正文…' : '抓取网页正文到文本'}
                open={openPopover === 'url'}
                onToggle={() => {
                  setUrlError(null);
                  setOpenPopover(openPopover === 'url' ? null : 'url');
                }}
              >
                <div className="style-panel-url-form">
                  <div className="style-panel-url-row">
                    <input
                      type="url"
                      aria-label="网页链接"
                      className="style-panel-url-input nodrag"
                      placeholder="粘贴 https:// 网页链接..."
                      value={urlInput}
                      disabled={fetchingUrl}
                      onChange={(e) => {
                        setUrlInput(e.target.value);
                        if (urlError) setUrlError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleFetchUrl();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="style-panel-primary-btn"
                      disabled={fetchingUrl}
                      onClick={() => void handleFetchUrl()}
                    >
                      {fetchingUrl ? '抓取中…' : '抓取正文'}
                    </button>
                  </div>
                  {urlError && (
                    <p className="style-panel-inline-feedback" data-tone="error" role="alert">
                      {urlError}
                    </p>
                  )}
                </div>
              </StylePanelPopoverButton>
              {upstreamTextVars.length > 0 && (
                <StylePanelPopoverButton
                  icon={<BracketsCurly size={14} />}
                  label="{{变量}}"
                  iconOnly
                  title="插入模板变量"
                  open={openPopover === 'vars'}
                  onToggle={() => setOpenPopover(openPopover === 'vars' ? null : 'vars')}
                >
                  <div className="style-panel-popover-compact">
                    <MenuGroup label="插入模板变量">
                      <div className="style-panel-optimizer-list">
                        {templateQuickVars.map((item) => (
                          <MenuItem key={item.token} onClick={() => insertTemplateToken(item.token)}>
                            <span className="style-panel-var-token">{item.token}</span>
                            <span className="style-panel-optimizer-hint">{item.description}</span>
                          </MenuItem>
                        ))}
                      </div>
                    </MenuGroup>
                  </div>
                </StylePanelPopoverButton>
              )}
            </div>
          )}
        </NodeAttachmentStrip>
      )}
    </>
  );

  return (
    <WorkflowStylePanelShell attachments={attachments}>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,video/*,audio/*,text/*,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.pdf,.docx,.csv,.tsv,.txt,.md,.markdown,.json,.xml,.html,.css,.js,.ts,.tsx,.jsx,.py,.java,.c,.cpp,.h,.hpp,.cs,.go,.rs,.php,.rb,.sh,.bat,.ps1,.yaml,.yml,.log"
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files) void handleFileUpload(e.target.files);
          e.target.value = '';
        }}
      />

      {docNotice && (
        <div className="style-panel-notice-bar nodrag" role="status">
          <span>{docNotice}</span>
          <button
            type="button"
            className="style-panel-notice-dismiss"
            aria-label="关闭提示"
            title="关闭提示"
            onClick={() => setDocNotice(null)}
          >
            <X size={12} />
          </button>
        </div>
      )}

      {/* ── Text area ── */}
      {!hasUpstream && (
        <TextComposer
          className="node-text-composer"
          label="IO 文本内容"
          textareaProps={{
            ref: textareaRef,
            className: 'nodrag nowheel',
            value: textValue,
            onChange: (e) => setTextValue(e.target.value),
            placeholder: '输入文本内容...',
            onPointerDown: (e) => e.stopPropagation(),
          }}
        />
      )}

      {/* ── Upstream locked indicator ── */}
      {hasUpstream && (
        <div className="style-panel-upstream-bar nodrag">
          <span>上游 {rawInputs.length} 项数据，锁定中</span>
          {upstreamTextVars.length > 0 && (
            <StylePanelPopoverButton
              icon={<BracketsCurly size={15} />}
              label="{{变量}}"
              valueHint={copiedToken ? '已复制' : undefined}
              open={openPopover === 'vars'}
              onToggle={() => setOpenPopover(openPopover === 'vars' ? null : 'vars')}
            >
              <div className="style-panel-popover-compact">
                <MenuGroup label="点击复制上游文本变量">
                  <div className="style-panel-optimizer-list">
                    {upstreamTextVars.map((item) => (
                      <MenuItem key={item.token} onClick={() => copyTemplateToken(item.token)}>
                        <span className="style-panel-var-token">{item.token}</span>
                        <span className="style-panel-optimizer-hint">
                          {copiedToken === item.token ? '已复制' : item.description}
                        </span>
                      </MenuItem>
                    ))}
                  </div>
                </MenuGroup>
              </div>
            </StylePanelPopoverButton>
          )}
        </div>
      )}
    </WorkflowStylePanelShell>
  );
}
