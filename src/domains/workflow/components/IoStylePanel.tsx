import {
  BracketsCurly,
  CaretDown,
  FileText,
  Globe,
  Paperclip,
  PencilSimple,
  SpinnerGap,
  SplitVertical,
  X,
} from '@phosphor-icons/react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  consumePendingFileProject,
  normalizeCanvasProjectKey,
  saveCanvasProject,
} from '@/domains/image-studio/node-canvas/canvasProjectStorage';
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
import { createIoImageFileEntry, saveUploadedIoFile } from '@/domains/workflow/lib/ioImageFiles';
import { buildIoFilePatch, readIoNodeFiles } from '@/domains/workflow/lib/ioNodeFiles';
import { splitMixedIoNode } from '@/domains/workflow/lib/nodeExtensionActions';
import { getNodeVisualMeta, type NodeContentKind, resolveIoKind } from '@/domains/workflow/lib/nodeModality';
import { useWorkflowStore } from '@/domains/workflow/lib/store';
import { expandAiInputSlots, type InputOrderMap, readInputOrder } from '@/domains/workflow/lib/store/helpers';
import { MenuGroup, MenuItem } from '@/ui/MenuPrimitives';
import { TextComposer } from '@/ui/TextComposer';
import { addIoFiles } from '../lib/addIoFiles';
import {
  ALLOWED_EXTENSIONS,
  arrayBufferToBase64,
  buildPersistentContentSignature,
  buildStringArraySignature,
  classifyFile,
  DOCX_MIME_TYPE,
  extractPdfPlainText,
  type FileKind,
  type FileThumb,
  formatParsedDocNotice,
  PDF_EXTENSION,
  PDF_FALLBACK_MESSAGE,
  STRUCTURED_DOC_EXTENSIONS,
  sortFilesByOrder,
  TEXT_EXTENSIONS,
} from '../lib/ioDocumentParsing';
import FileSourceButton from './FileSourceButton';
import { IoMediaConsole } from './io-style-panel/IoMediaConsole';
import { fileRawStore, uploadUrlStore } from './nodes/io/fileRawStore';
import {
  NodeAttachmentChip,
  NodeAttachmentStrip,
  NodeAttachmentThumbnail,
  NodeInputAttachments,
} from './nodes/WorkflowContentPrimitives';
import './stylePanelExtensions.css';

const NodeCanvasEditorModal = lazy(() =>
  import('@/domains/image-studio/NodeCanvasEditorModal').then((module) => ({
    default: module.NodeCanvasEditorModal,
  })),
);

type InputThumb = {
  id: string;
  type: 'text' | 'image' | 'video' | 'audio';
  label: string;
  value: string;
  sourceNodeId: string;
  edgeId: string;
};

const DOC_ONLY_ACCEPT =
  'text/*,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.pdf,.docx,.csv,.tsv,.txt,.md,.markdown,.json,.xml,.html,.css,.js,.ts,.tsx,.jsx,.py,.java,.c,.cpp,.h,.hpp,.cs,.go,.rs,.php,.rb,.sh,.bat,.ps1,.yaml,.yml,.log';
const ALL_IO_ACCEPT = `image/*,video/*,audio/*,${DOC_ONLY_ACCEPT}`;

