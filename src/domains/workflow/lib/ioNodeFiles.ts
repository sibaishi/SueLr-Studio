import type { Edge, Node } from '@xyflow/react';
import { fileRawStore, uploadUrlStore } from '../components/nodes/io/fileRawStore';
import { resolveWorkflowConnections } from './executionGraph';
import { isNodeLockedWithAncestors } from './store/editorShared';

export interface IoFileReference {
  index: number;
  id?: number;
  content: unknown;
}

export type IoImageEdit =
  | { type: 'remove' }
  | { type: 'reorder'; target: IoFileReference }
  | { type: 'transfer'; targetNodeId: string; before?: IoFileReference }
  | { type: 'move'; position: { x: number; y: number } };

interface IoNodeFile extends IoFileReference {
  kind: string;
  name: string;
  thumbnail?: string;
  src: string;
}

export function classifyIoValue(value: unknown) {
  if (Array.isArray(value)) return 'text';
  const src = String(value ?? '');
  if (/^data:video\//i.test(src) || /\.(mp4|webm|mov|mkv|m4v)([?#]|$)/i.test(src)) return 'video';
  if (/^data:audio\//i.test(src) || /\.(mp3|wav|ogg|aac|flac|m4a)([?#]|$)/i.test(src)) return 'audio';
  if (/^(data:image\/|blob:|https?:)/i.test(src) || /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic)([?#]|$)/i.test(src))
    return 'image';
  return 'text';
}

export function readIoNodeFiles(data: Record<string, unknown>): IoNodeFile[] {
  const content = Array.isArray(data.content) ? data.content : data.content ? [data.content] : [];
  const ids = Array.isArray(data._fileIds) ? data._fileIds : [];
  const kinds = Array.isArray(data._fileKinds) ? data._fileKinds : [];
  const names = Array.isArray(data._fileNames) ? data._fileNames : [];
  const thumbnails = (data._thumbnails || {}) as Record<number, string>;
  const order = new Map((Array.isArray(data._fileOrder) ? data._fileOrder : []).map((id, index) => [id, index]));

  return Array.from({ length: Math.max(content.length, ids.length) }, (_, index) => {
    const id = typeof ids[index] === 'number' && ids[index] >= 0 ? ids[index] : undefined;
    const raw = id === undefined ? undefined : fileRawStore.get(id);
    const uploaded = id === undefined ? undefined : uploadUrlStore.get(id);
    const stored = content[index] ?? '';
    const src = uploaded || (!Array.isArray(stored) && String(stored)) || raw?.objectUrl || '';
    return {
      index,
      id,
      content: stored,
      kind: ['image', 'video', 'audio', 'text'].includes(kinds[index]) ? kinds[index] : classifyIoValue(src),
      name: names[index] || raw?.name || '',
      thumbnail: id === undefined ? undefined : thumbnails[id],
      src,
    };
  }).sort(
    (a, b) =>
      (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER) || a.index - b.index,
  );
}

export function findIoFile(files: IoNodeFile[], reference: IoFileReference) {
  const match = files.find(
    (file) =>
      file.index === reference.index &&
      file.id === reference.id &&
      (file.id !== undefined || file.content === reference.content),
  );
  return match ?? (reference.id === undefined ? undefined : files.find((file) => file.id === reference.id));
}

export function findEditableIoNode(nodeId: string, nodes: Node[], edges: Edge[]) {
  const node = nodes.find((item) => item.id === nodeId && item.type === 'io');
  if (!node || isNodeLockedWithAncestors(nodeId, nodes)) return undefined;
  return resolveWorkflowConnections(nodes, edges).some((edge) => edge.target === nodeId) ? undefined : node;
}

export function insertIoNodeFile(data: Record<string, unknown>, file: IoNodeFile, before?: IoFileReference) {
  const files = readIoNodeFiles(data);
  const target = before && findIoFile(files, before);
  const inserted = { ...file, index: files.length };
  // Duplicated nodes can already contain this file ID. Give the incoming copy its own identity.
  if (inserted.id !== undefined && files.some((item) => item.id === inserted.id)) {
    inserted.content = inserted.src.startsWith('blob:')
      ? fileRawStore.getBase64(inserted.id) || inserted.src
      : inserted.src;
    inserted.id = undefined;
  }
  files.splice(target ? files.indexOf(target) : files.length, 0, inserted);
  return buildIoFilePatch(files);
}

export function buildIoFilePatch(orderedFiles: IoNodeFile[]) {
  const withIds = orderedFiles.map((file) => ({ ...file, id: file.id ?? fileRawStore.reserveId() }));
  const files = [...withIds].sort((a, b) => a.index - b.index);
  return {
    content: files.map((file) => uploadUrlStore.get(file.id) || file.content),
    _fileIds: files.map((file) => file.id),
    _fileKinds: files.map((file) => file.kind),
    _fileNames: files.map((file) => file.name),
    _fileOrder: withIds.map((file) => file.id),
    _thumbnails: Object.fromEntries(files.flatMap(({ id, thumbnail }) => (thumbnail ? [[id, thumbnail]] : []))),
  };
}
