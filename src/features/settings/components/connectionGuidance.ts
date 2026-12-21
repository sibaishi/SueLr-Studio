export type ProviderUrlPreset = {
  id: string;
  label: string;
  name: string;
  base: string;
};

export const PROVIDER_URL_PRESETS: readonly ProviderUrlPreset[] = [
  { id: 'openai', label: 'OpenAI', name: 'OpenAI', base: 'https://api.openai.com/v1' },
  {
    id: 'gemini',
    label: 'Gemini',
    name: 'Google Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
  },
  { id: 'volcengine', label: '火山方舟', name: '火山方舟', base: 'https://ark.cn-beijing.volces.com/api/v3' },
  { id: 'siliconflow', label: '硅基流动', name: '硅基流动', base: 'https://api.siliconflow.cn/v1' },
  { id: 'openrouter', label: 'OpenRouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1' },
  { id: 'ollama', label: 'Ollama 本地', name: 'Ollama 本地', base: 'http://127.0.0.1:11434/v1' },
];

export type ModelLibraryEntry = 'import' | 'manual';

export function formatConnectionSuccess(count: number) {
  return count > 0 ? `连接成功 · 发现 ${count} 个模型` : '连接成功，未返回模型列表';
}

export function describeConnectionFailure(message: string, code?: string) {
  const status = message.match(/\b(?:HTTP\s+|状态码[：:\s]*|\()(401|403|404)\b/i)?.[1];
  if (code === 'LOCAL_SERVICE_UNAVAILABLE') {
    return { message: '无法连接本地服务', guidance: '请检查本地服务是否已启动。' };
  }
  if (code === 'REMOTE_HOST_FORBIDDEN' || message.includes('不允许使用本机或内网地址')) {
    return { message: '服务地址不可用', guidance: '请填写允许访问的服务地址。' };
  }
  if (code?.endsWith('_TIMEOUT') || /超时|\b(?:time(?:d out|out)|ETIMEDOUT)\b/i.test(message)) {
    return { message: '连接超时', guidance: '请检查网络或代理。' };
  }
  if (
    code === 'SETTINGS_MODEL_LIST_AUTH_FAILED' ||
    status === '401' ||
    status === '403' ||
    /\b(?:unauthorized|forbidden)\b/i.test(message)
  ) {
    return { message: '服务拒绝了请求', guidance: '请检查 API 密钥和访问权限。' };
  }
  if (code === 'SETTINGS_MODEL_LIST_INVALID') {
    return { message: '模型列表格式有误', guidance: '请检查服务是否兼容模型列表接口。' };
  }
  if (code === 'SETTINGS_MODEL_LIST_NOT_FOUND' || status === '404') {
    return { message: '找不到模型列表接口', guidance: '请检查接口地址和模型列表路径。' };
  }
  if (code === 'SETTINGS_CONNECTION_UNREACHABLE' || /网络|fetch failed|failed to fetch|ECONNREFUSED/i.test(message)) {
    return { message: '未能连接模型服务', guidance: '请检查网络或代理。' };
  }
  return { message, guidance: message.includes('请') ? '' : '请检查接口地址和 API 密钥。' };
}
