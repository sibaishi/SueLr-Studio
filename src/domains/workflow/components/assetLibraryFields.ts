import type { LibraryAsset } from '../lib/api/assets';

export const assetTypeLabels = {
  image: '图片',
  video: '视频',
  audio: '音频',
  text: '文本',
  data: '数据',
  file: '文件',
};
export const maxTextAssetSize = 2 * 1024 * 1024;
export function fileSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function parseTags(value: string) {
  return value
    .split(/[,，]/)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function validTags(tags: string[]) {
  return tags.length <= 20 && tags.every((tag) => tag.length <= 40);
}

export type AssetDraft = { name: string; category: string; tags: string };
export function canBackfill(asset: LibraryAsset) {
  return asset.type !== 'file' && (!['text', 'data'].includes(asset.type) || asset.size <= maxTextAssetSize);
}
