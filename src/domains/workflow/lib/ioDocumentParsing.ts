export const ALLOWED_EXTENSIONS =
  /\.(png|jpg|jpeg|gif|webp|avif|bmp|svg|mp4|webm|mov|mkv|mp3|wav|ogg|aac|flac|pdf|docx|txt|md|markdown|json|csv|tsv|log|xml|html|css|js|ts|tsx|jsx|py|java|c|cpp|h|hpp|cs|go|rs|php|rb|sh|bat|ps1|yaml|yml)$/i;
export const TEXT_EXTENSIONS =
  /\.(pdf|txt|md|markdown|json|csv|tsv|log|xml|html|css|js|ts|tsx|jsx|py|java|c|cpp|h|hpp|cs|go|rs|php|rb|sh|bat|ps1|yaml|yml)$/i;
export const STRUCTURED_DOC_EXTENSIONS = /\.(docx|csv|tsv)$/i;
export const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const PDF_EXTENSION = /\.pdf$/i;
export const PDF_FALLBACK_MESSAGE = '该 PDF 为扫描件或加密压缩格式，请先转为图片或 Markdown/TXT 导入';
const IMAGE_EXTENSIONS = /\.(png|jpg|jpeg|gif|webp|avif|bmp|svg)$/i;
const VIDEO_EXTENSIONS = /\.(mp4|webm|mov|mkv)$/i;
const AUDIO_EXTENSIONS = /\.(mp3|wav|ogg|aac|flac)$/i;

export type FileKind = 'image' | 'video' | 'audio' | 'other';
const KIND_ORDER: Record<FileKind, number> = { image: 0, video: 1, audio: 2, other: 3 };

export interface FileThumb {
  _id: number;
  name: string;
  kind: FileKind;
  thumbnail: string;
  objectUrl: string;
  uploadedUrl?: string;
}

export function isPersistentFileUrl(value: unknown) {
  const str = String(value || '');
  return /^(\/api\/|https?:\/\/|data:)/.test(str);
}

export function buildPersistentContentSignature(value: unknown) {
  if (!Array.isArray(value)) return '';
  return value.map((item) => (isPersistentFileUrl(item) ? String(item) : '')).join('\u0001');
}

export function buildStringArraySignature(value: unknown) {
  if (!Array.isArray(value)) return '';
  return value.map((item) => String(item || '')).join('\u0001');
}

export function classifyFile(file: File): FileKind {
  if (IMAGE_EXTENSIONS.test(file.name) || file.type.startsWith('image/')) return 'image';
  if (VIDEO_EXTENSIONS.test(file.name) || file.type.startsWith('video/')) return 'video';
  if (AUDIO_EXTENSIONS.test(file.name) || file.type.startsWith('audio/')) return 'audio';
  return 'other';
}

function decodePdfBytes(bytes: number[]): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  const arr = new Uint8Array(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(arr);
  } catch {
    return new TextDecoder('latin1').decode(arr);
  }
}

function decodePdfLiteralString(raw: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      bytes.push(raw.charCodeAt(i) & 0xff);
      continue;
    }
    const next = raw[i + 1];
    if (next === undefined) break;
    i += 1;
    if (next === '\r') {
      if (raw[i + 1] === '\n') i += 1;
      continue;
    }
    if (next === '\n') continue;
    if (next === 'n') bytes.push(10);
    else if (next === 'r') bytes.push(13);
    else if (next === 't') bytes.push(9);
    else if (next === 'b') bytes.push(8);
    else if (next === 'f') bytes.push(12);
    else if (next >= '0' && next <= '7') {
      let oct = next;
      if (raw[i + 1] >= '0' && raw[i + 1] <= '7') {
        oct += raw[i + 1];
        i += 1;
      }
      if (raw[i + 1] >= '0' && raw[i + 1] <= '7') {
        oct += raw[i + 1];
        i += 1;
      }
      bytes.push(Number.parseInt(oct, 8) & 0xff);
    } else {
      bytes.push(next.charCodeAt(0) & 0xff);
    }
  }
  return decodePdfBytes(bytes);
}

function decodePdfHexString(hex: string): string {
  const cleaned = hex.replace(/\s+/g, '');
  if (!cleaned || /[^0-9a-fA-F]/.test(cleaned)) return '';
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 2) {
    bytes.push(Number.parseInt(padded.slice(i, i + 2), 16));
  }
  return decodePdfBytes(bytes);
}

function readPdfLiteralAt(source: string, openIdx: number): { text: string; nextIdx: number } {
  let depth = 0;
  let i = openIdx;
  let content = '';
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\' && i + 1 < source.length) {
      content += ch + source[i + 1];
      i += 2;
      continue;
    }
    if (ch === '(') {
      if (depth > 0) content += ch;
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === ')') {
      depth -= 1;
      i += 1;
      if (depth === 0) break;
      content += ch;
      continue;
    }
    if (depth > 0) content += ch;
    i += 1;
  }
  return { text: decodePdfLiteralString(content), nextIdx: i };
}

