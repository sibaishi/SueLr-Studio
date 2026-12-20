import path from 'node:path';
import zlib from 'node:zlib';
import { ValidationError } from '../../app/errors/index.ts';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;

const MAX_DOCX_XML_BYTES = 20 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 100_000;
const MAX_EOCD_SEARCH_BYTES = 65_557;

const UNSUPPORTED_BINARY_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.zip',
  '.rar',
  '.7z',
  '.gz',
  '.tar',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.mp3',
  '.wav',
  '.ogg',
  '.flac',
  '.m4a',
  '.mp4',
  '.mov',
  '.webm',
  '.avi',
  '.mkv',
  '.exe',
  '.dmg',
]);

export interface ParsedDocumentResult {
  text: string;
  format: 'docx' | 'csv' | 'tsv' | 'text';
  rowCount?: number;
  rows?: string[];
  charCount: number;
}

function decodeXmlEntities(input: string): string {
  if (!input?.includes('&')) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    switch (entity) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        return match;
    }
  });
}

function normalizeDocumentText(raw: string): string {
  const normalized = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \f\v]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return normalized.length > MAX_OUTPUT_CHARS ? normalized.slice(0, MAX_OUTPUT_CHARS) : normalized;
}

function findZipEndOfCentralDirectory(buffer: Buffer): number {
  if (buffer.length < 22) return -1;
  const minOffset = Math.max(0, buffer.length - MAX_EOCD_SEARCH_BYTES);
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== EOCD_SIGNATURE) continue;
    const commentLength = buffer.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength === buffer.length) {
      return offset;
    }
  }
  return -1;
}

