// 排序与筛选的纯函数：自定义序列、排序比较、自动筛选条件求值、高级筛选条件区域求值、存档清洗
// 不依赖 DOM 与 store，方便在 Node 里单独测试。
import { colIndex, clamp } from './utils.js';

export const TEXT_OPS = ['contains', 'notContains', 'startsWith', 'endsWith', 'equals', 'notEquals', 'empty', 'notEmpty'];
export const NUM_OPS = ['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'between', 'notBetween'];
export const SORT_ON = ['value', 'fill', 'font', 'custom'];
export const FILTER_KINDS = ['auto', 'advanced'];
export const MAX_SORT_KEYS = 8;
export const MAX_CUSTOM_LISTS = 20;
export const MAX_LIST_ITEMS = 100;
export const HEX = /^#[0-9a-fA-F]{6}$/;

// ---------- 内置自定义序列 ----------
export const CUSTOM_LISTS = Object.freeze([
  { id: 'weekday', label: '星期（星期日 … 星期六）', items: Object.freeze(['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']) },
  { id: 'weekdayShort', label: '星期（日 … 六）', items: Object.freeze(['日', '一', '二', '三', '四', '五', '六']) },
  { id: 'weekdayEn', label: '星期（Sun … Sat）', items: Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) },
  { id: 'month', label: '月份（一月 … 十二月）', items: Object.freeze(['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']) },
  { id: 'monthShort', label: '月份（1月 … 12月）', items: Object.freeze(['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']) },
  { id: 'monthEn', label: '月份（Jan … Dec）', items: Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']) },
  { id: 'stem', label: '天干（甲 … 癸）', items: Object.freeze(['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']) },
  { id: 'branch', label: '地支（子 … 亥）', items: Object.freeze(['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']) },
]);

// 自定义序列存档清洗：数组的数组，每项去首尾空白、去空、去重（保留首次出现），限制条目与长度
export function sanitizeCustomLists(input) {
  const out = [];
  if (!Array.isArray(input)) return out;
  for (const raw of input) {
    if (!Array.isArray(raw) || out.length >= MAX_CUSTOM_LISTS) continue;
    const items = [];
    const seen = new Set();
    for (const v of raw) {
      const t = String(v ?? '').trim().slice(0, 40);
      if (!t) continue;
      const k = t.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      items.push(t);
      if (items.length >= MAX_LIST_ITEMS) break;
    }
    if (items.length >= 2) out.push(items);
  }
  return out;
}

// 把「一,二,三」或换行分隔的文本拆成自定义序列（清洗后不足两项返回 null）
export function parseCustomListText(text) {
  const parts = String(text ?? '').split(/[,，、\n\r;；\t]+/);
  const list = sanitizeCustomLists([parts])[0];
  return list || null;
}

export function listItems(listId, customLists) {
  const id = String(listId || '');
  const builtin = CUSTOM_LISTS.find((l) => l.id === id);
  if (builtin) return builtin.items;
  const m = /^custom:(\d+)$/.exec(id);
  if (m && Array.isArray(customLists)) {
    const list = customLists[Number(m[1])];
    if (Array.isArray(list) && list.length) return list;
  }
  return null;
}

// ---------- 单元格排序值 ----------
// 排序顺序（升序）：数值 < 文本 < 逻辑值 < 错误 < 空白
// result 为求值结果 { value } / { error }；空单元格传 null / undefined
export function sortValueOf(result) {
  if (!result) return { rank: 4, value: null };
  if (result.error) return { rank: 3, value: String(result.error) };
  const v = result.value;
  if (v === null || v === undefined || v === '') return { rank: 4, value: null };
  if (typeof v === 'number') return Number.isFinite(v) ? { rank: 0, value: v } : { rank: 3, value: String(v) };
  if (typeof v === 'boolean') return { rank: 2, value: v ? 1 : 0 };
  return { rank: 1, value: String(v) };
}

let collator = null;
try {
  if (typeof Intl !== 'undefined' && Intl.Collator) {
    collator = new Intl.Collator('zh-Hans-CN', { sensitivity: 'base', numeric: false });
  }
} catch {
  collator = null;
}
function cmpText(a, b) {
  const x = String(a);
  const y = String(b);
  if (collator) {
    const d = collator.compare(x, y);
    if (d) return d < 0 ? -1 : 1;
  }
  const lx = x.toLowerCase();
  const ly = y.toLowerCase();
  if (lx < ly) return -1;
  if (lx > ly) return 1;
  return 0;
}

export function compareSortValues(a, b) {
  const sa = a || sortValueOf(null);
  const sb = b || sortValueOf(null);
  if (sa.rank !== sb.rank) return sa.rank - sb.rank;
  if (sa.rank === 4) return 0;
  if (sa.rank === 0 || sa.rank === 2) return sa.value < sb.value ? -1 : sa.value > sb.value ? 1 : 0;
  return cmpText(sa.value, sb.value);
}

function rankInList(value, items) {
  if (!items) return -1;
  const key = String(value ?? '').trim().toLowerCase();
  if (!key) return -1;
  for (let i = 0; i < items.length; i++) {
    if (String(items[i]).trim().toLowerCase() === key) return i;
  }
  return -1;
}

function normColor(c) {
  const s = typeof c === 'string' ? c.trim().toLowerCase() : '';
  return HEX.test(s) ? s : '';
}

// 颜色分组顺序：出现次数多的颜色在前，次数相同按色值排序；无颜色不在表里
export function colorRankMap(colors) {
  const counts = new Map();
  for (const c of colors || []) {
    const k = normColor(c);
    if (!k) continue;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const map = new Map();
  sorted.forEach(([c], i) => map.set(c, i));
  return map;
}

// 比较两个排序键上的单元格。cells 结构：{ sv: 排序值, style }
// key：{ on: 'value'|'fill'|'font'|'custom', order: 'asc'|'desc', listId, color }
// colorRank：由 colorRankMap 生成的颜色顺序表（缺省时按色值比较）
export function compareSortCells(a, b, key, lists, colorRank) {
  const on = key && SORT_ON.includes(key.on) ? key.on : 'value';
  if (on === 'value') return compareSortValues(a.sv, b.sv);
  if (on === 'custom') {
    const items = listItems(key.listId, lists);
    const va = a.sv && a.sv.rank === 4 ? null : a.sv && a.sv.value;
    const vb = b.sv && b.sv.rank === 4 ? null : b.sv && b.sv.value;
    const ra = rankInList(va, items);
    const rb = rankInList(vb, items);
    if (ra >= 0 && rb >= 0) return ra - rb;
    if (ra >= 0) return -1;
    if (rb >= 0) return 1;
    return compareSortValues(a.sv, b.sv);
  }
  // 按填充色 / 字体色
  const prop = on === 'font' ? 'color' : 'fill';
  const ca = normColor(a.style && a.style[prop]);
  const cb = normColor(b.style && b.style[prop]);
  const want = normColor(key.color);
  if (want) {
    const ga = ca === want ? 0 : 1;
    const gb = cb === want ? 0 : 1;
    if (ga !== gb) return ga - gb;
    // 同组内再按「有颜色 / 其它颜色」与色值排，保证结果稳定
    const ha = ca ? 0 : 1;
    const hb = cb ? 0 : 1;
    if (ha !== hb) return ha - hb;
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  }
  const ha = ca ? 0 : 1;
  const hb = cb ? 0 : 1;
  if (ha !== hb) return ha - hb;
  if (!ca || !cb) return 0;
  if (ca === cb) return 0;
  if (colorRank && colorRank.has(ca) && colorRank.has(cb)) return colorRank.get(ca) - colorRank.get(cb);
  return ca < cb ? -1 : 1;
}

// ---------- 日期解析（筛选与自定义日期比较用） ----------
// 解析 'YYYY/M/D'、'YYYY-M-D'、'YYYY.M.D'、'YYYY年M月D日'（可带 时:分[:秒]），返回 UTC 毫秒；非法返回 null
export function parseDateMs(text) {
  if (typeof text !== 'string') return null;
  const s = text.trim();
  if (!s) return null;
  let m = /^(\d{4})\s*[\/\-\.年]\s*(\d{1,2})\s*[\/\-\.月]\s*(\d{1,2})\s*日?(?:[ T]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = m[4] ? Number(m[4]) : 0;
  const mi = m[5] ? Number(m[5]) : 0;
  const se = m[6] ? Number(m[6]) : 0;
  if (y < 1900 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi, se);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return ms;
}

// Excel 1900 序列号 → UTC 毫秒（与 utils 的 serialParts 同一基准）
export function serialToMs(serial) {
  if (typeof serial !== 'number' || !Number.isFinite(serial)) return null;
  if (serial < 0 || serial > 2958465) return null;
  const days = Math.floor(serial);
  const ms = Math.round((serial - days) * 86400000);
  const base = days >= 60 ? Date.UTC(1899, 11, 30) : Date.UTC(1899, 11, 31);
  return base + days * 86400000 + ms;
}

function isDateFmt(fmt) {
  if (!fmt) return false;
  const f = String(fmt);
  if (f === 'date' || f === 'datetime' || f === 'time') return true;
  return /[ymd]/i.test(f.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[[^\]]*\]/g, ''));
}

// 单元格对应的日期毫秒：数值 + 日期格式按序列号换算，否则尝试解析显示文本 / 原文
export function cellDateMs(cell) {
  if (!cell) return null;
  if (cell.error) return null;
  if (typeof cell.value === 'number' && isDateFmt(cell.fmt)) return serialToMs(cell.value);
  return parseDateMs(cell.display) ?? parseDateMs(cell.raw);
}

// ---------- 自动筛选条件 ----------
// cell：{ raw, value, error, display, fmt, style }
export function evalCriterion(cell, crit) {
  const c = cell || { raw: '', value: null, error: null, display: '', fmt: '', style: null };
  if (!crit || typeof crit !== 'object') return true;
  const display = String(c.display ?? '');
  if (crit.type === 'values') {
    const list = Array.isArray(crit.values) ? crit.values : [];
    return list.includes(display);
  }
  if (crit.type === 'text') {
    const s = display.toLowerCase();
    const t = String(crit.text ?? '').toLowerCase();
    switch (crit.op) {
      case 'contains': return s.includes(t);
      case 'notContains': return !s.includes(t);
      case 'startsWith': return s.startsWith(t);
      case 'endsWith': return s.endsWith(t);
      case 'equals': return s === t;
      case 'notEquals': return s !== t;
      case 'empty': return display.trim() === '';
      case 'notEmpty': return display.trim() !== '';
      default: return true;
    }
  }
  if (crit.type === 'number') {
    if (c.error) return false;
    const v = c.value;
    if (typeof v !== 'number' || !Number.isFinite(v)) return false;
    return compareNum(v, crit.op, crit.v1, crit.v2);
  }
  if (crit.type === 'date') {
    const ms = cellDateMs(c);
    if (ms === null) return false;
    const a = typeof crit.v1 === 'string' ? parseDateMs(crit.v1) : crit.v1;
    if (a === null || a === undefined) return false;
    if (crit.op === 'between' || crit.op === 'notBetween') {
      const b = typeof crit.v2 === 'string' ? parseDateMs(crit.v2) : crit.v2;
      if (b === null || b === undefined) return false;
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const inside = ms >= lo && ms < hi + 86400000; // 结束日期按整天包含
      return crit.op === 'between' ? inside : !inside;
    }
    return compareNum(ms, crit.op, a, null);
  }
  // top10 由调用方按阈值统一处理，这里不隐藏
  return true;
}

function compareNum(v, op, a, b) {
  if (typeof a !== 'number' || !Number.isFinite(a)) return false;
  switch (op) {
    case 'eq': return v === a;
    case 'ne': return v !== a;
    case 'gt': return v > a;
    case 'ge': return v >= a;
    case 'lt': return v < a;
    case 'le': return v <= a;
    case 'between': {
      if (typeof b !== 'number' || !Number.isFinite(b)) return false;
      return v >= Math.min(a, b) && v <= Math.max(a, b);
    }
    case 'notBetween': {
      if (typeof b !== 'number' || !Number.isFinite(b)) return false;
      return v < Math.min(a, b) || v > Math.max(a, b);
    }
    default: return false;
  }
}

// 前 N 项（可按百分比、从底部）：从数值数组里求阈值，返回 { threshold } 或 null（没有数值）
export function top10Threshold(values, crit) {
  const nums = [];
  for (const v of values || []) if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
  if (!nums.length) return null;
  const n = Math.max(1, Math.trunc(Number(crit && crit.n) || 10));
  let count = crit && crit.percent ? Math.max(1, Math.ceil((nums.length * n) / 100)) : Math.min(n, nums.length);
  count = clamp(count, 1, nums.length);
  nums.sort((x, y) => x - y);
  const threshold = crit && crit.bottom ? nums[count - 1] : nums[nums.length - count];
  return { threshold, count };
}

export function matchTop10(value, threshold, crit) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !threshold) return false;
  return crit && crit.bottom ? value <= threshold.threshold : value >= threshold.threshold;
}

