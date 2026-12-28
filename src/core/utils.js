// 单元格地址、数字格式、TSV（制表符分隔文本）等通用工具

export const colName = (c) => {
  let s = '';
  c += 1;
  while (c > 0) {
    const m = (c - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    c = Math.floor((c - 1) / 26);
  }
  return s;
};

export const colIndex = (name) => {
  let n = 0;
  for (const ch of String(name).toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

export const keyOf = (r, c) => colName(c) + (r + 1);

export const parseKey = (key) => {
  const m = /^([A-Z]+)(\d+)$/.exec(key);
  if (!m) return null;
  return { r: Number(m[2]) - 1, c: colIndex(m[1]) };
};

export const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);

// 数字 → 显示文本。fmt: general | number | integer | percent | currency
const nfCache = new Map();
const nf = (opts) => {
  const k = JSON.stringify(opts);
  if (!nfCache.has(k)) nfCache.set(k, new Intl.NumberFormat('zh-CN', opts));
  return nfCache.get(k);
};

export function formatNumber(v, fmt) {
  if (!Number.isFinite(v)) return '#NUM!';
  switch (fmt) {
    case 'integer':
      return nf({ maximumFractionDigits: 0 }).format(v);
    case 'number':
      return nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
    case 'percent':
      return nf({ style: 'percent', maximumFractionDigits: 2 }).format(v);
    case 'currency':
      return nf({ style: 'currency', currency: 'CNY', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
    default: {
      // 常规：保留最多 12 位有效数字，去掉浮点噪声（0.1 + 0.2 → 0.3）
      const rounded = Number(v.toPrecision(12));
      if (Math.abs(rounded) >= 1e15) return rounded.toExponential(6);
      return String(rounded);
    }
  }
}

export const numberToText = (v) => {
  if (!Number.isFinite(v)) return '#NUM!';
  const rounded = Number(v.toPrecision(12));
  return String(rounded);
};

// 根据计算结果 + 数字格式，得到单元格里显示的文本和类型（类型用于默认对齐）
export function displayOf(result, fmt) {
  if (!result) return { text: '', kind: 'empty' };
  if (result.error) return { text: result.error, kind: 'error' };
  const v = result.value;
  if (v === null || v === undefined || v === '') return { text: '', kind: 'empty' };
  if (typeof v === 'number') return { text: formatNumber(v, fmt || 'general'), kind: 'number' };
  if (typeof v === 'boolean') return { text: v ? 'TRUE' : 'FALSE', kind: 'bool' };
  return { text: String(v), kind: 'text' };
}

// ---------- TSV（制表符分隔）解析与生成，用于复制粘贴 ----------

export function parseDelimited(text, delimiter = '\t') {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  let i = 0;
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  while (i < src.length) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell === '') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      row.push(cell);
      cell = '';
      i++;
      continue;
    }
    if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
      continue;
    }
    cell += ch;
    i++;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  // 去掉末尾完全空的行（复制时常见的最后一个换行）
  while (rows.length > 1 && rows[rows.length - 1].every((x) => x === '')) rows.pop();
  return rows;
}

export function toTSV(matrix) {
  return matrix
    .map((row) =>
      row
        .map((cell) => {
          const s = String(cell ?? '');
          return /[\t\n"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
        })
        .join('\t')
    )
    .join('\n');
}
