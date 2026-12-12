import { fileRawStore, uploadUrlStore } from '@/domains/workflow/components/nodes/io/fileRawStore';
import { uploadFile } from '@/domains/workflow/lib/api/files';
import { resolveWorkflowConnections } from './executionGraph';
import { useWorkflowStore } from './store';

export interface IoImageFileEntry {
  file: File;
  fileId: number;
  fileName: string;
  objectUrl: string;
}

export async function createIoImageFileEntry(blob: Blob, fileName = 'image.png'): Promise<IoImageFileEntry> {
  const file = blob instanceof File ? blob : new File([blob], fileName, { type: blob.type || 'image/png' });
  const base64 = await blobToDataUrl(file);
  const fileId = fileRawStore.add(file, file.name, base64);
  const objectUrl = fileRawStore.getObjectUrl(fileId) || '';

  return {
    file,
    fileId,
    fileName: file.name,
    objectUrl,
  };
}

export async function resolveWorkflowMediaUrl(src: string, fileName?: string): Promise<string> {
  if (!/^(data:|blob:|\/api\/runtime\/workflows\/)/i.test(src)) return src;
  return uploadWorkflowMediaUrl(src, fileName);
}

export async function uploadWorkflowMediaUrl(src: string, fileName?: string): Promise<string> {
  const response = await fetch(src);
  if (!response.ok) throw new Error('无法读取参考素材。');
  const blob = await response.blob();
  const file = new File([blob], fileName || imageFileNameFromUrl(src, blob.type), { type: blob.type });
  const uploaded = await uploadFile(file);
  if (!uploaded.success || !uploaded.url) throw new Error(uploaded.error || '无法保存参考素材。');
  return uploaded.url;
}

export function uploadIoImageFileEntry(
  entry: IoImageFileEntry,
  onUploaded: (url: string, resultFileName?: string) => void,
) {
  uploadFile(entry.file)
    .then((result) => {
      if (result.success && result.url) {
        onUploaded(result.url, result.fileName);
      }
    })
    .catch(() => {
      // Keep the local raw-store object URL usable for the current session.
    });
}

export function saveUploadedIoFile(fileId: number, url: string, name: string) {
  uploadUrlStore.set(fileId, url);
  const store = useWorkflowStore.getState();
  const connected = new Set(resolveWorkflowConnections(store.nodes, store.edges).map((edge) => edge.target));
  for (const node of store.nodes) {
    if (node.type !== 'io' || connected.has(node.id) || !Array.isArray(node.data._fileIds)) continue;
    const index = node.data._fileIds.indexOf(fileId);
    if (index < 0) continue;
    const content = Array.isArray(node.data.content) ? [...node.data.content] : [];
    const names = Array.isArray(node.data._fileNames) ? [...node.data._fileNames] : [];
    if (content[index] === url && names[index] === name) continue;
    content[index] = url;
    names[index] = name;
    store.updateNodeData(node.id, { content, _fileNames: names });
  }
}

export function imageFileNameFromUrl(src: string, mimeType = 'image/png') {
  if (/^(data:|blob:)/i.test(src)) return `media.${mimeTypeToExtension(mimeType)}`;
  try {
    const url = new URL(src, window.location.href);
    const name = url.pathname.split('/').filter(Boolean).pop();
    if (name) return decodeURIComponent(name);
  } catch {
    // Fall through to extension-based fallback.
  }

  const ext = mimeTypeToExtension(mimeType);
  return `image.${ext}`;
}

function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

function mimeTypeToExtension(mimeType: string) {
  if (mimeType === 'video/quicktime') return 'mov';
  if (mimeType === 'audio/mpeg') return 'mp3';
  if (mimeType === 'audio/mp4') return 'm4a';
  if (mimeType === 'image/svg+xml') return 'svg';
  if (mimeType === 'image/avif') return 'avif';
  if (mimeType === 'image/bmp') return 'bmp';
  if (mimeType === 'image/heic') return 'heic';
  if (/^(audio|video)\/[a-z0-9]+$/.test(mimeType)) return mimeType.split('/')[1];
  if (mimeType.includes('jpeg')) return 'jpg';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('gif')) return 'gif';
  if (mimeType.includes('avif')) return 'avif';
  if (mimeType.includes('bmp')) return 'bmp';
  return 'png';
}