// 条件清洗：非法返回 null
export function sanitizeCriterion(input) {
  if (!input || typeof input !== 'object') return null;
  const type = input.type;
  if (type === 'values') {
    if (!Array.isArray(input.values)) return null;
    const out = [];
    const seen = new Set();
    for (const v of input.values) {
      const s = String(v ?? '').slice(0, 200);
      if (seen.has(s)) continue;
      seen.add(s);
      out.push(s);
      if (out.length >= 500) break;
    }
    return { type: 'values', values: out };
  }
  if (type === 'text') {
    if (!TEXT_OPS.includes(input.op)) return null;
    const text = String(input.text ?? '').slice(0, 200);
    return { type: 'text', op: input.op, text: ['empty', 'notEmpty'].includes(input.op) ? '' : text };
  }
  if (type === 'number') {
    if (!NUM_OPS.includes(input.op)) return null;
    const v1 = Number(input.v1);
    if (!Number.isFinite(v1)) return null;
    const out = { type: 'number', op: input.op, v1 };
    if (input.op === 'between' || input.op === 'notBetween') {
      const v2 = Number(input.v2);
      if (!Number.isFinite(v2)) return null;
      out.v2 = v2;
    }
    return out;
  }
  if (type === 'date') {
    if (!NUM_OPS.includes(input.op)) return null;
    const v1 = String(input.v1 ?? '').trim();
    if (parseDateMs(v1) === null) return null;
    const out = { type: 'date', op: input.op, v1 };
    if (input.op === 'between' || input.op === 'notBetween') {
      const v2 = String(input.v2 ?? '').trim();
      if (parseDateMs(v2) === null) return null;
      out.v2 = v2;
    }
    return out;
  }
  if (type === 'top10') {
    const n = Math.trunc(Number(input.n));
    if (!Number.isFinite(n) || n < 1) return null;
    return { type: 'top10', n: clamp(n, 1, 10000), percent: !!input.percent, bottom: !!input.bottom };
  }
  return null;
}

