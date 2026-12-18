import { ProviderError } from '../../app/errors/index.ts';

interface ChatMessagePart {
  type?: unknown;
  text?: unknown;
  image_url?: { url?: unknown; detail?: unknown };
  [key: string]: unknown;
}

interface ChatToolCallLike {
  id?: unknown;
  function?: { name?: unknown; arguments?: unknown };
}

interface ChatMessageLike {
  role?: unknown;
  content?: unknown;
  tool_call_id?: unknown;
  tool_calls?: ChatToolCallLike[];
}

interface ChatToolLike {
  type?: unknown;
  function?: Record<string, unknown>;
  [key: string]: unknown;
}

interface ResponsesAnnotation {
  type?: unknown;
  url?: unknown;
}

interface ResponsesContentPart {
  type?: unknown;
  refusal?: unknown;
  text?: unknown;
  annotations?: ResponsesAnnotation[];
}

interface ResponsesOutputItem {
  type?: unknown;
  call_id?: unknown;
  name?: unknown;
  arguments?: unknown;
  content?: ResponsesContentPart[];
}

interface ResponsesApiResult {
  id?: unknown;
  model?: unknown;
  status?: unknown;
  error?: unknown;
  output?: ResponsesOutputItem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function toInputPart(part: unknown, role: string): unknown {
  if (!isRecord(part)) return part;
  const typed = part as ChatMessagePart;
  if (typed.type === 'image_url') {
    return { type: 'input_image', image_url: typed.image_url?.url, detail: typed.image_url?.detail ?? 'auto' };
  }
  if (typed.type === 'text') {
    return { type: role === 'assistant' ? 'output_text' : 'input_text', text: typed.text };
  }
  return part;
}

export function buildResponsesChatBody(model: string, messages: unknown[], tools: unknown[] = [], maxTokens?: number) {
  const input = messages.flatMap((raw): unknown[] => {
    const message = isRecord(raw) ? (raw as ChatMessageLike) : {};
    const role = typeof message.role === 'string' ? message.role : '';
    if (role === 'tool') {
      return [{ type: 'function_call_output', call_id: message.tool_call_id, output: message.content ?? '' }];
    }

    const items: unknown[] = [];
    if (message.content != null) {
      const content = Array.isArray(message.content)
        ? message.content.map((part) => toInputPart(part, role))
        : message.content;
      items.push({ role: message.role, content });
    }
    for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
      items.push({
        type: 'function_call',
        call_id: call?.id,
        name: call?.function?.name,
        arguments: call?.function?.arguments,
      });
    }
    return items;
  });

  return {
    model,
    input,
    store: false,
    tools: [
      { type: 'web_search' },
      ...tools.map((rawTool) => {
        if (!isRecord(rawTool)) return rawTool;
        const tool = rawTool as ChatToolLike;
        return tool.type === 'function' && isRecord(tool.function) ? { ...tool.function, type: 'function' } : tool;
      }),
    ],
    ...(typeof maxTokens === 'number' ? { max_output_tokens: maxTokens } : {}),
  };
}

export async function toChatCompletionResponse(response: Response): Promise<Response> {
  const raw: unknown = await response.json();
  const result = isRecord(raw) ? (raw as ResponsesApiResult) : {};
  if (result.error || !Array.isArray(result.output)) {
    throw new ProviderError('CHAT_FAILED', '原生联网接口未返回有效的 Responses API 结果');
  }
  const texts: string[] = [];
  const sources = new Set<string>();
  const toolCalls: Array<{ id: unknown; type: 'function'; function: { name: unknown; arguments: unknown } }> = [];
  for (const item of result.output) {
    if (!isRecord(item)) continue;
    if (item.type === 'function_call') {
      toolCalls.push({
        id: item.call_id,
        type: 'function',
        function: { name: item.name, arguments: item.arguments },
      });
    }
    if (item.type !== 'message') continue;
    for (const part of Array.isArray(item.content) ? item.content : []) {
      if (!isRecord(part)) continue;
      if (part.type === 'refusal' && typeof part.refusal === 'string' && part.refusal) texts.push(part.refusal);
      if (part.type !== 'output_text') continue;
      if (typeof part.text === 'string' && part.text) texts.push(part.text);
      for (const annotation of Array.isArray(part.annotations) ? part.annotations : []) {
        if (
          isRecord(annotation) &&
          annotation.type === 'url_citation' &&
          typeof annotation.url === 'string' &&
          /^https?:\/\/[^\s<>]+$/i.test(annotation.url)
        ) {
          sources.add(annotation.url);
        }
      }
    }
  }
  if (!texts.length && !toolCalls.length) {
    throw new ProviderError('CHAT_FAILED', '原生联网接口未返回可用的对话内容');
  }

  const content = texts.join('\n');
  const sourceList = [...sources].map((url, index) => `[${index + 1}](<${url}>)`).join(' · ');
  return Response.json({
    id: result.id,
    model: result.model,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: sourceList ? `${content}\n\n来源：${sourceList}` : content,
          ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: toolCalls.length ? 'tool_calls' : result.status === 'incomplete' ? 'length' : 'stop',
      },
    ],
  });
}
