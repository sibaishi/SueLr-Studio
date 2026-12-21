import fs from 'node:fs/promises';
import sharp, { type Metadata, type OverlayOptions, type Sharp } from 'sharp';
import { z } from 'zod';
import { ValidationError } from '../../app/errors/index.ts';
import { zodValidator } from '../../app/middleware/zod-validator.ts';
import { localUrlToFilePath } from '../../platform/media/media-resolver.ts';
import { ensureResourceOwnership } from '../../platform/runtime/index.ts';
import type { RequestScope } from '../../platform/runtime/request-scope.ts';
import { safeResolveWithin, writeFileAtomicAsync } from '../../platform/storage/index.ts';
import { filesRepository } from '../files/files.repository.ts';
import { uploadMetadataRepository } from '../files/upload-metadata.repository.ts';
import { type ControlMapKind, extractControlMapBuffer, type PaletteColor } from './control-maps.ts';

export type ImageOpsFormat = 'png' | 'webp' | 'jpeg';
export type StitchLayout = 'horizontal' | 'vertical' | 'grid';

interface RgbaColor {
  r: number;
  g: number;
  b: number;
  alpha: number;
}

export interface SplitGridInput {
  image: string;
  rows: number;
  cols: number;
  format: ImageOpsFormat;
}

export interface StitchInput {
  images: string[];
  layout: StitchLayout;
  cols?: number;
  gap: number;
  background?: string;
  format: ImageOpsFormat;
}

export interface SplitGridResult {
  images: string[];
  rows: number;
  cols: number;
  tileWidth: number;
  tileHeight: number;
}

export interface StitchResult {
  image: string;
  width: number;
  height: number;
  count: number;
}

export interface ExtractControlInput {
  image: string;
  kind: ControlMapKind;
  strength: number;
  colorCount: number;
  invert: boolean;
  format: ImageOpsFormat;
}

export interface ExtractControlResult {
  image: string;
  kind: ControlMapKind;
  width: number;
  height: number;
  colors?: PaletteColor[];
}

const MAX_SOURCE_IMAGE_BYTES = 50 * 1024 * 1024;
const MAX_STITCH_CANVAS_EDGE = 16384;
const DATA_IMAGE_URL_REGEX = /^data:image\/[\w.+-]+(?:;charset=[^;,]+)?;base64,([A-Za-z0-9+/=\s]+)$/i;

const FORMAT_META: Record<ImageOpsFormat, { ext: string; mimeType: string }> = {
  png: { ext: 'png', mimeType: 'image/png' },
  webp: { ext: 'webp', mimeType: 'image/webp' },
  jpeg: { ext: 'jpg', mimeType: 'image/jpeg' },
};

function isAllowedLocalOrDataImageSource(value: string): boolean {
  if (!value) return false;
  if (DATA_IMAGE_URL_REGEX.test(value)) return true;
  if (value.startsWith('/api/')) return value.length <= 2000;
  if (/^https?:\/\//i.test(value)) {
    if (value.length > 2000) return false;
    try {
      const url = new URL(value);
      const isLoopback = ['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'].includes(url.hostname);
      return isLoopback && url.pathname.startsWith('/api/');
    } catch {
      return false;
    }
  }
  return false;
}

const imageSourceSchema = z
  .string({ message: '图片地址必须为字符串' })
  .trim()
  .min(1, '图片地址不能为空')
  .refine(isAllowedLocalOrDataImageSource, '图片仅支持本地 /api/ 资源路径或 Base64 Data URL');

const imageFormatSchema = z
  .enum(['png', 'webp', 'jpeg'], { message: 'format 仅支持 png、webp、jpeg' })
  .optional()
  .default('png');

const splitGridBodySchema = z
  .object({
    image: imageSourceSchema,
    rows: z.coerce
      .number({ message: 'rows 必须为整数' })
      .int('rows 必须为整数')
      .min(1, 'rows 必须在 1 到 6 之间')
      .max(6, 'rows 必须在 1 到 6 之间'),
    cols: z.coerce
      .number({ message: 'cols 必须为整数' })
      .int('cols 必须为整数')
      .min(1, 'cols 必须在 1 到 6 之间')
      .max(6, 'cols 必须在 1 到 6 之间'),
    format: imageFormatSchema,
  })
  .refine((data) => data.rows * data.cols >= 2, {
    message: '网格切分至少需要 2 个区块（rows × cols >= 2）',
  });