export default function IoStylePanel() {
  const nodes = useWorkflowStore((s) => s.nodes);
  const canvasEdges = useWorkflowStore((s) => s.edges);
  const edges = useMemo(() => resolveWorkflowConnections(nodes, canvasEdges), [nodes, canvasEdges]);
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const nodeOutputs = useWorkflowStore((s) => s.nodeOutputs);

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
  const [isSketchOpen, setIsSketchOpen] = useState(false);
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
    setIsSketchOpen(false);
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

  const needsMigration = useMemo(() => {
    if (hasUpstream) return false;
    const content = nodeData.content;
    if (!Array.isArray(content) || content.length === 0) return false;
    const fileKinds = (nodeData._fileKinds as string[]) || [];
    if (fileKinds.length === 0 || fileKinds.length < content.length) return true;
    return content.some((item) => {
      const s = String(item);
      return s.trim() && !/^(https?:\/\/|\/api\/|data:|blob:)/.test(s);
    });
  }, [hasUpstream, nodeData.content, nodeData._fileKinds]);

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

  useEffect(() => {
    if (needsMigration) migrateContent();
  }, [needsMigration, migrateContent]);

  const buildFilesFromData = useCallback(() => {
    const fileIds: number[] = (nodeData._fileIds as number[]) || [];
    const fileKinds: string[] = (nodeData._fileKinds as string[]) || [];
    const fileNames: string[] = (nodeData._fileNames as string[]) || [];
    const contentArr = Array.isArray(nodeData.content) ? (nodeData.content as string[]) : [];
    const count = fileIds.length > 0 ? fileIds.length : contentArr.length;

    return Array.from({ length: count }, (_, idx) => {
      const fid = fileIds[idx] ?? -1;
      const rec = fid >= 0 ? fileRawStore.get(fid) : undefined;
      const entry = contentArr[idx] || '';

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

  useEffect(() => {
    if (hasUpstream) return;
    setTextValue(String(nodeData.text || ''));
    setFiles(buildFilesFromData());
  }, [selectedNodeId, hasUpstream, nodeData.text, buildFilesFromData]);

  const persistentContentSignature = buildPersistentContentSignature(nodeData.content);
  const fileNamesSignature = buildStringArraySignature(nodeData._fileNames);
  const fileIdsLen = Array.isArray(nodeData._fileIds) ? (nodeData._fileIds as number[]).length : 0;

  useEffect(() => {
    if (hasUpstream) return;
    if (syncTimerRef.current !== null) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      const currentFiles = filesRef.current;
      const currentTextValue = textValueRef.current;
      const currentSelectedNodeId = selectedNodeIdRef.current;
      if (!currentSelectedNodeId) return;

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
      const patch: Record<string, unknown> = {
        text: currentTextValue || '',
        content: fileUrls,
        _fileIds: sorted.filter((f) => f._id >= 0).map((f) => f._id),
        _fileKinds: sorted.map((f) => f.kind),
        _fileNames: fileNames,
      };
      // Content-driven ioKind: lock on first input, clear immediately when empty
      if (!currentTextValue.trim() && sorted.length === 0) {
        patch.ioKind = undefined;
      } else if (!latestData.ioKind) {
        if (currentTextValue.trim() && sorted.length === 0) {
          patch.ioKind = 'text';
        } else if (!currentTextValue.trim() && sorted.length > 0) {
          const uniqueKinds = new Set(sorted.map((f) => f.kind));
          if (uniqueKinds.size === 1) {
            const onlyKind = Array.from(uniqueKinds)[0];
            if (onlyKind === 'image' || onlyKind === 'video' || onlyKind === 'audio') {
              patch.ioKind = onlyKind;
            }
          }
        }
      }
      const changed = Object.entries(patch).some(([key, value]) => {
        const existing = latestData[key];
        return Array.isArray(value)
          ? !Array.isArray(existing) ||
              existing.length !== value.length ||
              value.some((item, i) => item !== existing[i])
          : value !== existing;
      });
      if (changed) setData(patch);
    }, 240);
    return () => {
      if (syncTimerRef.current !== null) clearTimeout(syncTimerRef.current);
    };
  }, [textValue, files, persistentContentSignature, fileNamesSignature, fileIdsLen]);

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
    if (!targetNodeId) return;
    const currentNode = useWorkflowStore.getState().nodes.find((n) => n.id === targetNodeId);
    const existingKind = currentNode ? resolveIoKind(currentNode.data as Record<string, unknown>) : null;

    const extractedTexts: string[] = [];
    const mediaByKind: Record<'image' | 'video' | 'audio', FileThumb[]> = {
      image: [],
      video: [],
      audio: [],
    };
    const pendingUploads: Array<{ id: number; file: File; inTarget: boolean }> = [];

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
          extractedTexts.push(`[${file.name}]\n${extracted}`);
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
          extractedTexts.push(`[${file.name}]\n${extracted}`);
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
        extractedTexts.push(`[${file.name}]\n${text}`);
        continue;
      }
      const rawKind = classifyFile(file);
      const kind: 'image' | 'video' | 'audio' = rawKind === 'video' || rawKind === 'audio' ? rawKind : 'image';
      const thumbnail = kind === 'image' ? await createThumbnailFromBlob(file).catch(() => '') : '';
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
      mediaByKind[kind].push(entry);
      pendingUploads.push({ id, file, inTarget: false });
    }

    const presentKinds: NodeContentKind[] = [];
    if (extractedTexts.length > 0) presentKinds.push('text');
    for (const k of ['image', 'video', 'audio'] as const) {
      if (mediaByKind[k].length > 0) presentKinds.push(k);
    }
    if (presentKinds.length === 0) return;

    const targetKind: NodeContentKind = existingKind && existingKind !== 'mixed' ? existingKind : presentKinds[0];

    if (targetKind === 'text' && extractedTexts.length > 0) {
      const prev = textValueRef.current;
      const nextText = [prev, ...extractedTexts].filter(Boolean).join('\n');
      setTextValue(nextText);
      textValueRef.current = nextText;
      updateNodeData(targetNodeId, { ioKind: 'text', text: nextText });
    } else if (targetKind !== 'text' && mediaByKind[targetKind].length > 0) {
      const targetEntries = mediaByKind[targetKind];
      const targetIds = new Set(targetEntries.map((entry) => entry._id));
      for (const item of pendingUploads) {
        if (targetIds.has(item.id)) item.inTarget = true;
      }
      setFiles((prev) => [...prev, ...targetEntries]);
      const latest = useWorkflowStore.getState().nodes.find((n) => n.id === targetNodeId);
      const currentFiles = readIoNodeFiles((latest?.data || {}) as Record<string, unknown>);
      updateNodeData(targetNodeId, {
        ioKind: targetKind,
        ...buildIoFilePatch([
          ...currentFiles,
          ...targetEntries.map((entry, idx) => ({
            index: currentFiles.length + idx,
            id: entry._id,
            kind: entry.kind,
            name: entry.name,
            content: '',
            src: entry.objectUrl || '',
            thumbnail: entry.thumbnail,
          })),
        ]),
      });
    }

    // Route any mismatched kinds cleanly into sibling pure IO nodes below
    let siblingOffset = 1;
    const anchorPos = currentNode?.position ?? { x: 0, y: 0 };
    for (const kind of presentKinds) {
      if (kind === targetKind) continue;
      const pos = { x: Math.round(anchorPos.x), y: Math.round(anchorPos.y + siblingOffset * 320) };
      siblingOffset += 1;
      if (kind === 'text') {
        useWorkflowStore.getState().addNode('io', pos, {
          ioKind: 'text',
          text: extractedTexts.join('\n'),
        });
      } else {
        const entries = mediaByKind[kind];
        useWorkflowStore.getState().addNode('io', pos, {
          ioKind: kind,
          ...buildIoFilePatch(
            entries.map((entry, idx) => ({
              index: idx,
              id: entry._id,
              kind: entry.kind,
              name: entry.name,
              content: '',
              src: entry.objectUrl || '',
              thumbnail: entry.thumbnail,
            })),
          ),
        });
      }
    }

    if (presentKinds.length > 1 || (existingKind && existingKind !== 'mixed' && !presentKinds.includes(existingKind))) {
      setDocNotice('不同类型素材已自动分流到独立的同类型 IO 节点');
    }

    for (const upload of pendingUploads) {
      uploadFile(upload.file)
        .then((result) => {
          if (result.success && result.url) {
            saveUploadedIoFile(upload.id, result.url, result.fileName || upload.file.name);
            if (upload.inTarget) setFiles((prev) => [...prev]);
          }
        })
        .catch(() => {
          /* blob URL fallback */
        });
    }
  };

  const removeFile = useCallback(
    (idx: number) => {
      const nextFiles = filesRef.current.filter((_, i) => i !== idx);
      const entry = filesRef.current[idx];
      if (entry && entry._id >= 0) fileRawStore.remove(entry._id);
      setFiles(nextFiles);
      if (nextFiles.length === 0 && !textValueRef.current.trim()) {
        setData({
          ioKind: undefined,
          content: [],
          _fileIds: [],
          _fileKinds: [],
          _fileNames: [],
          _fileOrder: [],
          _thumbnails: {},
        });
      }
    },
    [setData],
  );

  const clearAllFiles = useCallback(() => {
    for (const entry of filesRef.current) {
      if (entry._id >= 0) fileRawStore.remove(entry._id);
    }
    setFiles([]);
    setData({
      ioKind: textValueRef.current.trim() ? 'text' : undefined,
      content: [],
      _fileIds: [],
      _fileKinds: [],
      _fileNames: [],
      _fileOrder: [],
      _thumbnails: {},
    });
  }, [setData]);

  const appendSketchImage = useCallback(
    async (file: File) => {
      if (!selectedNodeId) return;
      const { activeDocumentId } = useWorkflowStore.getState();
      const pendingProject = consumePendingFileProject(file);
      const uploaded = await uploadFile(file);
      if (!uploaded.success || !uploaded.url) throw new Error(uploaded.error || '草图上传失败。');

      const entry = await createIoImageFileEntry(file);
      const store = useWorkflowStore.getState();
      const node = store.nodes.find((item) => item.id === selectedNodeId && item.type === 'io');
      if (!node || store.activeDocumentId !== activeDocumentId) {
        fileRawStore.remove(entry.fileId);
        return;
      }
      const currentFiles = readIoNodeFiles(node.data);
      store.updateNodeData(selectedNodeId, {
        ioKind: 'image',
        ...buildIoFilePatch([
          ...currentFiles,
          {
            index: currentFiles.length,
            id: entry.fileId,
            kind: 'image',
            name: uploaded.fileName || entry.fileName,
            content: uploaded.url,
            src: uploaded.url,
          },
        ]),
      });
      if (pendingProject) {
        const normalized = normalizeCanvasProjectKey(uploaded.url);
        if (normalized) void saveCanvasProject({ ...pendingProject, key: normalized });
      }
    },
    [selectedNodeId],
  );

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
      updateNodeData(targetNodeId, { ioKind: 'text', text: nextText });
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
      setData({ ioKind: 'text', text: nextText });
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

  const ioKind = resolveIoKind(
    nodeData,
    rawInputs.map((item) => item.type),
  );
  const ioAccentColor = getNodeVisualMeta(
    'io',
    nodeData,
    rawInputs.map((item) => item.type),
  ).color;
  const isMediaOnlyIo = !hasUpstream && (ioKind === 'image' || ioKind === 'video' || ioKind === 'audio');
  const fileAccept =
    ioKind === 'image'
      ? 'image/*'
      : ioKind === 'video'
        ? 'video/*'
        : ioKind === 'audio'
          ? 'audio/*'
          : ioKind === 'text'
            ? DOC_ONLY_ACCEPT
            : ALL_IO_ACCEPT;

  const renderSourceAttachmentStrip = () =>
    sortedFiles.length > 0 ? (
      <NodeAttachmentStrip
        aria-label="上传附件"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void handleFileUpload(e.dataTransfer.files);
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
              }
              setSrcDraggedIdx(null);
              setSrcDragOverIdx(null);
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
      </NodeAttachmentStrip>
    ) : undefined;

  const shellAttachments =
    hasUpstream && rawInputs.length > 0 ? (
      <NodeInputAttachments
        groups={inputGroups}
        onReorder={handleGroupReorder}
        resolveThumbnail={inferImageThumbnailUrl}
      />
    ) : (
      (renderSourceAttachmentStrip() ??
      (isMediaOnlyIo ? (
        <span className="io-media-console__empty-hint">
          {ioKind === 'image'
            ? '拖入图片到此处，或点击下方添加'
            : ioKind === 'video'
              ? '拖入视频到此处，或点击下方添加'
              : '拖入音频到此处，或点击下方添加'}
        </span>
      ) : undefined))
    );

  const primaryImageSrc =
    ioKind === 'image' ? sortedFiles[0]?.objectUrl || sortedFiles[0]?.thumbnail || undefined : undefined;

  return (
    <>
      <WorkflowStylePanelShell
        compact={isMediaOnlyIo}
        accentColor={ioAccentColor}
        attachments={shellAttachments}
        onDragOver={
          !hasUpstream
            ? (e) => {
                if (e.dataTransfer.types.includes('Files')) e.preventDefault();
              }
            : undefined
        }
        onDrop={
          !hasUpstream
            ? (e) => {
                if (!e.dataTransfer.files.length) return;
                e.preventDefault();
                void handleFileUpload(e.dataTransfer.files);
              }
            : undefined
        }
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={fileAccept}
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

        {!hasUpstream && ioKind === 'mixed' && selectedNodeId && (
          <div className="style-panel-notice-bar nodrag" role="status">
            <span>旧版混合素材节点（包含多种类型），可一键拆分为独立同类型节点</span>
            <button type="button" className="style-panel-primary-btn" onClick={() => splitMixedIoNode(selectedNodeId)}>
              <SplitVertical size={12} weight="bold" aria-hidden="true" />
              <span>按类型拆分</span>
            </button>
          </div>
        )}

        {/* ── Dedicated Image / Video / Audio IO Console (compact, single-row, no nested box) ── */}
        {isMediaOnlyIo && selectedNodeId && (
          <IoMediaConsole
            nodeId={selectedNodeId}
            nodeLabel={String(nodeData.label || '').trim()}
            kind={ioKind}
            itemCount={sortedFiles.length}
            primaryImageSrc={primaryImageSrc}
            onPickLocal={() => fileInputRef.current?.click()}
            onOpenSketch={ioKind === 'image' ? () => setIsSketchOpen(true) : undefined}
            onClearAll={clearAllFiles}
          />
        )}

        {/* ── Untyped Blank IO OR Text IO OR Legacy Mixed IO ── */}
        {!hasUpstream && !isMediaOnlyIo && (
          <TextComposer
            className="node-text-composer"
            label={ioKind === 'text' ? '文本内容' : 'IO 输入内容'}
            textareaProps={{
              ref: textareaRef,
              className: 'nodrag nowheel',
              value: textValue,
              onChange: (e) => {
                const next = e.target.value;
                setTextValue(next);
                textValueRef.current = next;
                if (!next.trim() && filesRef.current.length === 0) {
                  setData({ ioKind: undefined, text: next });
                } else if (!nodeData.ioKind && next.trim()) {
                  setData({ ioKind: 'text', text: next });
                }
              },
              placeholder:
                ioKind === 'text'
                  ? '输入文本内容，或导入文档 / 抓取网页正文...'
                  : '输入文本内容，或拖入图片、视频、音频与文档自动定型...',
              onPointerDown: (e) => e.stopPropagation(),
            }}
          >
            {selectedNodeId && (
              <div className="nodrag ai-parameter-toolbar" aria-label="IO 节点工具" role="group">
                {ioKind === 'text' ? (
                  <button
                    type="button"
                    className="ui-menu-trigger io-header-action-btn nodrag"
                    title="导入文档（支持 PDF / Word (.docx) / CSV / TXT / MD / JSON）"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <span className="ui-menu-trigger-icon" aria-hidden="true">
                      <FileText size={14} />
                    </span>
                    <span className="ui-menu-trigger-caption">
                      <strong>文档</strong>
                    </span>
                  </button>
                ) : (
                  <FileSourceButton
                    className="ui-menu-trigger io-header-action-btn nodrag"
                    label="添加文件（支持图片、视频、音频及 PDF / Word / CSV / TXT / MD）"
                    onLocal={() => fileInputRef.current?.click()}
                    assetLimit={48}
                    onAssets={(assets) => addIoFiles(selectedNodeId, assets)}
                  >
                    <span className="ui-menu-trigger-icon" aria-hidden="true">
                      <Paperclip size={14} />
                    </span>
                    <span className="ui-menu-trigger-caption">
                      <strong>文件</strong>
                    </span>
                    <CaretDown size={11} className="ui-menu-trigger-chevron" aria-hidden="true" />
                  </FileSourceButton>
                )}

                {ioKind === null && (
                  <button
                    type="button"
                    className="ui-menu-trigger io-header-action-btn nodrag"
                    title="绘制草图并定型为图片节点"
                    onClick={() => setIsSketchOpen(true)}
                  >
                    <span className="ui-menu-trigger-icon" aria-hidden="true">
                      <PencilSimple size={14} />
                    </span>
                    <span className="ui-menu-trigger-caption">
                      <strong>草图</strong>
                    </span>
                  </button>
                )}

                <StylePanelPopoverButton
                  icon={fetchingUrl ? <SpinnerGap size={14} className="style-panel-spin" /> : <Globe size={14} />}
                  label="网页"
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
                    label="变量"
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
          </TextComposer>
        )}

        {/* ── Upstream locked indicator ── */}
        {hasUpstream && (
          <div className="style-panel-upstream-bar nodrag">
            <span>上游 {rawInputs.length} 项数据，自动承接中</span>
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

      {isSketchOpen && (
        <Suspense fallback={null}>
          <NodeCanvasEditorModal
            nodeLabel="绘制草图"
            onClose={() => setIsSketchOpen(false)}
            onSavePaint={appendSketchImage}
            onExportLayer={appendSketchImage}
          />
        </Suspense>
      )}
    </>
  );
}
