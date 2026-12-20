export interface CubeLutData {
  name: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  table: Float32Array;
}

export interface CubeLutState {
  lut: CubeLutData;
  strength: number;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : Math.min(value, max);
}

function parseTriplet(parts: string[], lineNumber: number): [number, number, number] {
  if (parts.length < 3) {
    throw new Error(`.cube LUT 第 ${lineNumber} 行格式无效，需要 3 个数值`);
  }
  const r = Number(parts[0]);
  const g = Number(parts[1]);
  const b = Number(parts[2]);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    throw new Error(`.cube LUT 第 ${lineNumber} 行包含无效数字`);
  }
  return [r, g, b];
}

/**
 * Parses standard Adobe / DaVinci Resolve 3D `.cube` LUT text.
 */
export function parseCubeLut(text: string, fallbackName = '未命名 LUT'): CubeLutData {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new Error('.cube LUT 文件内容为空');
  }

  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let title = fallbackName.replace(/\.cube$/i, '').trim() || '未命名 LUT';
  let size = 0;
  let has1DSize = false;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const commentIndex = rawLine.indexOf('#');
    const line = (commentIndex >= 0 ? rawLine.slice(0, commentIndex) : rawLine).trim();
    if (!line) continue;

    const lineNumber = i + 1;
    const upper = line.toUpperCase();

    if (upper.startsWith('TITLE')) {
      const rest = line.slice(5).trim();
      if (rest) {
        const unquoted = rest.replace(/^"(.*)"$/, '$1').trim();
        if (unquoted) title = unquoted;
      }
      continue;
    }

    if (upper.startsWith('LUT_1D_SIZE')) {
      has1DSize = true;
      continue;
    }

    if (upper.startsWith('LUT_3D_SIZE')) {
      const tokens = line.split(/\s+/);
      const parsed = Number(tokens[1]);
      if (!Number.isInteger(parsed) || parsed < 2 || parsed > 65) {
        throw new Error(`.cube LUT 尺寸无效：${tokens[1] ?? '未知'}（仅支持 2 至 65 的 3D LUT）`);
      }
      size = parsed;
      continue;
    }

    if (upper.startsWith('DOMAIN_MIN')) {
      const tokens = line.split(/\s+/).slice(1);
      domainMin = parseTriplet(tokens, lineNumber);
      continue;
    }

    if (upper.startsWith('DOMAIN_MAX')) {
      const tokens = line.split(/\s+/).slice(1);
      domainMax = parseTriplet(tokens, lineNumber);
      continue;
    }

    if (upper.startsWith('LUT_3D_INPUT_RANGE') || upper.startsWith('LUT_1D_INPUT_RANGE')) {
      continue;
    }

    const tokens = line.split(/\s+/);
    if (tokens.length !== 3) {
      throw new Error(`.cube LUT 第 ${lineNumber} 行无法解析：${line.slice(0, 48)}`);
    }
    const [r, g, b] = parseTriplet(tokens, lineNumber);
    values.push(r, g, b);
  }

  if (size === 0) {
    if (has1DSize) {
      throw new Error('暂不支持 1D LUT，请导入标准 3D .cube LUT 文件');
    }
    throw new Error('.cube 文件缺少有效的 LUT_3D_SIZE 声明');
  }

  for (let c = 0; c < 3; c += 1) {
    if (domainMax[c] <= domainMin[c]) {
      throw new Error('.cube LUT 的 DOMAIN_MIN / DOMAIN_MAX 范围无效');
    }
  }

  const expectedEntries = size * size * size;
  const actualEntries = values.length / 3;
  if (values.length !== expectedEntries * 3) {
    throw new Error(`.cube LUT 数据条目数量不匹配：预期 ${expectedEntries} 组，实际 ${Math.floor(actualEntries)} 组`);
  }

  return {
    name: title,
    size,
    domainMin,
    domainMax,
    table: Float32Array.from(values),
  };
}

/**
 * Applies a 3D `.cube` LUT in-place to RGBA ImageData pixels using fast trilinear interpolation.
 * Per Adobe `.cube` specification, R varies fastest: idx = (b * size * size + g * size + r) * 3.
 */
