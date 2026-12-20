import { fileRawStore } from '../components/nodes/io/fileRawStore';
import type { LibraryAsset } from './api/assets';
import { uploadFile } from './api/files';
import { resolveWorkflowConnections } from './executionGraph';
import { type NodeContentKind, resolveIoKind } from './nodeModality';
import { useWorkflowStore } from './store';
import { isNodeLockedWithAncestors } from './store/editorShared';

const mediaTypes = ['image', 'video', 'audio'];
const extensions = {
  image: /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic)$/i,
  video: /\.(mp4|webm|mov|m4v|mkv)$/i,
  audio: /\.(mp3|wav|ogg|flac|m4a|aac)$/i,
};

export async function readLibraryFile(asset: LibraryAsset) {
  const response = await fetch(asset.url);
  if (!response.ok) throw new Error('无法读取资产文件。');
  const blob = await response.blob();
  return new File([blob], asset.name, { type: asset.mimeType || blob.type });
}

function buildMediaAppendPatch(
  nodeData: Record<string, unknown>,
  items: Array<{ url: string; kind: NodeContentKind; name: string }>,
): Record<string, unknown> {
  const content = Array.isArray(nodeData.content) ? nodeData.content : [];
  const oldIds = Array.isArray(nodeData._fileIds) ? nodeData._fileIds : [];
  const oldKinds = Array.isArray(nodeData._fileKinds) ? nodeData._fileKinds : [];
  const oldNames = Array.isArray(nodeData._fileNames) ? nodeData._fileNames : [];
  const oldOrder = Array.isArray(nodeData._fileOrder) ? nodeData._fileOrder : [];
  const count = Math.max(content.length, oldIds.length);
  const ids = Array.from({ length: count }, (_, index) => oldIds[index] ?? fileRawStore.reserveId());
  const newIds = items.map(() => fileRawStore.reserveId());
  return {
    content: [...Array.from({ length: count }, (_, index) => content[index] ?? ''), ...items.map(({ url }) => url)],
    _fileIds: [...ids, ...newIds],
    _fileKinds: [
      ...Array.from({ length: count }, (_, index) => oldKinds[index] ?? ''),
      ...items.map(({ kind }) => kind),
    ],
    _fileNames: [
      ...Array.from({ length: count }, (_, index) => oldNames[index] ?? ''),
      ...items.map(({ name }) => name),
    ],
    _fileOrder: [...new Set([...oldOrder.filter((id) => ids.includes(id)), ...ids]), ...newIds],
  };
}

export async function addIoFiles(nodeId: string, sources: (File | LibraryAsset)[]) {
  const documentId = useWorkflowStore.getState().activeDocumentId;
  function getTarget() {
    const state = useWorkflowStore.getState();
    const node = state.nodes.find(({ id }) => id === nodeId);
    if (
      state.activeDocumentId !== documentId ||
      node?.type !== 'io' ||
      isNodeLockedWithAncestors(nodeId, state.nodes) ||
      resolveWorkflowConnections(state.nodes, state.edges).some(({ target }) => target === nodeId)
    ) {
      throw new Error('目标 IO 节点已不可添加文件。');
    }
    return { state, node };
  }
  getTarget();

  const text: string[] = [];
  const mediaByKind: Record<
    'image' | 'video' | 'audio',
    Array<{ url: string; kind: NodeContentKind; name: string }>
  > = {
    image: [],
    video: [],
    audio: [],
  };
  for (const source of sources) {
    if (!(source instanceof File)) {
      if (mediaTypes.includes(source.type)) {
        const k = source.type as 'image' | 'video' | 'audio';
        mediaByKind[k].push({ url: source.url, kind: k, name: source.name });
        continue;
      }
      if (source.type !== 'text' && source.type !== 'data') throw new Error('IO 支持图片、视频、音频和文本文件。');
      const file = await readLibraryFile(source);
      text.push(`[${file.name}]\n${await file.text()}`);
      continue;
    }
    const kind = (Object.keys(extensions) as (keyof typeof extensions)[]).find(
      (type) => source.type.startsWith(`${type}/`) || extensions[type].test(source.name),
    );
    if (!kind) {
      if (
        !source.type.startsWith('text/') &&
        !/\.(txt|md|json|csv|tsv|xml|html|css|js|tsx?|jsx|py|java|c|cpp|h|hpp|cs|go|rs|php|rb|sh|bat|ps1|ya?ml|log)$/i.test(
          source.name,
        )
      ) {
        throw new Error(`IO 不支持文件「${source.name}」。`);
      }
      text.push(`[${source.name}]\n${await source.text()}`);
      continue;
    }
    const result = await uploadFile(source);
    if (!result.success || !result.url) throw new Error(result.error || '上传文件失败。');
    mediaByKind[kind].push({ url: result.url, kind, name: source.name });
  }

  const { state, node } = getTarget();
  const existingKind = resolveIoKind(node.data as Record<string, unknown>);
  const presentKinds: NodeContentKind[] = [];
  if (text.length) presentKinds.push('text');
  for (const k of ['image', 'video', 'audio'] as const) {
    if (mediaByKind[k].length) presentKinds.push(k);
  }
  if (presentKinds.length === 0) return;

  // Determine which kind belongs in the target node; route other kinds into sibling pure IO nodes.
  const targetKind: NodeContentKind = existingKind && existingKind !== 'mixed' ? existingKind : presentKinds[0];

  if (targetKind === 'text' && text.length) {
    state.updateNodeData(nodeId, {
      ioKind: 'text',
      text: [node.data.text, ...text].filter(Boolean).join('\n'),
    });
  } else if (targetKind !== 'text' && mediaByKind[targetKind].length) {
    state.updateNodeData(nodeId, {
      ioKind: targetKind,
      ...buildMediaAppendPatch(node.data as Record<string, unknown>, mediaByKind[targetKind]),
    });
  }

  let siblingOffset = 1;
  for (const kind of presentKinds) {
    if (kind === targetKind) continue;
    const latestState = useWorkflowStore.getState();
    const pos = {
      x: Math.round(node.position.x),
      y: Math.round(node.position.y + siblingOffset * 320),
    };
    siblingOffset += 1;
    if (kind === 'text') {
      latestState.addNode('io', pos, {
        ioKind: 'text',
        text: text.join('\n'),
      });
    } else {
      latestState.addNode('io', pos, {
        ioKind: kind,
        ...buildMediaAppendPatch({}, mediaByKind[kind]),
      });
    }
  }
}
