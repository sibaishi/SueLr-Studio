const FIELD_LABELS: Readonly<Record<string, string>> = {
  'conversation.id': '对话 ID',
  'conversation.msgs': '对话消息',
  'image.id': '图片 ID',
  'video.id': '视频 ID',
  'relightConfig.azimuth': '方位角',
  'relightConfig.elevation': '仰角',
  'relightConfig.colorTemp': '色温',
  'relightConfig.intensity': '光照强度',
  cachedNodeOutputs: '已保存的节点结果',
  candidateUrls: '候选视频链接',
  convs: '对话列表',
  duration: '时长',
  edges: '连线列表',
  filePath: '文件路径',
  first_frame: '首帧图片链接',
  height: '高度',
  image: '参考图',
  image_urls: '参考图链接',
  input_audios: '参考音频链接',
  last_frame: '尾帧图片链接',
  mask: '蒙版',
  mediaUrl: '媒体链接',
  messages: '消息列表',
  model: '模型',
  n: '生成数量',
  name: '名称',
  nodes: '节点列表',
  prompt: '提示词',
  relightConfig: '光照设置',
  taskId: '任务 ID',
  tools: '工具列表',
  video_urls: '参考视频链接',
  width: '宽度',
};

export function formatValidationMessage(message: string) {
  if (/^(?:设置)?请求体必须为对象$/.test(message)) return '请检查输入后重试。';
  const match =
    /^([a-zA-Z_][\w.[\]-]*)\s+(必须|不能为空|包含非法字符|不是允许的|不在允许范围内|过长|长度超限)(.*)$/.exec(message);
  if (!match) return message;

  const [, path, rule, remainder] = match;
  const field = path.replace(/^workflow\./, '');
  const item = /^(\w+)\[(\d+)\](?:\.(id|type))?$/.exec(field);
  let label = Object.hasOwn(FIELD_LABELS, field) ? FIELD_LABELS[field] : '';
  if (item && Object.hasOwn(FIELD_LABELS, item[1])) {
    const group = FIELD_LABELS[item[1]].replace(/列表$/, '');
    label = `第 ${Number(item[2]) + 1} 项${group}${item[3] === 'id' ? ' ID' : item[3] === 'type' ? '类型' : ''}`;
  }
  if (!label) return '请检查输入后重试。';
  if (rule === '必须' && remainder === '为数组') return `「${label}」格式有误，请重新选择或填写。`;
  if (rule === '必须' && remainder === '为对象') return `「${label}」格式有误，请检查后重试。`;
  if (rule === '包含非法字符' && (field.endsWith('.id') || field === 'filePath')) {
    return `「${label}」含有不支持的字符，请检查。`;
  }
  if (field === 'duration' && remainder === '为 -1 或 4 到 30 的整数') {
    return '时长请选择「自动」或输入 4–30 秒的整数。';
  }
  return `「${label}」${rule}${remainder.replace(/[。！]$/, '')}。`;
}