const stitchBodySchema = z.object({
  images: z
    .array(imageSourceSchema, { message: 'images 必须为图片数组' })
    .min(2, '至少需要 2 张图片才能拼接')
    .max(16, '单次最多支持拼接 16 张图片'),
  layout: z
    .enum(['horizontal', 'vertical', 'grid'], { message: 'layout 仅支持 horizontal、vertical、grid' })
    .optional()
    .default('horizontal'),
  cols: z.coerce
    .number({ message: 'cols 必须为整数' })
    .int('cols 必须为整数')
    .min(1, 'cols 必须在 1 到 6 之间')
    .max(6, 'cols 必须在 1 到 6 之间')
    .optional(),
  gap: z.coerce
    .number({ message: 'gap 必须为整数' })
    .int('gap 必须为整数')
    .min(0, 'gap 必须在 0 到 120 之间')
    .max(120, 'gap 必须在 0 到 120 之间')
    .optional()
    .default(0),
  background: z.string({ message: 'background 必须为字符串' }).trim().max(64, 'background 长度过长').optional(),
  format: imageFormatSchema,
});

const extractControlBodySchema = z.object({
  image: imageSourceSchema,
  kind: z.enum(['lineart', 'canny', 'depth', 'pose-guide', 'palette'], {
    message: 'kind 仅支持 lineart、canny、depth、pose-guide、palette',
  }),
  strength: z.coerce
    .number({ message: 'strength 必须为数字' })
    .min(1, 'strength 必须在 1 到 100 之间')
    .max(100, 'strength 必须在 1 到 100 之间')
    .optional()
    .default(50),
  colorCount: z.coerce
    .number({ message: 'colorCount 必须为整数' })
    .int('colorCount 必须为整数')
    .min(4, 'colorCount 必须在 4 到 10 之间')
    .max(10, 'colorCount 必须在 4 到 10 之间')
    .optional()
    .default(6),
  invert: z.boolean({ message: 'invert 必须为布尔值' }).optional().default(false),
  format: imageFormatSchema,
});

export const validateSplitGridBody = zodValidator(splitGridBodySchema);
export const validateStitchBody = zodValidator(stitchBodySchema);
export const validateExtractControlBody = zodValidator(extractControlBodySchema);

function parseRgbaColor(input: string | undefined, format: ImageOpsFormat): RgbaColor {
  const defaultColor: RgbaColor =
    format === 'jpeg' ? { r: 255, g: 255, b: 255, alpha: 1 } : { r: 0, g: 0, b: 0, alpha: 0 };
  const raw = String(input || '')
    .trim()
    .toLowerCase();
  if (!raw) return defaultColor;

  const ensureOpaqueIfJpeg = (color: RgbaColor): RgbaColor =>
    format === 'jpeg' ? (color.alpha === 0 ? { r: 255, g: 255, b: 255, alpha: 1 } : { ...color, alpha: 1 }) : color;

  if (raw === 'transparent') {
    return ensureOpaqueIfJpeg({ r: 0, g: 0, b: 0, alpha: 0 });
  }
  if (raw === 'white') return { r: 255, g: 255, b: 255, alpha: 1 };
  if (raw === 'black') return { r: 0, g: 0, b: 0, alpha: 1 };

  const hexMatch = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hexMatch) {
    const hex = hexMatch[1];
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0] + hex[0], 16);
      const g = Number.parseInt(hex[1] + hex[1], 16);
      const b = Number.parseInt(hex[2] + hex[2], 16);
      const alpha = hex.length === 4 ? Number.parseInt(hex[3] + hex[3], 16) / 255 : 1;
      return ensureOpaqueIfJpeg({ r, g, b, alpha });
    }
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    const alpha = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return ensureOpaqueIfJpeg({ r, g, b, alpha });
  }

  const rgbMatch = raw.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+))?\s*\)$/);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    const alpha = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
    if (r <= 255 && g <= 255 && b <= 255 && alpha >= 0 && alpha <= 1) {
      return ensureOpaqueIfJpeg({ r, g, b, alpha });
    }
  }

  throw new ValidationError('INVALID_BACKGROUND', 'background 颜色格式无效，请使用 transparent、#RRGGBB 或 rgba(...)');
}

async function loadImageBuffer(source: string, scope?: RequestScope): Promise<Buffer> {
  const dataMatch = source.match(DATA_IMAGE_URL_REGEX);
  if (dataMatch) {
    const buffer = Buffer.from(dataMatch[1].replace(/\s+/g, ''), 'base64');
    if (buffer.length === 0) {
      throw new ValidationError('IMAGE_SOURCE_INVALID', '图片数据为空');
    }
    if (buffer.length > MAX_SOURCE_IMAGE_BYTES) {
      throw new ValidationError('IMAGE_TOO_LARGE', '单张图片体积不能超过 50 MB');
    }
    return buffer;
  }

  const filePath = localUrlToFilePath(source, { scope });
  if (!filePath) {
    throw new ValidationError('IMAGE_SOURCE_NOT_FOUND', '无法读取指定图片，文件不存在或路径不合法');
  }

  const buffer = await fs.readFile(filePath);
  if (buffer.length === 0) {
    throw new ValidationError('IMAGE_SOURCE_INVALID', '图片文件内容为空');
  }
  if (buffer.length > MAX_SOURCE_IMAGE_BYTES) {
    throw new ValidationError('IMAGE_TOO_LARGE', '单张图片体积不能超过 50 MB');
  }
  return buffer;
}