// ---------- 地址与区域解析 ----------
// 'B2' → { r, c }（越界返回 null）
export function parseCellRef(text, rows, cols) {
  const m = /^\$?([A-Za-z]{1,3})\$?([1-9]\d*)$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const c = colIndex(m[1].toUpperCase());
  const r = Number(m[2]) - 1;
  if (c < 0 || c >= cols || r < 0 || r >= rows) return null;
  return { r, c };
}

// 'A1:C5' / 'A1' → 规范矩形；非法或越界返回 null
export function parseRangeRef(text, rows, cols) {
  const s = String(text ?? '').trim().replace(/：/g, ':').replace(/\s+/g, '');
  if (!s) return null;
  const parts = s.split(':');
  if (parts.length > 2) return null;
  const a = parseCellRef(parts[0], rows, cols);
  const b = parts.length === 2 ? parseCellRef(parts[1], rows, cols) : a;
  if (!a || !b) return null;
  return {
    r1: Math.min(a.r, b.r),
    c1: Math.min(a.c, b.c),
    r2: Math.max(a.r, b.r),
    c2: Math.max(a.c, b.c),
  };
}

// 筛选存档清洗：自动筛选要求至少 2 行 1 列；高级筛选额外要求合法的条件区域
export function sanitizeFilter(input, rows, cols) {
  if (!input || typeof input !== 'object') return null;
  const kind = FILTER_KINDS.includes(input.kind) ? input.kind : 'auto';
  const nums = [input.r1, input.c1, input.r2, input.c2].map((v) => Math.trunc(Number(v)));
  if (!nums.every(Number.isInteger)) return null;
  const [a, b, c, d] = [
    Math.min(nums[0], nums[2]),
    Math.min(nums[1], nums[3]),
    Math.max(nums[0], nums[2]),
    Math.max(nums[1], nums[3]),
  ];
  if (a < 0 || b < 0 || c >= rows || d >= cols) return null;
  if (c <= a) return null;
  const out = { kind, r1: a, c1: b, r2: c, c2: d };
  if (kind === 'auto') {
    const criteria = {};
    if (input.criteria && typeof input.criteria === 'object') {
      for (const k of Object.keys(input.criteria)) {
        const col = Number(k);
        if (!Number.isInteger(col) || col < b || col > d) continue;
        const crit = sanitizeCriterion(input.criteria[k]);
        if (crit) criteria[col] = crit;
      }
    }
    out.criteria = criteria;
    return out;
  }
  // 高级筛选：条件区域
  const cr = [input.cr1, input.cc1, input.cr2, input.cc2].map((v) => Math.trunc(Number(v)));
  if (!cr.every(Number.isInteger)) return null;
  const [ca, cb, cc, cd] = [Math.min(cr[0], cr[2]), Math.min(cr[1], cr[3]), Math.max(cr[0], cr[2]), Math.max(cr[1], cr[3])];
  if (ca < 0 || cb < 0 || cc >= rows || cd >= cols) return null;
  out.cr1 = ca;
  out.cc1 = cb;
  out.cr2 = cc;
  out.cc2 = cd;
  return out;
}

