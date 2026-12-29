// 数据整理（批次 2 第 15 项）纯函数：分列、删除重复项、快速填充、序列生成、插入 / 删除单元格的格子搬移。
// 不依赖 DOM 与 store，可在 Node 里直接测试。
import { keyOf } from './utils.js';

// ---------- 分列（分隔符 / 固定宽度） ----------
export const T2C_DELIMS = ['tab', 'semicolon', 'comma', 'space', 'other'];
export const T2C_DELIM_LABELS = {
  tab: 'Tab 键',
  semicolon: '分号 ;',
  comma: '逗号 ,',
  space: '空格',
  other: '其他',
};
export const T2C_MAX_COLS = 200;

const T2C_WIDTH_ERROR = '固定宽度位置必须是正整数，用逗号分隔，如 3,7';

// 清洗分列配置：{ mode: 'delimiter' | 'fixed', delimiters, other, widths }
// widths 可传 "3,7" 或 [3, 7]（从第 1 个字符起每段的结束位置，单位是字符）。
export function parseT2CConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = src.mode === 'fixed' ? 'fixed' : 'delimiter';
  const rawD = src.delimiters && typeof src.delimiters === 'object' ? src.delimiters : {};
  const delimiters = {
    tab: !!rawD.tab,
    semicolon: !!rawD.semicolon,
    comma: !!rawD.comma,
    space: !!rawD.space,
    other: !!rawD.other,
  };
  const other = src.other === undefined || src.other === null ? '' : String(src.other).slice(0, 20);
  let widths = [];
  const widthsInput = src.widths === undefined || src.widths === null ? '' : src.widths;
  if (typeof widthsInput === 'string') {
    const text = widthsInput.trim();
    if (text !== '') {
      const tokens = text.split(/[\s,，、;；]+/).filter((t) => t !== '');
      for (const tok of tokens) {
        if (!/^\d+$/.test(tok)) return { ok: false, error: T2C_WIDTH_ERROR };
        widths.push(Number(tok));
      }
    }
  } else if (Array.isArray(widthsInput)) {
    for (const item of widthsInput) {
      const n = Number(item);
      if (!Number.isInteger(n)) return { ok: false, error: T2C_WIDTH_ERROR };
      widths.push(n);
    }
  } else {
    return { ok: false, error: T2C_WIDTH_ERROR };
  }

  if (mode === 'fixed') {
    if (!widths.length) return { ok: false, error: '请填写固定宽度位置，如 3,7（从第 1 个字符起每段的结束位置）' };
    if (widths.some((n) => n < 1)) return { ok: false, error: T2C_WIDTH_ERROR };
    if (widths.length > T2C_MAX_COLS) return { ok: false, error: `固定宽度位置过多（最多 ${T2C_MAX_COLS} 个）` };
    if (Math.max(...widths) > 10000) return { ok: false, error: '固定宽度位置过大（最多 10000）' };
    widths = [...new Set(widths)].sort((a, b) => a - b);
    return { ok: true, config: { mode, delimiters, other: '', widths } };
  }

  widths = [];
  if (!delimiters.tab && !delimiters.semicolon && !delimiters.comma && !delimiters.space && !delimiters.other) {
    return { ok: false, error: '请至少选择一种分隔符' };
  }
  if (delimiters.other && other === '') return { ok: false, error: '请填写其他分隔符' };
  return { ok: true, config: { mode, delimiters, other, widths } };
}

function delimiterChars(cfg) {
  const chars = [];
  const d = (cfg && cfg.delimiters) || {};
  if (d.tab) chars.push('\t');
  if (d.semicolon) chars.push(';');
  if (d.comma) chars.push(',');
  if (d.space) chars.push(' ');
  if (d.other) {
    for (const ch of String(cfg.other || '')) {
      if (!chars.includes(ch)) chars.push(ch);
    }
  }
  return chars;
}

// 按分隔符拆分：连续的分隔符保留空字段（Excel 默认不合并连续分隔符），但连续空格视为一个分隔符
export function splitByDelimiters(text, cfg = {}) {
  const s = String(text === undefined || text === null ? '' : text);
  const chars = delimiterChars(cfg);
  if (!chars.length) return [s];
  const spaceIsDelim = !!(cfg.delimiters && cfg.delimiters.space);
  const out = [];
  let cur = '';
  let prevSpace = false;
  for (const ch of s) {
    if (chars.includes(ch)) {
      if (ch === ' ' && spaceIsDelim && prevSpace) continue;
      out.push(cur);
      cur = '';
      prevSpace = ch === ' ';
    } else {
      cur += ch;
      prevSpace = false;
    }
  }
  out.push(cur);
  return out;
}

