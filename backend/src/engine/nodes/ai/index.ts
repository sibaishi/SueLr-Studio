import { resolveRuntimeApiConfig } from '../../helpers/apiConfig.ts';
import type { NodeInputs, ProgressCallback, RuntimeApiConfig, WorkflowNode } from '../types.ts';
import { executeAudioMode } from './audio.ts';
import { executeChatMode } from './chat.ts';
import { classifyByValue } from './helpers.ts';
import { executeImageMode } from './image.ts';
import { executeMidjourneyMode } from './midjourney.ts';
import { renderImageReferences } from './prompt-images.ts';
import { executeVideoMode } from './video.ts';

export interface PromptTemplateVariable {
  index: number;
  label: string;
  value: string;
}

export type BatchPromptSeparator = 'auto' | 'line' | 'blank-line' | 'json';

const TEMPLATE_TOKEN_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;
const MAX_BATCH_ITEMS = 12;
const VALID_BATCH_SEPARATORS = new Set<BatchPromptSeparator>(['auto', 'line', 'blank-line', 'json']);

function extractJsonBatchItems(text: string): string[] | null {
  const unfenced = text
    .replace(/^```(?:json)?\s*\r?\n?/i, '')
    .replace(/\r?\n?```\s*$/, '')
    .trim();
  if (!unfenced.startsWith('[')) return null;

  try {
    const parsed: unknown = JSON.parse(unfenced);
    if (!Array.isArray(parsed)) return null;
    const items: string[] = [];
    for (const entry of parsed) {
      if (items.length >= MAX_BATCH_ITEMS) break;
      if (typeof entry === 'string') {
        const trimmed = entry.trim();
        if (trimmed) items.push(trimmed);
        continue;
      }
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const record = entry as Record<string, unknown>;
        const preferred = record.prompt ?? record.text ?? record.content;
        const resolved =
          typeof preferred === 'string' || typeof preferred === 'number'
            ? String(preferred).trim()
            : JSON.stringify(record);
        if (resolved) items.push(resolved);
        continue;
      }
      if (entry !== null && entry !== undefined) {
        const str = String(entry).trim();
        if (str) items.push(str);
      }
    }
    return items;
  } catch {
    return null;
  }
}

function splitBlankLineBatchItems(text: string): string[] {
  return text
    .split(/(?:\n\s*\n+|\n\s*---+\s*\n)/)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, MAX_BATCH_ITEMS);
}

function splitLineBatchItems(text: string, stripUniformMarkers: boolean): string[] {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (stripUniformMarkers && lines.length >= 2) {
    const allNumbered = lines.every((line) => /^\d+[.)、]\s+/.test(line));
    if (allNumbered) {
      return lines
        .map((line) => line.replace(/^\d+[.)、]\s+/, '').trim())
        .filter(Boolean)
        .slice(0, MAX_BATCH_ITEMS);
    }
    const allBulleted = lines.every((line) => /^[-*•]\s+/.test(line));
    if (allBulleted) {
      return lines
        .map((line) => line.replace(/^[-*•]\s+/, '').trim())
        .filter(Boolean)
        .slice(0, MAX_BATCH_ITEMS);
    }
  }

  return lines.slice(0, MAX_BATCH_ITEMS);
}

