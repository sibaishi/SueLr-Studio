import { workflowApiFetch } from '@/domains/workflow/lib/api/base';

export type PromptOptimizeAction = 'enhance' | 'translate-en' | 'translate-zh' | 'cinematic' | 'concise';

export interface OptimizePromptRequest {
  prompt: string;
  targetMode: 'image' | 'video' | 'chat';
  action: PromptOptimizeAction;
  targetModel?: string;
  model?: string;
}

export interface OptimizePromptResponse {
  prompt: string;
  originalPrompt: string;
  action: PromptOptimizeAction;
  model: string;
}

export interface FetchUrlResponse {
  url: string;
  title: string;
  description: string;
  content: string;
  charCount: number;
  truncated: boolean;
}

export interface SplitGridResponse {
  images: string[];
  rows: number;
  cols: number;
  tileWidth: number;
  tileHeight: number;
}

export interface StitchImagesResponse {
  image: string;
  width: number;
  height: number;
  count: number;
}

export type ControlMapKind = 'lineart' | 'canny' | 'depth' | 'pose-guide' | 'palette';

export interface ExtractControlMapRequest {
  image: string;
  kind: ControlMapKind;
  strength?: number;
  colorCount?: number;
  invert?: boolean;
  format?: 'png' | 'webp' | 'jpeg';
}

export interface ExtractControlMapResponse {
  image: string;
  kind: ControlMapKind;
  width: number;
  height: number;
  colors?: Array<{ hex: string; ratio: number }>;
}

export interface ParseDocumentRequest {
  fileName: string;
  dataBase64: string;
}

export interface ParseDocumentResponse {
  text: string;
  format: 'docx' | 'csv' | 'tsv' | 'text';
  rowCount?: number;
  rows?: string[];
  charCount: number;
}

export interface TranscribeAudioRequest {
  mediaUrl: string;
  model?: string;
  language?: string;
  prompt?: string;
  config?: Record<string, unknown>;
}

export interface TranscribeAudioSegment {
  start: number;
  end: number;
  text: string;
}

export interface TranscribeAudioResponse {
  text: string;
  segments?: TranscribeAudioSegment[];
  language?: string;
  model: string;
}

export type PromptVariationDimension = 'mixed' | 'angle' | 'mood' | 'shot' | 'style';

export interface PromptVariationItem {
  title: string;
  prompt: string;
}

export interface GeneratePromptVariationsRequest {
  prompt: string;
  targetMode?: 'image' | 'video' | 'chat';
  count?: number;
  dimension?: PromptVariationDimension;
  model?: string;
  config?: Record<string, unknown>;
}

export interface GeneratePromptVariationsResponse {
  variations: PromptVariationItem[];
  model: string;
}

async function postExtensionApi<T>(
  path: string,
  payload: Record<string, unknown>,
  fallbackError: string,
  signal?: AbortSignal,
): Promise<T> {
  const result = await workflowApiFetch<T>(path, {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });

  if (!result.success || result.data === undefined) {
    throw new Error(result.error || fallbackError);
  }

  return result.data;
}

export async function optimizePrompt(
  req: OptimizePromptRequest,
  signal?: AbortSignal,
): Promise<OptimizePromptResponse> {
  const body: Record<string, unknown> = {
    prompt: req.prompt,
    targetMode: req.targetMode,
    action: req.action,
  };
  if (req.targetModel) body.targetModel = req.targetModel;
  if (req.model) body.model = req.model;

  return postExtensionApi<OptimizePromptResponse>('/capabilities/optimize-prompt', body, '提示词优化失败', signal);
}

export async function fetchReadableUrlApi(
  url: string,
  maxChars?: number,
  signal?: AbortSignal,
): Promise<FetchUrlResponse> {
  const body: Record<string, unknown> = { url };
  if (typeof maxChars === 'number' && Number.isFinite(maxChars)) {
    body.maxChars = Math.round(maxChars);
  }

  return postExtensionApi<FetchUrlResponse>('/capabilities/fetch-url', body, '读取网页内容失败', signal);
}