// 固定宽度拆分：widths 为各段结束位置（按字符计数，1 起）；超出字符串长度的段得到空串
export function splitByWidth(text, widths = []) {
  const chars = Array.from(String(text === undefined || text === null ? '' : text));
  const out = [];
  let start = 0;
  for (const w of [...widths].sort((a, b) => a - b)) {
    if (!Number.isInteger(w) || w <= start) continue;
    out.push(chars.slice(start, w).join(''));
    start = w;
  }
  out.push(chars.slice(start).join(''));
  if (out.length > T2C_MAX_COLS + 1) return out.slice(0, T2C_MAX_COLS);
  return out;
}

// 按已清洗的配置拆一行文本；返回字段数组
export function splitLine(text, config) {
  const cfg = config || {};
  if (cfg.mode === 'fixed') return splitByWidth(text, cfg.widths || []);
  return splitByDelimiters(text, cfg);
}

// 对话框预览：取前 limit 行非空文本拆分结果
export function previewT2C(texts, config, limit = 4) {
  const out = [];
  for (const text of texts || []) {
    const s = String(text === undefined || text === null ? '' : text);
    if (s === '') continue;
    out.push({ text: s, parts: splitLine(s, config) });
    if (out.length >= limit) break;
  }
  return out;
}

// ---------- 删除重复项 ----------
// 一行用作比较的签名：去首尾空格、忽略大小写后按列序列化
export function rowSignature(values) {
  return JSON.stringify((values || []).map((v) => String(v === undefined || v === null ? '' : v).trim().toLowerCase()));
}

// keys 为各行签名：保留每组第一条，返回相对下标数组 { keep, removed }
export function findDuplicateRows(keys) {
  const seen = new Set();
  const keep = [];
  const removed = [];
  (keys || []).forEach((k, i) => {
    if (seen.has(k)) removed.push(i);
    else {
      seen.add(k);
      keep.push(i);
    }
  });
  return { keep, removed };
}

// ---------- 快速填充（Flash Fill） ----------
// 从示例（每行 = 各源列的文本 + 目标列示例文本）推断一个变换，返回 { label, apply }；推断不出返回 null
const FLASH_SEPS = ['', ' ', '-', ', ', '/', '_', ':', '.', '，', '、', '：', '|'];
const FLASH_WORD_SPLIT = /[\s\u3000]+/;
const FLASH_SEG_SPLIT = /[-_/\\.:;、，。\s]+/;

function flashWords(s) {
  return String(s).split(FLASH_WORD_SPLIT).filter(Boolean);
}
function flashSegments(s) {
  return String(s).split(FLASH_SEG_SPLIT).filter(Boolean);
}