export function applyCubeLutToImageData(data: Uint8ClampedArray, lut: CubeLutData, strength = 1): Uint8ClampedArray {
  const mix = clamp(strength, 0, 1);
  if (mix <= 0) return data;

  const { size, domainMin, domainMax, table } = lut;
  if (size < 2 || table.length < size * size * size * 3) return data;

  const maxIdx = size - 1;
  const strideG = size * 3;
  const strideB = size * size * 3;
  const invSpanR = 1 / Math.max(1e-6, domainMax[0] - domainMin[0]);
  const invSpanG = 1 / Math.max(1e-6, domainMax[1] - domainMin[1]);
  const invSpanB = 1 / Math.max(1e-6, domainMax[2] - domainMin[2]);
  const minR = domainMin[0];
  const minG = domainMin[1];
  const minB = domainMin[2];

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;

    const origR = data[i];
    const origG = data[i + 1];
    const origB = data[i + 2];

    const nr = clamp((origR / 255 - minR) * invSpanR, 0, 1) * maxIdx;
    const ng = clamp((origG / 255 - minG) * invSpanG, 0, 1) * maxIdx;
    const nb = clamp((origB / 255 - minB) * invSpanB, 0, 1) * maxIdx;

    const r0 = Math.floor(nr);
    const g0 = Math.floor(ng);
    const b0 = Math.floor(nb);
    const r1 = r0 < maxIdx ? r0 + 1 : maxIdx;
    const g1 = g0 < maxIdx ? g0 + 1 : maxIdx;
    const b1 = b0 < maxIdx ? b0 + 1 : maxIdx;

    const dr = nr - r0;
    const dg = ng - g0;
    const db = nb - b0;

    const r0Off = r0 * 3;
    const r1Off = r1 * 3;
    const g0Off = g0 * strideG;
    const g1Off = g1 * strideG;
    const b0Off = b0 * strideB;
    const b1Off = b1 * strideB;

    const i000 = b0Off + g0Off + r0Off;
    const i100 = b0Off + g0Off + r1Off;
    const i010 = b0Off + g1Off + r0Off;
    const i110 = b0Off + g1Off + r1Off;
    const i001 = b1Off + g0Off + r0Off;
    const i101 = b1Off + g0Off + r1Off;
    const i011 = b1Off + g1Off + r0Off;
    const i111 = b1Off + g1Off + r1Off;

    // Channel 0 (R)
    const c00r = table[i000] + (table[i100] - table[i000]) * dr;
    const c10r = table[i010] + (table[i110] - table[i010]) * dr;
    const c01r = table[i001] + (table[i101] - table[i001]) * dr;
    const c11r = table[i011] + (table[i111] - table[i011]) * dr;
    const c0r = c00r + (c10r - c00r) * dg;
    const c1r = c01r + (c11r - c01r) * dg;
    const lutR = (c0r + (c1r - c0r) * db) * 255;

    // Channel 1 (G)
    const c00g = table[i000 + 1] + (table[i100 + 1] - table[i000 + 1]) * dr;
    const c10g = table[i010 + 1] + (table[i110 + 1] - table[i010 + 1]) * dr;
    const c01g = table[i001 + 1] + (table[i101 + 1] - table[i001 + 1]) * dr;
    const c11g = table[i011 + 1] + (table[i111 + 1] - table[i011 + 1]) * dr;
    const c0g = c00g + (c10g - c00g) * dg;
    const c1g = c01g + (c11g - c01g) * dg;
    const lutG = (c0g + (c1g - c0g) * db) * 255;

    // Channel 2 (B)
    const c00b = table[i000 + 2] + (table[i100 + 2] - table[i000 + 2]) * dr;
    const c10b = table[i010 + 2] + (table[i110 + 2] - table[i010 + 2]) * dr;
    const c01b = table[i001 + 2] + (table[i101 + 2] - table[i001 + 2]) * dr;
    const c11b = table[i011 + 2] + (table[i111 + 2] - table[i011 + 2]) * dr;
    const c0b = c00b + (c10b - c00b) * dg;
    const c1b = c01b + (c11b - c01b) * dg;
    const lutB = (c0b + (c1b - c0b) * db) * 255;

    data[i] = Math.round(clamp(origR + (lutR - origR) * mix, 0, 255));
    data[i + 1] = Math.round(clamp(origG + (lutG - origG) * mix, 0, 255));
    data[i + 2] = Math.round(clamp(origB + (lutB - origB) * mix, 0, 255));
  }

  return data;
}