function encodeImage(pipeline: Sharp, format: ImageOpsFormat, background?: RgbaColor): Promise<Buffer> {
  if (format === 'webp') {
    return pipeline.webp({ quality: 92 }).toBuffer();
  }
  if (format === 'jpeg') {
    const flattenBg = background ? { r: background.r, g: background.g, b: background.b } : { r: 255, g: 255, b: 255 };
    return pipeline.flatten({ background: flattenBg }).jpeg({ quality: 92 }).toBuffer();
  }
  return pipeline.png().toBuffer();
}

async function persistProcessedImage(
  buffer: Buffer,
  options: {
    format: ImageOpsFormat;
    prefix: string;
    width: number;
    height: number;
    scope?: RequestScope;
  },
): Promise<string> {
  const { ext, mimeType } = FORMAT_META[options.format];
  const uploadsDir = filesRepository.getUploadsDir({ scope: options.scope });
  const originalName = `${options.prefix}.${ext}`;
  const filename = filesRepository.createUploadName(originalName);
  const targetPath = safeResolveWithin(uploadsDir, filename);
  if (!targetPath) {
    throw new ValidationError('FILE_ACCESS_DENIED', '非法文件路径');
  }

  await writeFileAtomicAsync(targetPath, buffer, 0o644);

  const now = Date.now();
  const url = `/api/files/${filename}`;
  uploadMetadataRepository.set(
    filename,
    ensureResourceOwnership(
      {
        filename,
        filePath: targetPath,
        scope: options.scope,
        url,
        fileName: originalName,
        fileSize: buffer.length,
        mimeType,
        kind: 'image',
        thumbnailUrl: '',
        width: options.width,
        height: options.height,
        processingStatus: 'completed',
        processingError: '',
        createdAt: now,
        updatedAt: now,
      },
      options.scope,
    ),
  );

  return url;
}

export async function splitGridImage(
  input: SplitGridInput,
  options: { scope?: RequestScope } = {},
): Promise<SplitGridResult> {
  const sourceBuffer = await loadImageBuffer(input.image, options.scope);
  let metadata: Metadata;
  try {
    metadata = await sharp(sourceBuffer).metadata();
  } catch {
    throw new ValidationError('INVALID_IMAGE', '无法解析输入图片，请确认文件为有效图像格式');
  }

  const width = metadata.width || 0;
  const height = metadata.height || 0;
  if (width <= 0 || height <= 0) {
    throw new ValidationError('INVALID_IMAGE', '无法读取输入图片的宽高信息');
  }

  const tileWidth = Math.floor(width / input.cols);
  const tileHeight = Math.floor(height / input.rows);
  if (tileWidth < 1 || tileHeight < 1) {
    throw new ValidationError(
      'IMAGE_TOO_SMALL',
      `图片尺寸（${width}×${height}）过小，无法按 ${input.rows}×${input.cols} 切分`,
    );
  }

  const images: string[] = [];
  for (let row = 0; row < input.rows; row += 1) {
    for (let col = 0; col < input.cols; col += 1) {
      const extracted = sharp(sourceBuffer).extract({
        left: col * tileWidth,
        top: row * tileHeight,
        width: tileWidth,
        height: tileHeight,
      });
      const tileBuffer = await encodeImage(extracted, input.format);
      const url = await persistProcessedImage(tileBuffer, {
        format: input.format,
        prefix: `split-r${row + 1}-c${col + 1}`,
        width: tileWidth,
        height: tileHeight,
        scope: options.scope,
      });
      images.push(url);
    }
  }

  return {
    images,
    rows: input.rows,
    cols: input.cols,
    tileWidth,
    tileHeight,
  };
}