function titleCase(s) {
  return flashWords(s)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

const FLASH_UNARY = [
  { label: '复制原文', fn: (s) => s },
  { label: '转为大写', fn: (s) => s.toUpperCase() },
  { label: '转为小写', fn: (s) => s.toLowerCase() },
  { label: '首字母大写', fn: titleCase },
  { label: '去掉空格', fn: (s) => s.replace(/\s+/g, '') },
  { label: '只保留数字', fn: (s) => s.replace(/\D+/g, '') },
  { label: '只保留字母', fn: (s) => s.replace(/[^A-Za-z]+/g, '') },
  { label: '去掉连字符', fn: (s) => s.replace(/[-_]/g, '') },
  { label: '取第一个词', fn: (s) => flashWords(s)[0] || '' },
  {
    label: '取最后一个词',
    fn: (s) => {
      const w = flashWords(s);
      return w.length ? w[w.length - 1] : '';
    },
  },
  {
    label: '取第一个分隔段',
    fn: (s) => flashSegments(s)[0] || '',
  },
  {
    label: '取最后一个分隔段',
    fn: (s) => {
      const seg = flashSegments(s);
      return seg.length ? seg[seg.length - 1] : '';
    },
  },
  {
    label: '取「@」前的文本',
    fn: (s) => {
      const i = s.indexOf('@');
      return i >= 0 ? s.slice(0, i) : '';
    },
  },
  {
    label: '取「@」后的文本',
    fn: (s) => {
      const i = s.indexOf('@');
      return i >= 0 ? s.slice(i + 1) : '';
    },
  },
  { label: '去掉首尾空格', fn: (s) => s.trim() },
];

function flashCandidates(inputsList, outputs) {
  const k = inputsList[0].length;
  const cands = [];
  for (let i = 0; i < k; i++) {
    for (const t of FLASH_UNARY) {
      cands.push({
        label: k > 1 ? `${t.label}（第 ${i + 1} 列）` : t.label,
        fn: (ins) => t.fn(String(ins[i] ?? '').trim()),
      });
    }
  }
  // 示例输出长度一致时，尝试取前 N / 后 N 个字符
  const outLens = new Set(outputs.map((o) => Array.from(o).length));
  if (outLens.size === 1) {
    const n = [...outLens][0];
    if (n > 0) {
      for (let i = 0; i < k; i++) {
        cands.push({
          label: `取第 ${i + 1} 列的前 ${n} 个字符`,
          fn: (ins) => Array.from(String(ins[i] ?? '').trim()).slice(0, n).join(''),
        });
        cands.push({
          label: `取第 ${i + 1} 列的后 ${n} 个字符`,
          fn: (ins) => Array.from(String(ins[i] ?? '').trim()).slice(-n).join(''),
        });
      }
    }
  }
  // 多列连接
  if (k >= 2) {
    const all = Array.from({ length: k }, (_, i) => i);
    const reversed = [...all].reverse();
    for (const sep of FLASH_SEPS) {
      cands.push({
        label: sep === '' ? '连接所有列' : `用「${sep.trim()}」连接所有列`,
        fn: (ins) => all.map((i) => String(ins[i] ?? '').trim()).join(sep),
      });
    }
    for (const sep of FLASH_SEPS) {
      if (k === 2) {
        cands.push({
          label: sep === '' ? '逆序连接两列' : `用「${sep.trim()}」逆序连接两列`,
          fn: (ins) => reversed.map((i) => String(ins[i] ?? '').trim()).join(sep),
        });
      }
    }
    if (k > 2) {
      for (let i = 0; i < k; i++) {
        for (let j = 0; j < k; j++) {
          if (i === j) continue;
          for (const sep of ['', ' ', '-', ', ', '/', '：']) {
            cands.push({
              label: sep === '' ? `连接第 ${i + 1} 与第 ${j + 1} 列` : `用「${sep.trim()}」连接第 ${i + 1} 与第 ${j + 1} 列`,
              fn: (ins) => String(ins[i] ?? '').trim() + sep + String(ins[j] ?? '').trim(),
            });
          }
        }
      }
    }
  }
  return cands;
}

// samples: [{ inputs: string[], output: string }]；至少 1 个示例（输出非空），各示例源列数一致
export function inferFlashFill(samples) {
  const list = (Array.isArray(samples) ? samples : []).filter(
    (s) => s && Array.isArray(s.inputs) && s.output !== undefined && s.output !== null && String(s.output).trim() !== ''
  );
  if (!list.length) return null;
  const k = list[0].inputs.length;
  if (k < 1 || list.some((s) => s.inputs.length !== k)) return null;
  const outputs = list.map((s) => String(s.output).trim());
  const cands = flashCandidates(list.map((s) => s.inputs), outputs);
  for (const cand of cands) {
    let ok = true;
    for (let i = 0; i < list.length; i++) {
      const got = String(cand.fn(list[i].inputs) ?? '').trim();
      if (got !== outputs[i]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    return {
      label: cand.label,
      apply: (inputs) => String(cand.fn(inputs) ?? '').trim(),
    };
  }
  return null;
}

// ---------- 序列 ----------
export const SERIES_TYPES = ['linear', 'growth', 'date', 'auto'];
export const SERIES_TYPE_LABELS = {
  linear: '等差序列',
  growth: '等比序列',
  date: '日期',
  auto: '自动填充',
};
export const DATE_UNITS = ['day', 'weekday', 'month', 'year'];
export const DATE_UNIT_LABELS = {
  day: '日',
  weekday: '工作日',
  month: '月',
  year: '年',
};
export const SERIES_LIMIT = 20000;
export const SERIES_MAX_SERIAL = 2958465;

const DAY_MS = 86400000;
const DATE_BASE_MS = Date.UTC(1899, 11, 30);

const cleanNumber = (n) => Number(Number(n).toPrecision(12));

function dateSerialToMs(serial) {
  const base = serial >= 60 ? DATE_BASE_MS : Date.UTC(1899, 11, 31);
  return base + serial * DAY_MS;
}

function dateMsToSerial(ms) {
  const d = new Date(ms);
  const utc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const base = Date.UTC(1899, 11, 30);
  return Math.round((utc - base) / DAY_MS);
}

function addMonthsSerial(serial, delta) {
  const d = new Date(dateSerialToMs(serial));
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + delta;
  const y = Math.floor(total / 12);
  const m = ((total % 12) + 12) % 12;
  const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const day = Math.min(d.getUTCDate(), dim);
  return dateMsToSerial(Date.UTC(y, m, day));
}

function addWeekdays(serial, step) {
  const dir = Math.sign(step);
  let left = Math.abs(step);
  let cur = serial;
  let guard = left * 4 + 16;
  while (left > 0 && guard > 0) {
    guard -= 1;
    cur += dir;
    if (cur < 0 || cur > SERIES_MAX_SERIAL) return NaN;
    const wd = new Date(dateSerialToMs(cur)).getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return cur;
}

// 日期序列单步：按日 / 工作日 / 月 / 年推进，step 可正可负
export function stepDateSerial(serial, step, unit = 'day') {
  const base = Math.round(Number(serial));
  if (!Number.isFinite(base) || base < 0 || base > SERIES_MAX_SERIAL) return NaN;
  const n = Math.trunc(Number(step));
  if (!Number.isFinite(n) || n === 0) return NaN;
  let next;
  if (unit === 'weekday') next = addWeekdays(base, n);
  else if (unit === 'month') next = addMonthsSerial(base, n);
  else if (unit === 'year') next = addMonthsSerial(base, n * 12);
  else next = base + n;
  if (!Number.isFinite(next) || next < 0 || next > SERIES_MAX_SERIAL) return NaN;
  return next;
}

// 清洗序列对话框配置
export function sanitizeSeriesConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const seriesIn = src.seriesIn === 'rows' ? 'rows' : 'cols';
  const type = SERIES_TYPES.includes(src.type) ? src.type : 'linear';
  const dateUnit = DATE_UNITS.includes(src.dateUnit) ? src.dateUnit : 'day';
  const emptyStep = src.step === '' || src.step === undefined || src.step === null;
  let step = emptyStep ? (type === 'growth' ? 2 : 1) : Number(src.step);
  if (!Number.isFinite(step)) return { ok: false, error: '步长值必须是数值' };
  if (type === 'date') {
    if (!Number.isInteger(step) || step === 0) return { ok: false, error: '日期序列的步长必须是非零整数' };
    if (Math.abs(step) > 100000) return { ok: false, error: '日期序列的步长过大' };
  } else {
    if (type === 'growth' && step === 0) return { ok: false, error: '等比序列的步长不能为 0' };
    if (Math.abs(step) > 1e12) return { ok: false, error: '步长值过大' };
  }
  let stop = null;
  if (src.stop !== '' && src.stop !== undefined && src.stop !== null) {
    stop = Number(src.stop);
    if (!Number.isFinite(stop)) return { ok: false, error: '终止值必须是数值' };
    if (type === 'date' && (!Number.isInteger(stop) || stop < 0 || stop > SERIES_MAX_SERIAL)) {
      return { ok: false, error: '终止值不是有效日期' };
    }
  }
  return { ok: true, config: { seriesIn, type, step, stop, dateUnit } };
}

// 由初始值生成后续序列值（不含初始值本身），最多 maxCount 个；到达终止值即停止
export function seriesValues(seeds, cfg, maxCount = SERIES_LIMIT) {
  const list = (Array.isArray(seeds) ? seeds : []).map(Number).filter((n) => Number.isFinite(n));
  if (!list.length || !cfg || !(maxCount > 0)) return [];
  const cap = Math.min(Math.floor(maxCount), SERIES_LIMIT);
  const last = list[list.length - 1];
  const type = SERIES_TYPES.includes(cfg.type) ? cfg.type : 'linear';
  const step = Number.isFinite(Number(cfg.step)) ? Number(cfg.step) : 1;
  const stop = cfg.stop !== null && cfg.stop !== undefined && Number.isFinite(Number(cfg.stop)) ? Number(cfg.stop) : null;
  const out = [];

  if (type === 'growth') {
    if (step === 0 || last === 0) return [];
    const dir = Math.sign(step);
    for (let k = 1; k <= cap; k++) {
      const v = cleanNumber(last * Math.pow(step, k));
      if (!Number.isFinite(v)) break;
      if (stop !== null && (dir > 0 ? v > stop : v < stop)) break;
      out.push(v);
    }
    return out;
  }

  if (type === 'date') {
    const unit = DATE_UNITS.includes(cfg.dateUnit) ? cfg.dateUnit : 'day';
    let cur = Math.round(last);
    if (cur < 0 || cur > SERIES_MAX_SERIAL) return [];
    const dir = Math.sign(step);
    for (let k = 1; k <= cap; k++) {
      const next = stepDateSerial(cur, step, unit);
      if (!Number.isFinite(next)) break;
      if (stop !== null && (dir > 0 ? next > stop : next < stop)) break;
      out.push(next);
      cur = next;
    }
    return out;
  }

  // 等差 / 自动填充
  const s = type === 'auto' && list.length >= 2 ? list[list.length - 1] - list[list.length - 2] : step;
  if (stop !== null) {
    if (s > 0 && last > stop) return [];
    if (s < 0 && last < stop) return [];
  }
  if (s === 0) {
    for (let k = 1; k <= cap; k++) out.push(cleanNumber(last));
    return out;
  }
  for (let k = 1; k <= cap; k++) {
    const v = cleanNumber(last + s * k);
    if (!Number.isFinite(v)) break;
    if (stop !== null && (s > 0 ? v > stop : v < stop)) break;
    out.push(v);
  }
  return out;
}

// ---------- 插入 / 删除单元格（右移 / 下移） ----------
const KEY_RE = /^([A-Z]+)(\d+)$/;

function keyPos(key) {
  const m = KEY_RE.exec(key);
  if (!m) return null;
  let c = 0;
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: Number(m[2]) - 1, c: c - 1 };
}

// 对 cells 执行单元格级搬移（内容与样式整体搬，公式不重写）：
//   mode='insert' + dir='right'：选区所在行的 c1 及右侧整体右移选区宽度，选区位置空出；
//   mode='insert' + dir='down' ：选区所在列的 r1 及下方整体下移选区高度，选区位置空出；
//   mode='delete' + dir='left'：选区所在行的 c1..c2 删除，右侧左移补位；
//   mode='delete' + dir='up'  ：选区所在列的 r1..r2 删除，下方上移补位。
// 返回 { ok: true, cells }；插入会把格子挤出表格时返回 { ok: false, overflow: true }。
export function shiftCellBlock(cells, range, dir, mode, rows, cols) {
  const r1 = range && range.r1;
  const c1 = range && range.c1;
  const r2 = range && range.r2;
  const c2 = range && range.c2;
  if (![r1, c1, r2, c2, rows, cols].every((n) => Number.isInteger(n))) return { ok: false, error: 'invalid' };
  if (r1 < 0 || c1 < 0 || r2 >= rows || c2 >= cols || r1 > r2 || c1 > c2) return { ok: false, error: 'invalid' };
  const valid =
    (mode === 'insert' && (dir === 'right' || dir === 'down')) ||
    (mode === 'delete' && (dir === 'left' || dir === 'up'));
  if (!valid) return { ok: false, error: 'invalid' };
  const h = r2 - r1 + 1;
  const w = c2 - c1 + 1;
  const src = cells && typeof cells === 'object' ? cells : {};
  const out = {};
  for (const key of Object.keys(src)) {
    const pos = keyPos(key);
    if (!pos) continue;
    const { r, c } = pos;
    let nr = r;
    let nc = c;
    let drop = false;
    if (mode === 'insert' && dir === 'right') {
      if (r >= r1 && r <= r2 && c >= c1) nc = c + w;
    } else if (mode === 'insert' && dir === 'down') {
      if (c >= c1 && c <= c2 && r >= r1) nr = r + h;
    } else if (mode === 'delete' && dir === 'left') {
      if (r >= r1 && r <= r2) {
        if (c >= c1 && c <= c2) drop = true;
        else if (c > c2) nc = c - w;
      }
    } else if (mode === 'delete' && dir === 'up') {
      if (c >= c1 && c <= c2) {
        if (r >= r1 && r <= r2) drop = true;
        else if (r > r2) nr = r - h;
      }
    }
    if (drop) continue;
    if (nr < 0 || nc < 0 || nr >= rows || nc >= cols) return { ok: false, overflow: true };
    out[keyOf(nr, nc)] = JSON.parse(JSON.stringify(src[key]));
  }
  return { ok: true, cells: out };
}