// 高级筛选：用条件区域判断一行是否匹配
// row / headers：数据行与表头（同一列数，元素为 { display, value, error } 与字符串）
// criteriaHeaders / criteriaRows：条件区域第一行（字段名）与后续条件行（字符串原文）
// 同一条件行内各列是 AND，条件行之间是 OR；空条件行匹配所有记录；空条件格忽略
export function matchAdvancedRow(row, headers, criteriaHeaders, criteriaRows) {
  const headNames = (headers || []).map((h) => String(h ?? '').trim().toLowerCase());
  const criteriaCols = [];
  for (let j = 0; j < (criteriaHeaders || []).length; j++) {
    const name = String(criteriaHeaders[j] ?? '').trim().toLowerCase();
    if (!name) continue;
    const idx = headNames.indexOf(name);
    if (idx < 0) continue; // 字段名对不上：忽略该条件列
    criteriaCols.push({ j, idx });
  }
  const rowsList = Array.isArray(criteriaRows) ? criteriaRows : [];
  if (!rowsList.length) return true; // 只有字段名没有条件行：所有记录都匹配
  for (const crow of rowsList) {
    const entries = [];
    for (const { j, idx } of criteriaCols) {
      const expr = String((crow && crow[j]) ?? '').trim();
      if (expr === '') continue;
      entries.push({ idx, expr });
    }
    if (!entries.length) return true; // 空条件行匹配所有
    let all = true;
    for (const { idx, expr } of entries) {
      if (!matchAdvancedCell(row && row[idx], expr)) {
        all = false;
        break;
      }
    }
    if (all) return true;
  }
  return false;
}

