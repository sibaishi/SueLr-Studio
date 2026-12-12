import sharp from 'sharp';
import { ValidationError } from '../../app/errors/index.ts';
import type { ProgressCallback } from './imageGenShared.ts';

const maxLongEdge = 2048;
const mib = 1024 * 1024;
const maxReferenceBytes = 6 * mib;
const maxTotalBytes = 12 * mib;
const formatByMime = new Map<string, 'png' | 'jpeg' | 'webp'>([
  ['image/png', 'png'],
  ['image/jpeg', 'jpeg'],
  ['image/webp', 'webp'],
]);

function inlineReference(source: string) {
  const header = /^data:([^;,]+);base64,/i.exec(source);
  if (!header) return null;
  const start = header[0].length;
  const padding = source.endsWith('==') ? 2 : source.endsWith('=') ? 1 : 0;
  return { mime: header[1].toLowerCase(), start, bytes: Math.floor(((source.length - start) * 3) / 4) - padding };
}

function formatBytes(bytes: number): string {
  return bytes < 1024
    ? `${bytes} B`
    : bytes < mib
      ? `${(bytes / 1024).toFixed(1)} KiB`
      : `${(bytes / mib).toFixed(2)} MiB`;
}

async function optimizeReference(
  source: string,
  inline: NonNullable<ReturnType<typeof inlineReference>>,
  byteLimit: number,
  number: number,
  progress: ProgressCallback,
) {
  const format = formatByMime.get(inline.mime);
  if (!format || inline.bytes <= 0) return source;
  const image = sharp(Buffer.from(source.slice(inline.start), 'base64'));
  const metadata = await image.metadata().catch(() => null);
  if (!metadata?.width || !metadata.height || metadata.format !== format || (metadata.pages ?? 1) > 1) return source;

  const originalEdge = Math.max(metadata.width, metadata.height);
  if (originalEdge <= maxLongEdge && inline.bytes <= byteLimit) return source;

  try {
    let edge = Math.min(originalEdge, maxLongEdge);
    const resized = () => image.clone().autoOrient().resize(edge, edge, { fit: 'inside', withoutEnlargement: true });
    const initialImage = resized();
    if (format === 'jpeg') initialImage.jpeg({ quality: 90 });
    if (format === 'webp') initialImage.webp({ quality: 90 });
    let output = await initialImage.toBuffer({ resolveWithObject: true });
    while (output.data.length > byteLimit) {
      const resizedImage = resized();
      // JPEG keeps opaque photos small. A palette PNG retains transparency.
      output = await (metadata.hasAlpha
        ? resizedImage.png({ palette: true })
        : resizedImage.jpeg({ quality: 88 })
      ).toBuffer({ resolveWithObject: true });
      if (output.data.length <= byteLimit || edge <= 128) break;
      edge = Math.max(128, Math.floor(edge * 0.75));
    }
    if (output.data.length <= byteLimit) {
      const { format: outputFormat, width, height } = output.info;
      progress?.(
        `参考图 ${number} 发送前已优化：${metadata.width}×${metadata.height} ${format.toUpperCase()} ${formatBytes(inline.bytes)} → ${width}×${height} ${outputFormat.toUpperCase()} ${formatBytes(output.data.length)}`,
      );
      return `data:image/${outputFormat};base64,${output.data.toString('base64')}`;
    }
  } catch {
    progress?.(`参考图 ${number} 无法自动优化，将检查原始数据体积。`);
  }
  return source;
}

export async function optimizeImageReferences(images: string[], progress?: ProgressCallback, signal?: AbortSignal) {
  const inline = images.map(inlineReference);
  const before = inline.reduce((bytes, item) => bytes + (item?.bytes ?? 0), 0);
  const individualTotal = inline.reduce((bytes, item) => bytes + Math.min(item?.bytes ?? 0, maxReferenceBytes), 0);
  const inlineCount = inline.filter(Boolean).length;
  const byteLimit = individualTotal > maxTotalBytes ? Math.floor(maxTotalBytes / inlineCount) : maxReferenceBytes;

  // Process serially so several high-resolution inputs do not decode at the same time.
  const references: string[] = [];
  for (const [index, source] of images.entries()) {
    signal?.throwIfAborted();
    const item = inline[index];
    references.push(item ? await optimizeReference(source, item, byteLimit, index + 1, progress) : source);
  }
  signal?.throwIfAborted();

  const sent = references.map(inlineReference);
  const after = sent.reduce((bytes, item) => bytes + (item?.bytes ?? 0), 0);
  if (after > maxTotalBytes || sent.some((item) => item && item.bytes > maxReferenceBytes)) {
    throw new ValidationError(
      'IMAGE_REFERENCES_TOO_LARGE',
      '参考图优化后仍超过发送体积上限，请缩小参考图、减少数量，或在连接设置中关闭参考图自动优化。',
    );
  }
  if (references.some((source, index) => source !== images[index])) {
    progress?.(`内联参考图合计：${formatBytes(before)} → ${formatBytes(after)}（编码前）`);
  }
  return references;
}