interface ZipEntryMetadata {
  fileName: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function findZipEntry(buffer: Buffer, targetName: string): ZipEntryMetadata | null {
  const eocdOffset = findZipEndOfCentralDirectory(buffer);
  if (eocdOffset < 0) {
    throw new ValidationError('INVALID_DOCX', '无效的 Word (.docx) 文件：缺少 ZIP 目录结尾标识');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (centralDirOffset + centralDirSize > eocdOffset) {
    throw new ValidationError('INVALID_DOCX', '无效的 Word (.docx) 文件：ZIP 中央目录边界损坏');
  }

  let cursor = centralDirOffset;
  const end = centralDirOffset + centralDirSize;
  const normalizedTarget = targetName.toLowerCase();

  for (let i = 0; i < totalEntries && cursor + 46 <= end; i += 1) {
    if (buffer.readUInt32LE(cursor) !== CENTRAL_DIR_SIGNATURE) {
      throw new ValidationError('INVALID_DOCX', '无效的 Word (.docx) 文件：ZIP 中央目录签名损坏');
    }

    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nameEnd = cursor + 46 + fileNameLength;
    if (nameEnd > end) {
      throw new ValidationError('INVALID_DOCX', '无效的 Word (.docx) 文件：ZIP 文件名越界');
    }

    const rawFileName = buffer.subarray(cursor + 46, nameEnd).toString('utf8');
    const normalizedName = rawFileName.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();

    if (normalizedName === normalizedTarget) {
      return {
        fileName: rawFileName,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      };
    }

    cursor = nameEnd + extraLength + commentLength;
  }

  return null;
}

function extractZipEntryBuffer(buffer: Buffer, entry: ZipEntryMetadata): Buffer {
  if (entry.uncompressedSize > MAX_DOCX_XML_BYTES || entry.compressedSize > MAX_DOCX_XML_BYTES) {
    throw new ValidationError('DOCX_TOO_LARGE', 'Word 文档正文解压后体积超过 20MB 安全上限');
  }

  const lfhOffset = entry.localHeaderOffset;
  if (lfhOffset + 30 > buffer.length || buffer.readUInt32LE(lfhOffset) !== LOCAL_FILE_HEADER_SIGNATURE) {
    throw new ValidationError('INVALID_DOCX', '无效的 Word (.docx) 文件：本地文件头损坏');
  }

  const fileNameLength = buffer.readUInt16LE(lfhOffset + 26);
  const extraLength = buffer.readUInt16LE(lfhOffset + 28);
  const dataStart = lfhOffset + 30 + fileNameLength + extraLength;
  const dataEnd = dataStart + entry.compressedSize;

  if (dataStart < 0 || dataEnd > buffer.length) {
    throw new ValidationError('INVALID_DOCX', '无效的 Word (.docx) 文件：压缩数据区越界');
  }

  const compressedData = buffer.subarray(dataStart, dataEnd);
  let output: Buffer;

  if (entry.compressionMethod === 0) {
    output = compressedData;
  } else if (entry.compressionMethod === 8) {
    try {
      output = zlib.inflateRawSync(compressedData, { maxOutputLength: MAX_DOCX_XML_BYTES });
    } catch (error: unknown) {
      const code = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
      if (code === 'ERR_BUFFER_TOO_LARGE' || error instanceof RangeError) {
        throw new ValidationError('DOCX_TOO_LARGE', 'Word 文档正文解压后体积超过 20MB 安全上限');
      }
      throw new ValidationError('INVALID_DOCX', 'Word (.docx) 文件解压失败，文件可能已损坏');
    }
  } else {
    throw new ValidationError(
      'UNSUPPORTED_DOCX_COMPRESSION',
      `不支持的 Word (.docx) 压缩方式：${entry.compressionMethod}`,
    );
  }

  if (output.length > MAX_DOCX_XML_BYTES) {
    throw new ValidationError('DOCX_TOO_LARGE', 'Word 文档正文解压后体积超过 20MB 安全上限');
  }

  return output;
}

const DOCX_XML_TOKEN_RE =
  /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab(?:\s[^>]*)?\/>|<w:(?:br|cr)(?:\s[^>]*)?\/>|<w:tc(?:\s[^>]*)?>|<\/w:tc>|<\/w:p>|<\/w:tr>/gi;

function extractTextFromWordXml(xml: string): string {
  const output: string[] = [];
  let inTableCell = 0;
  let paragraphBuffer = '';
  let cellParagraphs: string[] = [];
  let rowCells: string[] = [];

  for (const match of xml.matchAll(DOCX_XML_TOKEN_RE)) {
    const token = match[0];
    const lower = token.toLowerCase();

    if (match[1] !== undefined) {
      paragraphBuffer += decodeXmlEntities(match[1]);
      continue;
    }

    if (lower.startsWith('<w:tab')) {
      paragraphBuffer += '\t';
      continue;
    }

    if (lower.startsWith('<w:br') || lower.startsWith('<w:cr')) {
      paragraphBuffer += '\n';
      continue;
    }

    if (lower.startsWith('<w:tc')) {
      inTableCell += 1;
      if (inTableCell === 1) {
        cellParagraphs = [];
        paragraphBuffer = '';
      }
      continue;
    }

    if (lower === '</w:p>') {
      if (inTableCell > 0) {
        const trimmed = paragraphBuffer.trim();
        if (trimmed) cellParagraphs.push(trimmed);
      } else {
        output.push(`${paragraphBuffer}\n`);
      }
      paragraphBuffer = '';
      continue;
    }

    if (lower === '</w:tc>') {
      if (inTableCell > 0) {
        const trimmed = paragraphBuffer.trim();
        if (trimmed) cellParagraphs.push(trimmed);
        paragraphBuffer = '';
        inTableCell -= 1;
        if (inTableCell === 0) {
          rowCells.push(cellParagraphs.join(' ').trim());
          cellParagraphs = [];
        }
      } else {
        if (paragraphBuffer) {
          output.push(paragraphBuffer);
          paragraphBuffer = '';
        }
        output.push(' | ');
      }
      continue;
    }

    if (lower === '</w:tr>') {
      if (rowCells.length > 0) {
        output.push(`${rowCells.join(' | ')}\n`);
        rowCells = [];
      } else {
        if (paragraphBuffer) {
          output.push(paragraphBuffer);
          paragraphBuffer = '';
        }
        output.push('\n');
      }
    }
  }

  if (paragraphBuffer) {
    output.push(paragraphBuffer);
  }
  if (rowCells.length > 0) {
    output.push(rowCells.join(' | '));
  }

  return normalizeDocumentText(output.join(''));
}

export function parseDocxBuffer(buffer: Buffer): string {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ValidationError('INVALID_DOCX', 'Word (.docx) 文件内容为空');
  }

  const entry = findZipEntry(buffer, 'word/document.xml');
  if (!entry) {
    throw new ValidationError('INVALID_DOCX', 'Word (.docx) 文件中缺少 word/document.xml 正文');
  }

  const xmlBuffer = extractZipEntryBuffer(buffer, entry);
  return extractTextFromWordXml(xmlBuffer.toString('utf8'));
}

function parseRfc4180Rows(raw: string, delimiter: ',' | '\t'): string[][] {
  const input = String(raw || '').replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
      continue;
    }