const ADV_OPS = ['>=', '<=', '<>', '>', '<', '='];

export function matchAdvancedCell(cell, expr) {
  const c = cell || { display: '', value: null, error: null };
  const raw = String(expr ?? '').trim();
  const text = String(c.display ?? '');
  const num = !c.error && typeof c.value === 'number' && Number.isFinite(c.value) ? c.value : null;
  const op = ADV_OPS.find((o) => raw.startsWith(o));
  if (op) {
    const rhs = raw.slice(op.length).trim();
    if (op === '=' || op === '<>') {
      const eq = rhs === '' ? text.trim() === '' : matchAdvancedText(text, rhs);
      return op === '=' ? eq : !eq;
    }
    const rhsNum = Number(rhs);
    const isNumeric = rhs !== '' && Number.isFinite(rhsNum);
    if (isNumeric) {
      if (num === null) return false;
      if (op === '>') return num > rhsNum;
      if (op === '>=') return num >= rhsNum;
      if (op === '<') return num < rhsNum;
      return num <= rhsNum;
    }
    const a = text.toLowerCase();
    const b = rhs.toLowerCase();
    if (op === '>') return a > b;
    if (op === '>=') return a >= b;
    if (op === '<') return a < b;
    return a <= b;
  }
  return matchAdvancedText(text, raw);
}

// 文本匹配：含 * / ? 通配符时按通配符（不区分大小写、整串匹配），否则不区分大小写相等
function matchAdvancedText(text, pattern) {
  const s = String(text ?? '').toLowerCase();
  const p = String(pattern ?? '').toLowerCase();
  if (p.includes('*') || p.includes('?') || p.includes('~')) {
    let re = '^';
    for (let i = 0; i < p.length; i++) {
      const ch = p[i];
      if (ch === '~' && i + 1 < p.length) {
        re += escapeRe(p[++i]);
      } else if (ch === '*') re += '[\\s\\S]*';
      else if (ch === '?') re += '[\\s\\S]';
      else re += escapeRe(ch);
    }
    re += '$';
    try {
      return new RegExp(re).test(s);
    } catch {
      return false;
    }
  }
  return s === p;
}
function escapeRe(ch) {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 排序键清洗：列 / 行号（由调用方保证在范围内）、方式、方向、自定义序列、颜色
export function sanitizeSortKey(input) {
  if (!input || typeof input !== 'object') return null;
  const idx = Math.trunc(Number(input.col !== undefined ? input.col : input.row));
  if (!Number.isFinite(idx) || idx < 0) return null;
  const on = SORT_ON.includes(input.on) ? input.on : 'value';
  const key = {
    on,
    order: input.order === 'desc' ? 'desc' : 'asc',
    index: idx,
  };
  if (on === 'custom') key.listId = String(input.listId || 'weekday').slice(0, 40);
  if (on === 'fill' || on === 'font') key.color = HEX.test(String(input.color || '')) ? String(input.color).toLowerCase() : '';
  return key;
}
