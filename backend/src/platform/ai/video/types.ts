import type { WorkflowProgressHandler } from '../../../../../src/shared/workflow/execution-progress.ts';
import type { RequestScope } from '../../runtime/request-scope.ts';

export const REMOTE_VIDEO_DOWNLOAD_TIMEOUT_MS = 60_000;
export const REMOTE_VIDEO_SUBMIT_TIMEOUT_MS = 60_000;
export const REMOTE_VIDEO_POLL_TIMEOUT_MS = 30_000;
export const REMOTE_VIDEO_MAX_BYTES = 150 * 1024 * 1024;
export const ARK_VIDEO_TASKS_ENDPOINT = '/contents/generations/tasks';

export const VIDEO_MIME_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
};

export type ProgressHandler = WorkflowProgressHandler;
export type JsonRecord = Record<string, unknown>;
export type MediaInput = unknown[] | unknown;

export interface VideoProviderConfig extends JsonRecord {
  videoEndpoint?: string;
}

export interface VideoRuntimeConfig {
  apiKey?: string;
  baseUrl: string;
  providerConfig?: VideoProviderConfig;
  projectModels?: unknown[];
  abortSignal?: AbortSignal;
  persistGeneratedOutputs?: boolean;
  onTaskSubmitted?: (task: VideoResultTask) => void;
  onDownloadFailed?: (task: VideoResultTask) => void;
  scope?: RequestScope;
}

export interface VideoMessage {
  content?: unknown;
  [key: string]: unknown;
}

export type VideoAudioInput = string | { data: string; format: string };

export interface VideoGenerationRequest extends JsonRecord {
  model?: string;
  prompt?: unknown;
  duration?: unknown;
  aspect_ratio?: string;
  resolution?: unknown;
  watermark?: unknown;
  generate_audio?: unknown;
  image_url?: unknown;
  image_urls?: unknown[];
  video_url?: unknown;
  video_urls?: unknown[];
  input_audio?: unknown;
  input_audios?: unknown[];
  first_frame?: unknown;
  last_frame?: unknown;
  messages?: VideoMessage[];
}

export interface SubmitVideoGenerationRequest extends VideoRuntimeConfig, VideoGenerationRequest {
  signal?: AbortSignal;
  sendProgress?: ProgressHandler;
}

export interface PollVideoTaskRequest extends VideoRuntimeConfig {
  taskId: string;
  endpoint?: string;
  model?: string;
  signal?: AbortSignal;
}

export type VideoResultTask = Pick<PollVideoTaskRequest, 'taskId' | 'endpoint' | 'baseUrl'>;

export interface WaitForVideoTaskRequest extends PollVideoTaskRequest {
  sendProgress?: ProgressHandler;
}

export interface VideoGenerationPayload {
  parts: Array<Record<string, unknown>>;
  images: string[];
  videos: string[];
  audios: VideoAudioInput[];
  firstFrame?: string;
  lastFrame?: string;
}

export type VideoTask =
  | { mode: 'poll'; taskId: string; endpoint: string; protocol?: string; raw: unknown }
  | { mode: 'sync'; videoUrl: string; protocol?: string; raw: unknown };

export interface VideoFilePayload {
  buffer: Buffer;
  mimeType: string;
}

export type VideoPayload = { dataUrl: string } | VideoFilePayload;

export function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : {};
}

export function getNestedRecord(value: unknown, key: string): JsonRecord {
  return asRecord(asRecord(value)[key]);
}

export function getString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