export async function splitImageGrid(req: {
  image: string;
  rows: number;
  cols: number;
  format?: 'png' | 'webp' | 'jpeg';
}): Promise<SplitGridResponse> {
  const body: Record<string, unknown> = {
    image: req.image,
    rows: req.rows,
    cols: req.cols,
  };
  if (req.format) body.format = req.format;

  return postExtensionApi<SplitGridResponse>('/images/split-grid', body, '宫格切图失败');
}

export async function stitchImages(req: {
  images: string[];
  layout?: 'horizontal' | 'vertical' | 'grid';
  cols?: number;
  gap?: number;
  background?: string;
  format?: 'png' | 'webp' | 'jpeg';
}): Promise<StitchImagesResponse> {
  const body: Record<string, unknown> = {
    images: req.images,
  };
  if (req.layout) body.layout = req.layout;
  if (typeof req.cols === 'number') body.cols = req.cols;
  if (typeof req.gap === 'number') body.gap = req.gap;
  if (req.background !== undefined) body.background = req.background;
  if (req.format) body.format = req.format;

  return postExtensionApi<StitchImagesResponse>('/images/stitch', body, '多图拼接失败');
}

export async function extractImageControlMap(
  params: ExtractControlMapRequest,
  signal?: AbortSignal,
): Promise<ExtractControlMapResponse> {
  const body: Record<string, unknown> = {
    image: params.image,
    kind: params.kind,
  };
  if (typeof params.strength === 'number' && Number.isFinite(params.strength)) {
    body.strength = params.strength;
  }
  if (typeof params.colorCount === 'number' && Number.isFinite(params.colorCount)) {
    body.colorCount = Math.round(params.colorCount);
  }
  if (typeof params.invert === 'boolean') {
    body.invert = params.invert;
  }
  if (params.format) {
    body.format = params.format;
  }

  return postExtensionApi<ExtractControlMapResponse>('/images/extract-control', body, '提取结构控制图失败', signal);
}

export async function parseDocumentFile(
  payload: ParseDocumentRequest,
  signal?: AbortSignal,
): Promise<ParseDocumentResponse> {
  return postExtensionApi<ParseDocumentResponse>(
    '/capabilities/parse-document',
    {
      fileName: payload.fileName,
      dataBase64: payload.dataBase64,
    },
    '解析文档失败',
    signal,
  );
}

export async function transcribeAudioMedia(
  payload: TranscribeAudioRequest,
  signal?: AbortSignal,
): Promise<TranscribeAudioResponse> {
  const body: Record<string, unknown> = {
    mediaUrl: payload.mediaUrl,
  };
  if (payload.model) body.model = payload.model;
  if (payload.language) body.language = payload.language;
  if (payload.prompt) body.prompt = payload.prompt;
  if (payload.config) body.config = payload.config;

  return postExtensionApi<TranscribeAudioResponse>('/capabilities/transcribe-audio', body, '音视频转文字失败', signal);
}

export async function generatePromptVariations(
  payload: GeneratePromptVariationsRequest,
  signal?: AbortSignal,
): Promise<GeneratePromptVariationsResponse> {
  const body: Record<string, unknown> = {
    prompt: payload.prompt,
  };
  if (payload.targetMode) body.targetMode = payload.targetMode;
  if (typeof payload.count === 'number' && Number.isFinite(payload.count)) {
    body.count = Math.round(payload.count);
  }
  if (payload.dimension) body.dimension = payload.dimension;
  if (payload.model) body.model = payload.model;
  if (payload.config) body.config = payload.config;

  return postExtensionApi<GeneratePromptVariationsResponse>(
    '/capabilities/prompt-variations',
    body,
    '提示词裂变失败',
    signal,
  );
}