export function extractPdfPlainText(arrayBuffer: ArrayBuffer): string {
  const source = new TextDecoder('latin1').decode(new Uint8Array(arrayBuffer));
  const blocks = source.match(/BT\b[\s\S]*?\bET\b/g);
  if (!blocks || blocks.length === 0) return '';

  const lines: string[] = [];
  for (const block of blocks) {
    let buffer = '';
    let i = 0;
    while (i < block.length) {
      const ch = block[i];
      if (ch === '(') {
        const { text, nextIdx } = readPdfLiteralAt(block, i);
        const rest = block.slice(nextIdx, nextIdx + 12);
        if (/^\s*(?:Tj|'|")/.test(rest)) {
          buffer += text;
          if (/^\s*['"]/.test(rest)) {
            lines.push(buffer);
            buffer = '';
          }
        }
        i = nextIdx;
        continue;
      }
      if (ch === '<' && block[i + 1] !== '<') {
        const closeIdx = block.indexOf('>', i + 1);
        if (closeIdx > i) {
          const rest = block.slice(closeIdx + 1, closeIdx + 13);
          if (/^\s*(?:Tj|'|")/.test(rest)) {
            buffer += decodePdfHexString(block.slice(i + 1, closeIdx));
          }
          i = closeIdx + 1;
          continue;
        }
      }
      if (ch === '[') {
        let j = i + 1;
        let segment = '';
        while (j < block.length && block[j] !== ']') {
          if (block[j] === '(') {
            const { text, nextIdx } = readPdfLiteralAt(block, j);
            segment += text;
            j = nextIdx;
            continue;
          }
          if (block[j] === '<' && block[j + 1] !== '<') {
            const closeIdx = block.indexOf('>', j + 1);
            if (closeIdx > j) {
              segment += decodePdfHexString(block.slice(j + 1, closeIdx));
              j = closeIdx + 1;
              continue;
            }
          }
          const numMatch = block.slice(j).match(/^-?\d+(?:\.\d+)?/);
          if (numMatch) {
            if (Number(numMatch[0]) <= -180 && segment && !segment.endsWith(' ')) segment += ' ';
            j += numMatch[0].length;
            continue;
          }
          j += 1;
        }
        if (block[j] === ']') {
          const rest = block.slice(j + 1, j + 10);
          if (/^\s*TJ\b/.test(rest)) buffer += segment;
          i = j + 1;
          continue;
        }
      }
      if (ch === 'T' && (block[i + 1] === '*' || block[i + 1] === 'd' || block[i + 1] === 'D') && buffer.trim()) {
        lines.push(buffer);
        buffer = '';
        i += 2;
        continue;
      }
      i += 1;
    }
    if (buffer.trim()) lines.push(buffer);
  }

  const rawText = lines
    .map((line) => line.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim())
    .filter(Boolean)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (rawText.length < 2) return '';
  const nonSpace = rawText.replace(/\s+/g, '');
  if (nonSpace.length < 2) return '';
  const readableMatches = nonSpace.match(
    /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffefA-Za-z0-9.,!?;:'"()[\]{}\-_/+@#%&*=<>~`]/g,
  );
  const readableCount = readableMatches?.length ?? 0;
  if (readableCount / nonSpace.length < 0.72) return '';
  if (!/[\u4e00-\u9fffA-Za-z0-9]/.test(nonSpace)) return '';
  return rawText;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function formatParsedDocNotice(parsed: {
  format: 'docx' | 'csv' | 'tsv' | 'text';
  rowCount?: number;
  charCount: number;
}): string {
  if (parsed.format === 'docx') {
    return `已解析 Word 文档（${parsed.charCount.toLocaleString('zh-CN')} 字）`;
  }
  if (parsed.format === 'csv' || parsed.format === 'tsv') {
    const label = parsed.format.toUpperCase();
    if (typeof parsed.rowCount === 'number' && Number.isFinite(parsed.rowCount)) {
      return `已解析 ${label}（${parsed.rowCount.toLocaleString('zh-CN')} 行）`;
    }
    return `已解析 ${label}（${parsed.charCount.toLocaleString('zh-CN')} 字）`;
  }
  return `已解析文档（${parsed.charCount.toLocaleString('zh-CN')} 字）`;
}

export function sortFilesByOrder(files: FileThumb[], fileOrder: number[]) {
  const orderMap = new Map(fileOrder.map((id, i) => [id, i]));
  return [...files].sort((a, b) => {
    const kd = (KIND_ORDER[a.kind] ?? 99) - (KIND_ORDER[b.kind] ?? 99);
    if (kd !== 0) return kd;
    const ai = orderMap.get(a._id);
    const bi = orderMap.get(b._id);
    if (ai !== undefined && bi !== undefined) return ai - bi;
    if (ai !== undefined) return -1;
    if (bi !== undefined) return 1;
    return 0;
  });
}
