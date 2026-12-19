import { formatImagePrompt, imageMentions, legacyImageId } from '../../../../../src/shared/workflow/prompt-images.ts';
import { resolveVideoModelCapabilities } from '../../../../../src/shared/workflow/video-capabilities.ts';
import type { WorkflowNode } from '../types.ts';
import { classifyByValue } from './helpers.ts';

export function inputImageIds(edge: string, source: WorkflowNode | undefined, value: unknown): string[] {
  const images = (Array.isArray(value) ? value : [value]).filter((item) => classifyByValue(item) === 'image');
  // An AI output port represents the first image. Extra outputs still count toward later indices.
  if (source?.type !== 'io') return images.map((_, i) => (i === 0 ? edge : ''));
  const data = source.data ?? {};
  const fileKinds = Array.isArray(data._fileKinds) ? data._fileKinds : [];
  const ids = Array.isArray(data._rawImageIds)
    ? data._rawImageIds
    : Array.isArray(data._fileIds)
      ? data._fileIds.filter((_: unknown, i: number) => fileKinds[i] === 'image')
      : [];
  if (!ids.length) return images.map((image) => legacyImageId(edge, String(image)));
  if (ids.length !== images.length) throw new Error('参考图数量与输入不一致，请检查上游图片后重试。');
  return ids.map((id: number) => `${edge}/f${id}`);
}

export function renderImageReferences(
  data: Record<string, unknown>,
  ids: string[],
  options: { hasReferenceVideoOrAudio?: boolean } = {},
) {
  const prompt = String(data.prompt ?? '');
  const mentions = imageMentions(prompt, data.promptImageRefs, ids);
  const video = data.mode === 'video';
  const framePair =
    video && data.firstLastFrame && ids.length >= 2 && resolveVideoModelCapabilities(data.model).firstLastFrame;
  const singleFrame = video && ids.length === 1 && !options.hasReferenceVideoOrAudio;
  return {
    numbered: mentions.length > 0,
    prompt: formatImagePrompt(prompt, mentions, (number) => {
      if (singleFrame || framePair) {
        if (number === 1) return '首帧';
        if (number === 2) return '尾帧';
      }
      return `第${number}张参考图`;
    }),
  };
}