export function splitBatchPromptItems(rawText: string, separator: BatchPromptSeparator = 'auto'): string[] {
  const normalized = String(rawText ?? '')
    .replace(/\r\n?/g, '\n')
    .trim();
  if (!normalized) return [];

  const mode: BatchPromptSeparator = VALID_BATCH_SEPARATORS.has(separator) ? separator : 'auto';

  if (mode === 'json') {
    return extractJsonBatchItems(normalized) || [];
  }
  if (mode === 'blank-line') {
    return splitBlankLineBatchItems(normalized);
  }
  if (mode === 'line') {
    return splitLineBatchItems(normalized, false);
  }

  if (normalized.startsWith('[') || /^```(?:json)?\s*\n\s*\[/i.test(normalized)) {
    const jsonItems = extractJsonBatchItems(normalized);
    if (jsonItems && jsonItems.length > 0) {
      return jsonItems;
    }
  }

  const blankLineItems = splitBlankLineBatchItems(normalized);
  if (blankLineItems.length >= 2) {
    return blankLineItems;
  }

  return splitLineBatchItems(normalized, true);
}

function applyStoryBibleContext(rawPrompt: string, storyBibleContext: string, mode: string): string {
  const bible = storyBibleContext.trim();
  if (!bible) return rawPrompt;
  const trimmedPrompt = String(rawPrompt || '').trim();
  if (trimmedPrompt.includes(bible)) return rawPrompt;

  if (mode === 'chat') {
    const header = `[角色与世界观设定约束]\n${bible}\n\n请严格遵守以上角色特征、世界观设定与禁忌规则。`;
    return trimmedPrompt ? `${header}\n\n${trimmedPrompt}` : header;
  }

  const header = `[角色与世界观设定约束]\n${bible}`;
  return trimmedPrompt ? `${header}\n\n${trimmedPrompt}` : header;
}

function formatBatchSnippet(item: string, index: number): string {
  const firstLine = String(item || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')[0]
    .trim();
  if (!firstLine) return `条目 ${index + 1}`;
  return firstLine.length > 36 ? `${firstLine.slice(0, 36)}…` : firstLine;
}

async function runWithBoundedConcurrency<TItem, TResult>(
  items: TItem[],
  concurrency: number,
  abortSignal: AbortSignal | undefined,
  worker: (item: TItem, index: number) => Promise<TResult>,
): Promise<TResult[]> {
  const results = new Array<TResult>(items.length);
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let nextIndex = 0;

  const runWorker = async () => {
    while (true) {
      const current = nextIndex;
      if (current >= items.length) return;
      nextIndex += 1;
      abortSignal?.throwIfAborted();
      results[current] = await worker(items[current], current);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

export function interpolatePromptTemplates(
  template: string,
  variables: PromptTemplateVariable[],
): { prompt: string; usedTemplate: boolean } {
  const rawTemplate = String(template ?? '');
  if (!rawTemplate?.includes('{{') || !Array.isArray(variables) || variables.length === 0) {
    return { prompt: rawTemplate, usedTemplate: false };
  }

  const byIndex = new Map<string, string>();
  const byExactLabel = new Map<string, string>();
  const byLowerLabel = new Map<string, string>();

  for (const variable of variables) {
    if (!variable) continue;
    const value = String(variable.value ?? '');
    byIndex.set(String(variable.index), value);
    const label = String(variable.label ?? '').trim();
    if (label) {
      if (!byExactLabel.has(label)) byExactLabel.set(label, value);
      const lower = label.toLowerCase();
      if (!byLowerLabel.has(lower)) byLowerLabel.set(lower, value);
    }
  }

  let usedTemplate = false;
  const prompt = rawTemplate.replace(TEMPLATE_TOKEN_RE, (match, rawKey: string) => {
    const key = rawKey.trim();
    if (!key) return match;
    if (byIndex.has(key)) {
      usedTemplate = true;
      return byIndex.get(key) ?? '';
    }
    if (byExactLabel.has(key)) {
      usedTemplate = true;
      return byExactLabel.get(key) ?? '';
    }
    const lowerKey = key.toLowerCase();
    if (byLowerLabel.has(lowerKey)) {
      usedTemplate = true;
      return byLowerLabel.get(lowerKey) ?? '';
    }
    return match;
  });

  return { prompt, usedTemplate };
}

export async function execute(
  node: WorkflowNode,
  inputs: NodeInputs,
  apiConfig: RuntimeApiConfig,
  sendProgress: ProgressCallback,
) {
  // Parse per-edge input data and edge IDs for per-type ordering
  const edgesData: unknown[][] = [];
  const edgeIds: string[] = Array.isArray((inputs as Record<string, unknown>)._inputEdgeIds)
    ? ((inputs as Record<string, unknown>)._inputEdgeIds as string[])
    : [];

  // collectInputs unwraps a single edge, including one carrying several files.
  const queue =
    inputs.input === undefined
      ? []
      : edgeIds.length === 1 || !Array.isArray(inputs.input)
        ? [inputs.input]
        : inputs.input;
  for (const item of queue) edgesData.push(Array.isArray(item) ? item : [item]);

  // Per-edge: classify all items into type buckets
  interface EdgeItems {
    texts: string[];
    images: unknown[];
    videos: unknown[];
    audios: unknown[];
  }
  const edgeItems: EdgeItems[] = edgesData.map((data) => {
    const result: EdgeItems = { texts: [], images: [], videos: [], audios: [] };
    for (const item of data) {
      const t = classifyByValue(item);
      switch (t) {
        case 'text':
          result.texts.push(String(item));
          break;
        case 'image':
          result.images.push(item);
          break;
        case 'video':
          result.videos.push(item);
          break;
        case 'audio':
          result.audios.push(item);
          break;
      }
    }
    return result;
  });

  // Build edge index → edge ID mapping, then per-type ordered indices
  const edgeIdToIdx = new Map(edgeIds.map((id, i) => [id, i]));
  const nodeData = (node.data || {}) as Record<string, unknown>;
  const inputOrder = nodeData.inputOrder as Record<string, string[]> | undefined;

  function getOrderedEdgeIndices(type: string): number[] {
    const order = inputOrder?.[type];
    if (order && order.length > 0) {
      const ordered = order.map((eid) => edgeIdToIdx.get(eid)).filter((i): i is number => i !== undefined);
      for (let i = 0; i < edgesData.length; i++) {
        if (!ordered.includes(i)) ordered.push(i);
      }
      return ordered;
    }
    return [...Array(edgesData.length).keys()];
  }

  // Process per-type with independent edge ordering
  let prompt = '';
  const textVariables: PromptTemplateVariable[] = [];
  const images: unknown[] = [];
  const imageIds: string[] = [];
  const videos: unknown[] = [];
  const audios: unknown[] = [];
  const inputImageIds = Array.isArray(inputs._inputImageIds) ? inputs._inputImageIds : [];
  const inputLabels = Array.isArray((inputs as Record<string, unknown>)._inputLabels)
    ? ((inputs as Record<string, unknown>)._inputLabels as unknown[])
    : [];
  const nodeInputLabels =
    nodeData.inputLabels && typeof nodeData.inputLabels === 'object' && !Array.isArray(nodeData.inputLabels)
      ? (nodeData.inputLabels as Record<string, unknown>)
      : {};

  for (const idx of getOrderedEdgeIndices('text')) {
    const edgeId = edgeIds[idx] || '';
    const edgeLabel = String(inputLabels[idx] ?? nodeInputLabels[edgeId] ?? '').trim();
    for (const t of edgeItems[idx].texts) {
      textVariables.push({
        index: textVariables.length + 1,
        label: edgeLabel,
        value: t,
      });
      prompt = prompt ? `${prompt}\n${t}` : t;
    }
  }
  for (const idx of getOrderedEdgeIndices('image')) {
    const edgeImageIds = Array.isArray(inputImageIds[idx]) ? inputImageIds[idx] : [];
    for (const [i, img] of edgeItems[idx].images.entries()) {
      if (images.length >= 30) break;
      images.push(img);
      const rawId = edgeImageIds[i];
      imageIds.push(typeof rawId === 'string' ? rawId : ((i === 0 ? edgeIds[idx] : '') ?? ''));
    }
  }
  for (const idx of getOrderedEdgeIndices('video')) {
    for (const vid of edgeItems[idx].videos) {
      if (videos.length < 10) videos.push(vid);
    }
  }
  for (const idx of getOrderedEdgeIndices('audio')) {
    for (const aud of edgeItems[idx].audios) {
      if (audios.length < 10) audios.push(aud);
    }
  }

  const mode = String(nodeData.mode || 'chat');

  const rendered =
    mode === 'image' || mode === 'video'
      ? renderImageReferences(nodeData, imageIds, {
          hasReferenceVideoOrAudio: videos.length > 0 || audios.length > 0,
        })
      : null;
  const manualPromptRaw = (rendered?.prompt ?? String(nodeData.prompt ?? '')).trim();
  if (manualPromptRaw) {
    const interpolated =
      textVariables.length > 0
        ? interpolatePromptTemplates(manualPromptRaw, textVariables)
        : { prompt: manualPromptRaw, usedTemplate: false };
    if (interpolated.usedTemplate) {
      prompt = interpolated.prompt;
    } else if (['image', 'video', 'audio'].includes(mode)) {
      prompt = prompt ? `${prompt}\n${manualPromptRaw}` : manualPromptRaw;
    } else if (!prompt) {
      prompt = manualPromptRaw;
    }
  }

  const storyBibleContext = String(nodeData.storyBibleContext || '').trim();
  const batchEnabled = Boolean(nodeData.batchMode);
  const rawSeparator = String(nodeData.batchSeparator || 'auto').trim() as BatchPromptSeparator;
  const batchSeparator: BatchPromptSeparator = VALID_BATCH_SEPARATORS.has(rawSeparator) ? rawSeparator : 'auto';

  const generationConfig = { ...apiConfig, generationNodeId: node.id };
  const runtimeConfig = resolveRuntimeApiConfig({}, apiConfig, nodeData.model);
  if (!runtimeConfig.apiKey) throw new Error('未配置 API Key，请在工作室设置的「连接」中填写。');

  if (batchEnabled && (mode === 'chat' || mode === 'image' || mode === 'video')) {
    const batchItems = splitBatchPromptItems(prompt, batchSeparator);
    if (batchItems.length >= 2) {
      const total = batchItems.length;
      let completed = 0;
      sendProgress?.(`批量矩阵 0/${total}...`);

      if (mode === 'chat') {
        const replies = await runWithBoundedConcurrency(batchItems, 3, generationConfig.abortSignal, async (item) => {
          const effectiveItemPrompt = applyStoryBibleContext(item, storyBibleContext, 'chat');
          const res = await executeChatMode(
            effectiveItemPrompt,
            images,
            nodeData,
            runtimeConfig,
            generationConfig,
            undefined,
          );
          completed += 1;
          sendProgress?.(`批量矩阵 ${completed}/${total}...`);
          return String(res.result ?? '').trim();
        });

        const combinedText = replies
          .map((reply, idx) => `### ${idx + 1}. ${formatBatchSnippet(batchItems[idx], idx)}\n${reply}`)
          .join('\n\n');

        return {
          result: combinedText,
          text: combinedText,
          batchResults: replies,
          batchCount: total,
          meta: {
            batchCount: total,
          },
        };
      }

      if (mode === 'image') {
        let lastModel = String(runtimeConfig.model || nodeData.model || '');
        const perItemImages = await runWithBoundedConcurrency(
          batchItems,
          2,
          generationConfig.abortSignal,
          async (item) => {
            const effectiveItemPrompt = applyStoryBibleContext(item, storyBibleContext, 'image');
            const res = await executeImageMode(
              effectiveItemPrompt,
              images,
              nodeData,
              runtimeConfig,
              generationConfig,
              undefined,
              rendered?.numbered,
            );
            if (res.meta && typeof res.meta === 'object' && 'model' in res.meta && res.meta.model) {
              lastModel = String(res.meta.model);
            }
            completed += 1;
            sendProgress?.(`批量矩阵 ${completed}/${total}...`);
            const resultImages = Array.isArray(res.result) ? res.result : res.result ? [res.result] : [];
            return resultImages.map((val) => String(val)).filter(Boolean);
          },
        );

        const allImages = perItemImages.flat();
        return {
          result: allImages,
          images: allImages,
          batchCount: total,
          meta: {
            model: lastModel,
            count: allImages.length,
            batchCount: total,
          },
        };
      }

      // video batch mode
      const perItemVideos = await runWithBoundedConcurrency(
        batchItems,
        2,
        generationConfig.abortSignal,
        async (item) => {
          const effectiveItemPrompt = applyStoryBibleContext(item, storyBibleContext, 'video');
          const res = await executeVideoMode(
            effectiveItemPrompt,
            images,
            videos,
            audios,
            nodeData,
            runtimeConfig,
            generationConfig,
            undefined,
            String(node.id || ''),
          );
          completed += 1;
          sendProgress?.(`批量矩阵 ${completed}/${total}...`);
          const resultVideos = Array.isArray(res.result) ? res.result : res.result ? [res.result] : [];
          return resultVideos.map((val) => String(val)).filter(Boolean);
        },
      );

      const allVideos = perItemVideos.flat();
      return {
        result: allVideos.length === 1 ? allVideos[0] : allVideos,
        videos: allVideos,
        ...(allVideos[0] ? { video: allVideos[0] } : {}),
        batchCount: total,
        meta: {
          batchCount: total,
        },
      };
    }
  }

  const effectivePrompt = applyStoryBibleContext(prompt, storyBibleContext, mode);

  if (mode === 'image') {
    return executeImageMode(
      effectivePrompt,
      images,
      nodeData,
      runtimeConfig,
      generationConfig,
      sendProgress,
      rendered?.numbered,
    );
  }
  if (mode === 'audio') {
    return executeAudioMode(effectivePrompt, nodeData, runtimeConfig, generationConfig, sendProgress);
  }
  if (mode === 'video') {
    return executeVideoMode(
      effectivePrompt,
      images,
      videos,
      audios,
      nodeData,
      runtimeConfig,
      generationConfig,
      sendProgress,
      String(node.id || ''),
    );
  }
  if (mode === 'midjourney') {
    return executeMidjourneyMode(effectivePrompt, images, nodeData, runtimeConfig, generationConfig, sendProgress);
  }
  // default: chat
  return executeChatMode(effectivePrompt, images, nodeData, runtimeConfig, generationConfig, sendProgress);
}
