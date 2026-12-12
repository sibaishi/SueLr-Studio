import { z } from 'zod';
import { ValidationError } from '../../app/errors/index.ts';
import type { ProviderRequestInput } from '../../platform/providers/base-adapter.ts';
import { getProviderAdapter } from '../../platform/providers/index.ts';

export const seedreamModel = 'seedream-5.5';
export const seedreamRatio = z.enum(['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3']);
export const seedreamSize = z.enum(['1.5K', '2K', '4K']);
export const seedreamPrompt = z
  .string()
  .trim()
  .min(1, 'prompt 不能为空')
  .refine((value) => [...value].length <= 4000, 'prompt 最多 4000 个字符');
export const maxImageBytes = 20 * 1024 * 1024;
export const maxImageCount = 10;

export function seedreamRatioFromPixels(size: string) {
  if (!/^[1-9]\d*x[1-9]\d*$/i.test(size)) throw new ValidationError('VALIDATION_ERROR', '图片宽高必须是正整数');
  const [width, height] = size.toLowerCase().split('x').map(BigInt);
  let divisor = width;
  let remainder = height;
  while (remainder) [divisor, remainder] = [remainder, divisor % remainder];
  const parsed = seedreamRatio.safeParse(`${width / divisor}:${height / divisor}`);
  if (!parsed.success)
    throw new ValidationError('VALIDATION_ERROR', '尺寸换算出的比例不受 Seedream 5.5 支持，请直接选择画面比例');
  return parsed.data;
}

export function buildSeedreamBody(prompt: string, ratio: string, resolution?: string) {
  const text = seedreamPrompt.safeParse(prompt);
  if (!text.success) throw new ValidationError('VALIDATION_ERROR', text.error.issues[0].message);
  const aspect = seedreamRatio.safeParse(ratio);
  if (!aspect.success) throw new ValidationError('VALIDATION_ERROR', 'Seedream 5.5 不支持所选比例');
  const size = seedreamSize.safeParse(resolution?.toUpperCase() || '1.5K');
  if (!size.success)
    throw new ValidationError('VALIDATION_ERROR', 'Seedream 5.5 仅支持 1.5K、2K、4K，请重新选择输出档位');
  return {
    model: seedreamModel,
    prompt: text.data,
    ratio: aspect.data,
    size: size.data,
    n: 1,
    response_format: 'b64_json',
  };
}

type SeedreamBody = ReturnType<typeof buildSeedreamBody>;

export function buildSeedreamRequest(options: ProviderRequestInput, body: SeedreamBody, images: Blob[]) {
  const adapter = getProviderAdapter();
  if (!images.length) return adapter.buildJsonRequest({ ...options, method: 'POST', body });
  if (images.length > maxImageCount) throw new ValidationError('SEEDREAM_UPLOAD_INVALID', '最多上传 10 张参考图');
  const form = new FormData();
  for (const [key, value] of Object.entries(body)) form.set(key, String(value));
  for (const [index, blob] of images.entries()) {
    if (!blob.size || !['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) {
      throw new ValidationError('SEEDREAM_UPLOAD_INVALID', `第 ${index + 1} 张参考图必须是 PNG、JPEG 或 WebP`);
    }
    if (blob.size > maxImageBytes) throw new ValidationError('SEEDREAM_UPLOAD_INVALID', '每张参考图最多 20 MiB');
    form.append('image[]', blob, `reference-${index + 1}.${blob.type.split('/')[1]}`);
  }
  const request = adapter.buildRawRequest({ ...options, method: 'POST', body: form });
  // biome-ignore lint/performance/noDelete: Let fetch supply the multipart boundary.
  delete request.options.headers['Content-Type'];
  return request;
}

export function describeSeedreamOutput(body: SeedreamBody, width: number, height: number) {
  const [w, h] = body.ratio.split(':').map(Number);
  const issues: string[] = [];
  // Allow small rounding differences from pixel alignment. These are diagnostic thresholds only.
  if (body.ratio !== 'auto' && Math.abs((width * h) / (height * w) - 1) > 0.01) issues.push('比例偏差超过 1%');
  const threshold = { '4K': 3840, '2K': 1920, '1.5K': 1440 }[body.size];
  if (Math.max(width, height) < threshold) issues.push(`长边不足 ${threshold} px`);
  const summary = `Seedream 5.5 请求 ${body.size} · ${body.ratio}，实际返回 ${width}×${height}`;
  return issues.length ? `尺寸警告：${summary}（${issues.join('，')}），已保留原图` : summary;
}