    if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') {
        i += 1;
      }
      row.push(cell.trim());
      if (row.some((item) => item.length > 0)) {
        records.push(row);
      }
      row = [];
      cell = '';
      continue;
    }

    cell += ch;
  }

  row.push(cell.trim());
  if (row.some((item) => item.length > 0)) {
    records.push(row);
  }

  return records;
}

function formatSingleLineCell(cell: string): string {
  return cell
    .replace(/\r\n?/g, '\n')
    .replace(/\s*\n+\s*/g, ' ')
    .trim();
}

function escapeMarkdownTableCell(cell: string): string {
  return formatSingleLineCell(cell).replace(/\|/g, '\\|');
}

export function parseDelimitedText(raw: string, delimiter: ',' | '\t'): ParsedDocumentResult {
  const format = delimiter === '\t' ? 'tsv' : 'csv';
  const records = parseRfc4180Rows(raw, delimiter);

  if (records.length === 0) {
    return {
      text: '',
      format,
      rowCount: 0,
      rows: [],
      charCount: 0,
    };
  }

  const colCount = records.reduce((max, record) => Math.max(max, record.length), 0);
  const rows: string[] = [];
  let text = '';

  if (records.length >= 2) {
    const headers = Array.from({ length: colCount }, (_, idx) => formatSingleLineCell(records[0][idx] || ''));
    const dataRecords = records.slice(1);

    for (const record of dataRecords) {
      const pairs: string[] = [];
      for (let i = 0; i < Math.max(headers.length, record.length); i += 1) {
        const value = formatSingleLineCell(record[i] || '');
        if (!value) continue;
        const header = headers[i] || `列${i + 1}`;
        pairs.push(`${header}: ${value}`);
      }
      if (pairs.length > 0) {
        rows.push(pairs.join(' | '));
      }
    }

    const mdLines: string[] = [];
    const headerCells = Array.from({ length: colCount }, (_, idx) =>
      escapeMarkdownTableCell(records[0][idx] || `列${idx + 1}`),
    );
    mdLines.push(`| ${headerCells.join(' | ')} |`);
    mdLines.push(`| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`);

    let charTotal = mdLines[0].length + mdLines[1].length + 2;
    for (const record of dataRecords) {
      const line = `| ${Array.from({ length: colCount }, (_, idx) => escapeMarkdownTableCell(record[idx] || '')).join(' | ')} |`;
      if (charTotal + line.length + 1 > MAX_OUTPUT_CHARS) {
        const remaining = MAX_OUTPUT_CHARS - charTotal;
        if (remaining > 1) {
          mdLines.push(line.slice(0, remaining - 1));
        }
        break;
      }
      mdLines.push(line);
      charTotal += line.length + 1;
    }

    text = mdLines.join('\n').slice(0, MAX_OUTPUT_CHARS);
  } else {
    const joined = records[0]
      .map((cell) => formatSingleLineCell(cell))
      .filter(Boolean)
      .join(' | ');
    if (joined) {
      rows.push(joined);
    }
    text = joined.slice(0, MAX_OUTPUT_CHARS);
  }

  return {
    text,
    format,
    rowCount: rows.length,
    rows,
    charCount: text.length,
  };
}

export function parseUploadedDocument({
  fileName,
  buffer,
}: {
  fileName: string;
  buffer: Buffer;
}): ParsedDocumentResult {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ValidationError('EMPTY_DOCUMENT', '上传的文档内容为空');
  }

  const ext = path.extname(String(fileName || '').trim()).toLowerCase();

  if (ext === '.docx') {
    const text = parseDocxBuffer(buffer);
    return {
      text,
      format: 'docx',
      charCount: text.length,
    };
  }

  if (ext === '.csv') {
    return parseDelimitedText(buffer.toString('utf8'), ',');
  }

  if (ext === '.tsv') {
    return parseDelimitedText(buffer.toString('utf8'), '\t');
  }

  if (UNSUPPORTED_BINARY_EXTENSIONS.has(ext)) {
    throw new ValidationError(
      'UNSUPPORTED_DOCUMENT_FORMAT',
      `暂不支持解析 ${ext} 格式文档，请上传 .docx / .csv / .tsv / .txt / .md / .json 文件`,
    );
  }

  const text = normalizeDocumentText(buffer.toString('utf8'));
  return {
    text,
    format: 'text',
    charCount: text.length,
  };
}
