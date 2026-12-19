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

export function getConnectionFailureGuidance(message: string) {
  const lower = message.toLowerCase();
  if (lower.includes('remote_host_forbidden') || message.includes('本机') || message.includes('内网')) {
    return '这个地址被安全策略拦截。面向普通使用时请填写公网 HTTPS 服务地址，不要填 localhost、127.0.0.1 或内网 IP。';
  }
  if (lower.includes('timeout') || message.includes('超时') || message.includes('网络')) {
    return '连接超时。请检查网络、代理设置，以及接口地址是否可以在浏览器或命令行中访问。';
  }
  if (
    message.includes('401') ||
    message.includes('403') ||
    lower.includes('unauthorized') ||
    lower.includes('forbidden')
  ) {
    return '服务拒绝了请求。请确认 API Key 是否正确、是否有余额或权限，以及认证方式是否匹配。';
  }
  if (message.includes('404')) {
    return '接口路径可能不对。通常需要填写服务根地址，例如 https://api.example.com/v1，而不是具体的 chat 或 models 路径。';
  }
  if (message.includes('模型') || lower.includes('model')) {
    return '连接到了服务，但没有拿到可用模型。请确认服务支持 /models，或稍后在设置里手动维护项目模型。';
  }
  return '请检查接口地址、API Key、服务商兼容性和代理设置。修正后可以再次点击测试连接。';
}