export async function stitchImages(input: StitchInput, options: { scope?: RequestScope } = {}): Promise<StitchResult> {
  const bgRgba = parseRgbaColor(input.background, input.format);
  const loaded: Array<{ buffer: Buffer; width: number; height: number }> = [];

  for (const source of input.images) {
    const buffer = await loadImageBuffer(source, options.scope);
    let metadata: Metadata;
    try {
      metadata = await sharp(buffer).metadata();
    } catch {
      throw new ValidationError('INVALID_IMAGE', '待拼接列表中包含无法解析的图片');
    }
    const width = metadata.width || 0;
    const height = metadata.height || 0;
    if (width <= 0 || height <= 0) {
      throw new ValidationError('INVALID_IMAGE', '待拼接列表中存在无法读取尺寸的图片');
    }
    loaded.push({ buffer, width, height });
  }

  const overlays: OverlayOptions[] = [];
  let totalWidth = 0;
  let totalHeight = 0;

  if (input.layout === 'horizontal') {
    const targetHeight = Math.max(...loaded.map((item) => item.height));
    let cursorX = 0;
    for (const item of loaded) {
      let tileBuffer = item.buffer;
      let tileWidth = item.width;
      if (item.height !== targetHeight) {
        const resized = await sharp(item.buffer)
          .resize({ height: targetHeight })
          .png()
          .toBuffer({ resolveWithObject: true });
        tileBuffer = resized.data;
        tileWidth = resized.info.width;
      }
      overlays.push({ input: tileBuffer, left: cursorX, top: 0 });
      cursorX += tileWidth + input.gap;
    }
    totalWidth = Math.max(1, cursorX - input.gap);
    totalHeight = targetHeight;
  } else if (input.layout === 'vertical') {
    const targetWidth = Math.max(...loaded.map((item) => item.width));
    let cursorY = 0;
    for (const item of loaded) {
      let tileBuffer = item.buffer;
      let tileHeight = item.height;
      if (item.width !== targetWidth) {
        const resized = await sharp(item.buffer)
          .resize({ width: targetWidth })
          .png()
          .toBuffer({ resolveWithObject: true });
        tileBuffer = resized.data;
        tileHeight = resized.info.height;
      }
      overlays.push({ input: tileBuffer, left: 0, top: cursorY });
      cursorY += tileHeight + input.gap;
    }
    totalWidth = targetWidth;
    totalHeight = Math.max(1, cursorY - input.gap);
  } else {
    const gridCols = Math.min(Math.max(1, input.cols ?? Math.ceil(Math.sqrt(loaded.length))), loaded.length);
    const gridRows = Math.ceil(loaded.length / gridCols);
    const cellWidth = Math.max(...loaded.map((item) => item.width));
    const cellHeight = Math.max(...loaded.map((item) => item.height));

    for (let index = 0; index < loaded.length; index += 1) {
      const item = loaded[index];
      const row = Math.floor(index / gridCols);
      const col = index % gridCols;
      const tileBuffer =
        item.width === cellWidth && item.height === cellHeight
          ? item.buffer
          : await sharp(item.buffer)
              .resize({
                width: cellWidth,
                height: cellHeight,
                fit: 'contain',
                background: bgRgba,
              })
              .png()
              .toBuffer();

      overlays.push({
        input: tileBuffer,
        left: col * (cellWidth + input.gap),
        top: row * (cellHeight + input.gap),
      });
    }

    totalWidth = gridCols * cellWidth + input.gap * (gridCols - 1);
    totalHeight = gridRows * cellHeight + input.gap * (gridRows - 1);
  }

  if (totalWidth > MAX_STITCH_CANVAS_EDGE || totalHeight > MAX_STITCH_CANVAS_EDGE) {
    throw new ValidationError('STITCH_CANVAS_TOO_LARGE', `拼接画布尺寸（${totalWidth}×${totalHeight}）超过最大限制`);
  }

  const canvas = sharp({
    create: {
      width: totalWidth,
      height: totalHeight,
      channels: 4,
      background: bgRgba,
    },
  }).composite(overlays);

  const stitchedBuffer = await encodeImage(canvas, input.format, bgRgba);
  const image = await persistProcessedImage(stitchedBuffer, {
    format: input.format,
    prefix: `stitch-${input.layout}`,
    width: totalWidth,
    height: totalHeight,
    scope: options.scope,
  });

  return {
    image,
    width: totalWidth,
    height: totalHeight,
    count: loaded.length,
  };
}

export async function extractControlMap(
  input: ExtractControlInput,
  options: { scope?: RequestScope } = {},
): Promise<ExtractControlResult> {
  const sourceBuffer = await loadImageBuffer(input.image, options.scope);
  const extracted = await extractControlMapBuffer(sourceBuffer, {
    kind: input.kind,
    strength: input.strength,
    colorCount: input.colorCount,
    invert: input.invert,
    format: input.format,
  });

  const image = await persistProcessedImage(extracted.buffer, {
    format: input.format,
    prefix: `control-${input.kind}`,
    width: extracted.width,
    height: extracted.height,
    scope: options.scope,
  });

  return {
    image,
    kind: input.kind,
    width: extracted.width,
    height: extracted.height,
    ...(extracted.colors ? { colors: extracted.colors } : {}),
  };
}
