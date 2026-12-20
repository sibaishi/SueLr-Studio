import {
  legacyImageId,
  missingReference,
  promptBindings,
  promptMentions,
  type ReferenceIds,
  type ReferenceType,
  referenceIds,
  referenceLabels,
} from '../../../../../src/shared/workflow/prompt-images.ts';
import { resolveVideoModelCapabilities } from '../../../../../src/shared/workflow/video-capabilities.ts';
import type { WorkflowNode } from '../types.ts';
import { classifyByValue } from './helpers.ts';

export function inputMediaIds(
  edge: string,
  source: WorkflowNode | undefined,
  value: unknown,
  type: Exclude<ReferenceType, 'text'>,
): string[] {
  const files = (Array.isArray(value) ? value : [value]).filter((item) => classifyByValue(item) === type);
  if (!files.length) return [];
  // An AI output port represents the first item. Extra outputs still count toward later indices.
  if (source?.type !== 'io') return files.map((_, i) => (i === 0 ? edge : ''));
  const data = source.data ?? {};
  const fileKinds = Array.isArray(data._fileKinds) ? data._fileKinds : [];
  const raw = data[{ image: '_rawImageIds', video: '_rawVideoIds', audio: '_rawAudioIds' }[type]];
  const ids = Array.isArray(raw)
    ? raw
    : Array.isArray(data._fileIds)
      ? data._fileIds.filter((_: unknown, i: number) => fileKinds[i] === type)
      : [];
  if (!ids.length) return files.map((file) => legacyImageId(edge, String(file)));
  if (ids.length !== files.length) throw new Error(`${referenceLabels[type]}数量与输入不一致，请检查上游素材后重试。`);
  return ids.map((id: number) => `${edge}/f${id}`);
}

export interface PromptTemplateVariable {
  index: number;
  label: string;
  value: string;
}

export function createTextInterpolator(variables: PromptTemplateVariable[]) {
  const usedTexts = new Set<number>();
  const byIndex = new Map<string, PromptTemplateVariable>();
  const byLowerName = new Map<string, PromptTemplateVariable>();
  const byName = new Map<string, PromptTemplateVariable>();
  for (const variable of variables) {
    byIndex.set(String(variable.index), variable);
    const label = String(variable.label ?? '').trim();
    if (label && !byLowerName.has(label.toLowerCase())) byLowerName.set(label.toLowerCase(), variable);
    if (label && !byName.has(label)) byName.set(label, variable);
  }
  function insertText(variable: PromptTemplateVariable) {
    usedTexts.add(variable.index);
    return variable.value;
  }
  function interpolate(segment: string) {
    return segment.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (match, key: string) => {
      const name = key.trim();
      const variable = byIndex.get(name) ?? byName.get(name) ?? byLowerName.get(name.toLowerCase());
      return variable ? insertText(variable) : match;
    });
  }
  return { usedTexts, interpolate, insertText };
}

// Resolve only tokens in the original prompt. Upstream prose can itself contain @ or {{...}}.
export function renderPromptReferences(
  data: Record<string, unknown>,
  field: 'prompt' | 'systemPrompt',
  ids: ReferenceIds,
  variables: PromptTemplateVariable[],
  hasOtherMedia = Boolean(ids.video.length || ids.audio.length),
) {
  const prompt = String(data[field] ?? '');
  const bindings = promptBindings(data, field);
  const mentions = promptMentions(prompt, bindings, ids);
  const { usedTexts, interpolate, insertText } = createTextInterpolator(variables);
  const video = data.mode === 'video';
  const framePair =
    video && data.firstLastFrame && ids.image.length >= 2 && resolveVideoModelCapabilities(data.model).firstLastFrame;
  const singleFrame = video && ids.image.length === 1 && !hasOtherMedia;
  let output = '';
  let cursor = 0;
  for (const mention of mentions) {
    const { offset, token, type, number } = mention;
    if (!number || (type === 'text' && !variables[number - 1])) throw new Error(missingReference(mention));
    output += interpolate(prompt.slice(cursor, offset));
    if (type === 'text') output += insertText(variables[number - 1]);
    else if (type === 'image') {
      if ((singleFrame || framePair) && number === 1) output += '首帧';
      else if (framePair && number === 2) output += '尾帧';
      else output += `第${number}张参考图`;
    } else output += `第${number}段${referenceLabels[type]}`;
    cursor = offset + token.length;
  }
  return {
    prompt: output + interpolate(prompt.slice(cursor)),
    numbered: mentions.some((m) => m.type === 'image'),
    usedTexts,
  };
}

export function renderImageReferences(
  data: Record<string, unknown>,
  images: string[],
  options: { hasReferenceVideoOrAudio?: boolean } = {},
) {
  const { prompt, numbered } = renderPromptReferences(
    data,
    'prompt',
    { ...referenceIds(), image: images },
    [],
    options.hasReferenceVideoOrAudio,
  );
  return { prompt, numbered };
}
