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

// 数字 → 显示文本。fmt: general | number | integer | percent | currency，或 Excel 数字格式代码
const nfCache = new Map();
const nf = (opts) => {
  const k = JSON.stringify(opts);
  if (!nfCache.has(k)) nfCache.set(k, new Intl.NumberFormat('zh-CN', opts));
  return nfCache.get(k);
};

export function formatNumber(v, fmt) {
  if (!Number.isFinite(v)) return '#NUM!';
  if (fmt === undefined || fmt === null || fmt === '') fmt = 'general';
  switch (fmt) {
    case 'integer':
      return nf({ maximumFractionDigits: 0 }).format(v);
    case 'number':
      return nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
    case 'percent':
      return nf({ style: 'percent', maximumFractionDigits: 2 }).format(v);
    case 'currency':
      return nf({ style: 'currency', currency: 'CNY', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
    case 'thousands':
      return nf({ useGrouping: true, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
    case 'accounting': {
      const body = nf({ useGrouping: true, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(v));
      if (v < 0) return `(¥ ${body})`;
      if (v === 0) return '¥ -';
      return `¥ ${body}`;
    }
    case 'date':
      return formatDateSection(v, 'yyyy/m/d');
    case 'datetime':
      return formatDateSection(v, 'yyyy/m/d h:mm');
    case 'time':
      return formatDateSection(v, 'h:mm:ss');
    case 'scientific':
      return formatNumericSection(Math.abs(v), '0.00E+00', v < 0);
    case 'fraction':
      return formatFraction(v, '# ?/?');
    case 'text':
      return numberToText(v);
    case 'general': {
      // 常规：保留最多 12 位有效数字，去掉浮点噪声（0.1 + 0.2 → 0.3）
      const rounded = Number(v.toPrecision(12));
      if (Math.abs(rounded) >= 1e15) return rounded.toExponential(6);
      return String(rounded);
    }
    default:
      if (typeof fmt !== 'string' || /^general$/i.test(fmt.trim())) return formatNumber(v, 'general');
      if (fmt.trim() === '@') return numberToText(v);
      return formatCustomNumber(v, fmt);
  }
}

// ---------- 自定义数字格式 / 日期时间格式（Excel 数字格式代码） ----------

// 按分号拆分格式段（忽略引号与转义里的分号）：正数;负数;零;文本
function splitFmtSections(code) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (quoted) {
      cur += ch;
      if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      cur += ch;
      continue;
    }
    if (ch === '\\' && i + 1 < code.length) {
      cur += ch + code[++i];
      continue;
    }
    if (ch === ';') {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}

// 依据数值符号选段：负数第二段（没有则用第一段并前置负号）、零第三段、正数第一段
function pickFmtSection(v, sections) {
  if (v < 0) {
    if (sections.length >= 2) {
      return sections[1] === '' ? { sec: '', neg: true, sign: false } : { sec: sections[1], neg: true, sign: false };
    }
    return { sec: sections[0], neg: true, sign: true };
  }
  if (v === 0 && sections.length >= 3) return { sec: sections[2], neg: false, sign: false };
  return { sec: sections[0], neg: false, sign: false };
}

// 去掉引号、转义、颜色 / 条件 / 货币方括号后判断是不是日期时间格式
function isDateFmtCode(sec) {
  const bare = sec
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[([hms]+)\]/gi, '$1')
    .replace(/\[[^\]]*\]/g, '');
  return /[ymdhs]/i.test(bare);
}

// Excel 1900 日期系统序列号 → 年月日时分秒（序号 60 的 1900-02-29 闰年 bug 归到 1900-02-28）
function serialParts(serial) {
  let days = Math.floor(serial);
  let ms = Math.round((serial - days) * 86400000);
  if (ms >= 86400000) {
    days += 1;
    ms -= 86400000;
  }
  const base = days >= 60 ? Date.UTC(1899, 11, 30) : Date.UTC(1899, 11, 31);
  const d = new Date(base + days * 86400000 + ms);
  return {
    y: d.getUTCFullYear(),
    mo: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    wd: d.getUTCDay(),
    h: d.getUTCHours(),
    mi: d.getUTCMinutes(),
    s: d.getUTCSeconds(),
    ms: d.getUTCMilliseconds(),
  };
}

function formatDateSection(serial, sec) {
  if (serial < 0 || serial > 2958465) return '#NUM!'; // 超过 9999-12-31
  const parts = serialParts(serial);
  const hasAmPm = /AM\/PM|A\/P/i.test(sec) || /上午\/下午/.test(sec);
  const hour = hasAmPm ? (parts.h % 12 === 0 ? 12 : parts.h % 12) : parts.h;
  const ampm = parts.h < 12 ? '上午' : '下午';

  // 向后找下一个日期字母（跳过引号、转义、方括号），用来判断 m 是月还是分
  const readNextLetter = (from) => {
    let j = from;
    while (j < sec.length) {
      const ch = sec[j];
      if (ch === '"') {
        const e = sec.indexOf('"', j + 1);
        j = e < 0 ? sec.length : e + 1;
        continue;
      }
      if (ch === '\\') {
        j += 2;
        continue;
      }
      if (ch === '[') {
        const e = sec.indexOf(']', j + 1);
        j = e < 0 ? sec.length : e + 1;
        continue;
      }
      if (ch === '_' || ch === '*') {
        j += 2;
        continue;
      }
      if (/[a-z]/i.test(ch)) return ch.toLowerCase();
      j++;
    }
    return '';
  };

  let out = '';
  let i = 0;
  let prevTime = ''; // 上一个时间 token：'h' | 'm' | 's'
  while (i < sec.length) {
    const ch = sec[i];
    if (ch === '"') {
      const end = sec.indexOf('"', i + 1);
      if (end < 0) {
        out += sec.slice(i + 1);
        break;
      }
      out += sec.slice(i + 1, end);
      i = end + 1;
      continue;
    }
    if (ch === '\\') {
      if (i + 1 < sec.length) out += sec[i + 1];
      i += 2;
      continue;
    }
    if (ch === '_' || ch === '*') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      const end = sec.indexOf(']', i + 1);
      const inner = end < 0 ? '' : sec.slice(i + 1, end);
      i = end < 0 ? sec.length : end + 1;
      const elapsed = /^([hms]+)$/i.exec(inner);
      if (elapsed) {
        const unit = elapsed[1][0].toLowerCase();
        const width = elapsed[1].length >= 2 ? 2 : 1;
        const total = unit === 'h' ? Math.floor(serial * 24) : unit === 'm' ? Math.floor(serial * 1440) : Math.floor(serial * 86400);
        out += String(total).padStart(width, '0');
        prevTime = unit;
      } else if (inner.startsWith('$')) {
        out += inner.slice(1).split('-')[0];
      }
      continue;
    }
    const lower = ch.toLowerCase();
    if (lower === 'y' || lower === 'm' || lower === 'd' || lower === 'h' || lower === 's') {
      let j = i;
      while (j < sec.length && sec[j].toLowerCase() === lower) j++;
      const len = j - i;
      if (lower === 'y') {
        out += len <= 2 ? String(parts.y % 100).padStart(2, '0') : String(parts.y).padStart(4, '0');
        prevTime = '';
      } else if (lower === 'm') {
        const next = readNextLetter(j);
        const isMinute = next === 's' || prevTime === 'h';
        if (isMinute) {
          out += String(parts.mi).padStart(len >= 2 ? 2 : 1, '0');
          prevTime = 'm';
        } else {
          out += len >= 2 ? String(parts.mo).padStart(2, '0') : String(parts.mo);
          prevTime = '';
        }
      } else if (lower === 'd') {
        if (len >= 3) out += '周' + '日一二三四五六'[parts.wd];
        else out += String(parts.d).padStart(len >= 2 ? 2 : 1, '0');
        prevTime = '';
      } else if (lower === 'h') {
        out += String(hour).padStart(len >= 2 ? 2 : 1, '0');
        prevTime = 'h';
      } else if (lower === 's') {
        out += String(parts.s).padStart(len >= 2 ? 2 : 1, '0');
        prevTime = 's';
      }
      i = j;
      continue;
    }
    const rest = sec.slice(i);
    const ampmToken = /^(AM\/PM|A\/P|上午\/下午)/i.exec(rest);
    if (ampmToken) {
      const tok = ampmToken[1];
      if (tok === '上午/下午') out += ampm;
      else if (tok.toUpperCase() === 'A/P') out += parts.h < 12 ? '上' : '下';
      else out += parts.h < 12 ? 'AM' : 'PM';
      i += tok.length;
      prevTime = 'h';
      continue;
    }
    if (ch === '.' && /^\.0/.test(rest)) {
      const zeros = /^\.(0+)/.exec(rest)[1];
      out += '.' + String(parts.ms).padStart(3, '0').slice(0, zeros.length);
      i += 1 + zeros.length;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

// 把数值格式段切成 token：lit 字面量 / ph 占位符 / dot / comma / pct / exp 科学计数
function tokenizeFmtSection(sec) {
  const tokens = [];
  let i = 0;
  while (i < sec.length) {
    const ch = sec[i];
    if (ch === '"') {
      const end = sec.indexOf('"', i + 1);
      const text = end < 0 ? sec.slice(i + 1) : sec.slice(i + 1, end);
      tokens.push({ t: 'lit', v: text });
      i = end < 0 ? sec.length : end + 1;
      continue;
    }
    if (ch === '\\') {
      if (i + 1 < sec.length) tokens.push({ t: 'lit', v: sec[i + 1] });
      i += 2;
      continue;
    }
    if (ch === '_' || ch === '*') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      const end = sec.indexOf(']', i + 1);
      const inner = end < 0 ? '' : sec.slice(i + 1, end);
      i = end < 0 ? sec.length : end + 1;
      if (inner.startsWith('$')) tokens.push({ t: 'lit', v: inner.slice(1).split('-')[0] });
      continue; // [Red] / [>=100] 等颜色与条件忽略
    }
    if (ch === '0' || ch === '#' || ch === '?') {
      tokens.push({ t: 'ph', v: ch });
      i++;
      continue;
    }
    if (ch === '.') {
      tokens.push({ t: 'dot' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ t: 'comma' });
      i++;
      continue;
    }
    if (ch === '%' || ch === '％') {
      tokens.push({ t: 'pct' });
      i++;
      continue;
    }
    if ((ch === 'E' || ch === 'e') && (sec[i + 1] === '+' || sec[i + 1] === '-')) {
      const sign = sec[i + 1];
      i += 2;
      let zeros = 0;
      while (i < sec.length && (sec[i] === '0' || sec[i] === '#' || sec[i] === '?')) {
        zeros++;
        i++;
      }
      tokens.push({ t: 'exp', sign, zeros });
      continue;
    }
    tokens.push({ t: 'lit', v: ch });
    i++;
  }
  return tokens;
}

function formatNumericSection(absVal, sec, prefixSign) {
  const tokens = tokenizeFmtSection(sec);
  const phIdx = [];
  tokens.forEach((t, idx) => {
    if (t.t === 'ph') phIdx.push(idx);
  });
  const pctCount = tokens.filter((t) => t.t === 'pct').length;
  const expTok = tokens.find((t) => t.t === 'exp');

  if (!phIdx.length) {
    const text = tokens.map((t) => (t.t === 'lit' ? t.v : t.t === 'pct' ? '%' : '')).join('');
    if (text === '' && !expTok) return null;
    return (prefixSign ? '-' : '') + text;
  }
  const first = phIdx[0];
  const last = phIdx[phIdx.length - 1];
  const prefix = tokens
    .slice(0, first)
    .map((t) => (t.t === 'lit' ? t.v : t.t === 'pct' ? '%' : ''))
    .join('');
  const suffix = tokens
    .slice(last + 1)
    .map((t) => (t.t === 'lit' ? t.v : t.t === 'pct' ? '%' : ''))
    .join('');
  const scaled = absVal * Math.pow(100, pctCount);
  let body;
  if (expTok) {
    const dotAt = tokens.findIndex((t, idx) => t.t === 'dot' && idx > first && idx < last);
    const fracCount = dotAt >= 0 ? phIdx.filter((idx) => idx > dotAt).length : 0;
    const expZeros = Math.max(1, expTok.zeros || 1);
    const expStr = scaled === 0 ? '0e+0' : scaled.toExponential(Math.min(fracCount, 20));
    const [mant, ex] = expStr.split('e');
    const exNum = Number(ex) || 0;
    const sign = exNum < 0 ? '-' : expTok.sign === '+' ? '+' : '';
    body = `${mant}E${sign}${String(Math.abs(exNum)).padStart(expZeros, '0')}`;
  } else {
    const dotAt = tokens.findIndex((t, idx) => t.t === 'dot' && idx > first && idx < last);
    const intTokens = dotAt >= 0 ? tokens.slice(first, dotAt) : tokens.slice(first, last + 1);
    const fracTokens = dotAt >= 0 ? tokens.slice(dotAt + 1, last + 1) : [];
    const minInt = intTokens.filter((t) => t.t === 'ph' && t.v === '0').length;
    const useGrouping = intTokens.some((t) => t.t === 'comma');
    const fracPh = fracTokens.filter((t) => t.t === 'ph');
    const minFrac = fracPh.filter((t) => t.v === '0').length;
    const maxFrac = fracPh.length;
    body = nf({
      useGrouping,
      minimumIntegerDigits: Math.max(1, Math.min(21, minInt)),
      minimumFractionDigits: Math.min(20, minFrac),
      maximumFractionDigits: Math.min(20, maxFrac),
    }).format(scaled);
    if (minInt === 0 && Math.abs(scaled) < 1) body = body.replace(/^0(?=\.|$)/, '');
  }
  return (prefixSign ? '-' : '') + prefix + body + suffix;
}

// 会计专用格式代码（xlsx 导出用；导入时据此识别回 accounting）
export const ACCOUNTING_CODE = '_ "¥"* #,##0.00_ ;_ "¥"* -#,##0.00_ ;_ "¥"* "-"??_ ;_ @_ ';

// 分数格式（如 "# ?/?"、"??/??"、"# ?/8"）：按分母上限找最接近的分数；带整数占位符时输出带分数
function formatFraction(v, code) {
  const m = /^(.*?)([#0?]+)\s*\/\s*(\d+|[?#0]+)/.exec(code);
  if (!m) return formatNumber(v, 'general');
  const wholeMode = /[#0?]/.test(m[1]);
  const denTok = m[3];
  const maxDen = /^\d+$/.test(denTok) ? Math.max(1, Number(denTok)) : Math.pow(10, denTok.length) - 1;
  const abs = Math.abs(v);
  const whole = wholeMode ? Math.floor(abs + 1e-12) : 0;
  const frac = wholeMode ? abs - whole : abs;
  let bestNum = 0;
  let bestDen = 1;
  let bestErr = Infinity;
  for (let d = 1; d <= maxDen; d++) {
    const n = Math.round(frac * d);
    const err = Math.abs(frac - n / d);
    if (err < bestErr - 1e-12) {
      bestErr = err;
      bestNum = n;
      bestDen = d;
      if (err < 1e-10) break;
    }
  }
  const neg = v < 0 ? '-' : '';
  if (wholeMode) {
    if (bestNum === 0) return neg + String(whole);
    const wholeStr = whole === 0 ? '' : String(whole) + ' ';
    return `${neg}${wholeStr}${bestNum}/${bestDen}`;
  }
  const n = Math.round(abs * bestDen);
  if (n === 0) return '0';
  return `${neg}${n}/${bestDen}`;
}

// 自定义数字格式代码清洗：只允许数字占位、日期时间字母（ymdhs）、科学计数 E、引号字面量与常见符号
export function isValidFmtCode(code) {
  if (typeof code !== 'string') return false;
  const s = code.trim();
  if (!s || s.length > 80 || /[\u0000-\u001f]/.test(s)) return false;
  const bare = s
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/AM\/PM|A\/P|上午\/下午/gi, '')
    .replace(/E[+-]/g, 'E');
  return /^[0#?,.%％Ee+\-/:;@_*\s\ymdhsYMDHS¥￥$€£()]+$/.test(bare);
}

function fracDigitsOf(code) {
  const dot = code.indexOf('.');
  if (dot < 0) return 0;
  let n = 0;
  for (let i = dot + 1; i < code.length && /[0#?]/.test(code[i]); i++) n++;
  return n;
}

function decimalCount(v) {
  if (!Number.isFinite(v)) return 2;
  const s = String(Math.abs(Number(v.toPrecision(12))));
  const e = /e-(\d+)/.exec(s);
  if (e) return Math.min(10, Number(e[1]));
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

// 增加 / 减少小数位：返回新的格式（命名格式或等价格式代码）；日期 / 文本 / 分数不适用时原样返回
export function stepFormatDecimals(fmt, delta, value) {
  const f = fmt === undefined || fmt === null || fmt === '' ? 'general' : fmt;
  const d = delta >= 0 ? 1 : -1;
  const build = (dec, grouping, prefix = '', suffix = '') => {
    const n = Math.max(0, Math.min(10, dec));
    return prefix + (grouping ? '#,##0' : '0') + (n > 0 ? '.' + '0'.repeat(n) : '') + suffix;
  };
  if (f === 'text' || f === 'fraction' || f === 'date' || f === 'datetime' || f === 'time') return f;
  if (f === 'general') return build(decimalCount(value) + d, false);
  if (f === 'integer') return build(d, false);
  if (f === 'number' || f === 'thousands') return build(2 + d, true);
  if (f === 'currency') return build(2 + d, true, '"¥"');
  if (f === 'accounting') return d > 0 || 2 + d > 0 ? build(2 + d, true, '"¥"') : build(0, true, '"¥"');
  if (f === 'percent') return build(2 + d, false, '', '%');
  if (f === 'scientific') {
    const n = Math.max(0, Math.min(10, 2 + d));
    return '0' + (n > 0 ? '.' + '0'.repeat(n) : '') + 'E+00';
  }
  if (typeof f !== 'string') return f;
  const bare = f.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, '');
  if (/[ymdhs]/i.test(bare.replace(/[Ee][+-]/g, ''))) return f;
  if (bare.includes('@')) return f;
  const core = /[0#?][0#?,]*(?:\.[0#?]+)?/.exec(f);
  if (!core) return f;
  const cur = fracDigitsOf(core[0]);
  const grouping = core[0].includes(',');
  const next = Math.max(0, Math.min(10, cur + d));
  const suffix = bare.includes('%') || bare.includes('％') ? '%' : '';
  const prefixMatch = /^[^0#?]*/.exec(f);
  const prefix = prefixMatch && /[¥￥$€£]/.test(prefixMatch[0]) ? prefixMatch[0] : '';
  const rebuilt = (prefix ? '' : '') + (grouping ? '#,##0' : '0') + (next > 0 ? '.' + '0'.repeat(next) : '') + suffix;
  return f.slice(0, core.index) + rebuilt + f.slice(core.index + core[0].length + (suffix && f[core.index + core[0].length] === suffix ? 1 : 0));
}

function formatCustomNumber(v, code) {
  const sections = splitFmtSections(String(code));
  const picked = pickFmtSection(v, sections);
  if (picked.sec === '') return '';
  const absVal = Math.abs(v);
  if (isDateFmtCode(picked.sec)) {
    if (picked.neg) return '#NUM!';
    return formatDateSection(absVal, picked.sec);
  }
  const bareSec = picked.sec.replace(/"[^"]*"/g, '').replace(/\\./g, '');
  if (bareSec.includes('/') && /[0#?]\s*\/\s*(?:[0#?]+|\d+)/.test(bareSec)) {
    return (picked.sign ? '-' : '') + formatFraction(absVal, picked.sec);
  }
  const out = formatNumericSection(absVal, picked.sec, picked.sign);
  if (out === null) return formatNumber(picked.sign ? -absVal : absVal, 'general');
  return out;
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

// F4：切换光标附近引用的绝对 / 相对形式（A1 → $A$1 → A$1 → $A1 → A1）。
// pos 为光标位置（0..text.length）。返回 { text, start, end }（end 为切换后引用末尾，便于放回光标）或 null。
export function cycleRefAt(text, pos) {
  const src = String(text || '');
  const p = Math.max(0, Math.min(Number.isFinite(pos) ? pos : src.length, src.length));
  const re = /(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d*)/g;
  let m;
  let contain = null;
  let before = null;
  let after = null;
  while ((m = re.exec(src))) {
    const start = m.index;
    const end = start + m[0].length;
    const prev = start > 0 ? src[start - 1] : '';
    const next = src[end] || '';
    // 排除标识符 / 函数名 / 字符串片段：前后紧挨着字母、数字、下划线、$ 或点的不算引用
    if (/[A-Za-z0-9_$.]/.test(prev)) continue;
    if (next === '(' || /[A-Za-z0-9_$]/.test(next)) continue;
    const colAbs = m[1] === '$';
    const col = m[2];
    const rowAbs = m[3] === '$';
    const row = m[4];
    // 超出当前表格范围（52 列 / 2000 行）的当普通文本
    const colNum = colIndex(col);
    if (colNum < 0 || colNum >= 52 || Number(row) < 1 || Number(row) > 2000) continue;
    const item = { start, end, colAbs, col, rowAbs, row };
    if (p >= start && p <= end) {
      contain = item;
      break;
    }
    if (end <= p) before = item;
    else if (!after) after = item;
  }
  const target = contain || before || after;
  if (!target) return null;
  let nextColAbs;
  let nextRowAbs;
  if (!target.colAbs && !target.rowAbs) {
    nextColAbs = true;
    nextRowAbs = true;
  } else if (target.colAbs && target.rowAbs) {
    nextColAbs = false;
    nextRowAbs = true;
  } else if (!target.colAbs && target.rowAbs) {
    nextColAbs = true;
    nextRowAbs = false;
  } else {
    nextColAbs = false;
    nextRowAbs = false;
  }
  const ref = (nextColAbs ? '$' : '') + target.col + (nextRowAbs ? '$' : '') + target.row;
  return {
    text: src.slice(0, target.start) + ref + src.slice(target.end),
    start: target.start,
    end: target.start + ref.length,
  };
}
