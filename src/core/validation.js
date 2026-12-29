// 数据验证：规则清洗、描述、列表解析与校验（纯函数，不依赖 Vue / DOM）
// 规则结构：{ id, r1, c1, r2, c2, type, op, v1, v2, allowBlank, style, showInput, title, message, errorTitle, errorMsg }
// type: whole（整数）| decimal（小数）| list（序列）| textLength（文本长度）| date（日期）| time（时间）| custom（自定义公式）
// op: between | notBetween | eq | ne | gt | ge | lt | le（list / custom 为空）
// style: stop（停止）| warning（警告）| info（信息）
import { keyOf, colName } from './utils.js';
import { translateFormula, evaluateWorkbook } from './engine/index.js';
import { parseRangeRef, parseDateMs, serialToMs } from './sort.js';

export const DV_TYPES = ['whole', 'decimal', 'list', 'textLength', 'date', 'time', 'custom'];
export const DV_OPS = ['between', 'notBetween', 'eq', 'ne', 'gt', 'ge', 'lt', 'le'];
export const DV_STYLES = ['stop', 'warning', 'info'];
export const DV_LIMIT = 200;

export const DV_TYPE_LABELS = {
  whole: '整数',
  decimal: '小数',
  list: '序列',
  textLength: '文本长度',
  date: '日期',
  time: '时间',
  custom: '自定义',
};
export const DV_OP_LABELS = {
  between: '介于',
  notBetween: '不介于',
  eq: '等于',
  ne: '不等于',
  gt: '大于',
  ge: '大于等于',
  lt: '小于',
  le: '小于等于',
  equal: '等于',
  notEqual: '不等于',
  greaterThan: '大于',
  greaterThanOrEqual: '大于等于',
  lessThan: '小于',
  lessThanOrEqual: '小于等于',
};
export const DV_STYLE_LABELS = { stop: '停止', warning: '警告', info: '信息' };

const DATE_BASE_MS = Date.UTC(1899, 11, 30);
const MAX_SERIAL = 2958465;

let seq = 0;
function newId() {
  seq += 1;
  return 'dv' + Date.now().toString(36) + seq.toString(36);
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const toNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  const t = String(v === undefined || v === null ? '' : v).trim();
  if (t === '') return NaN;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const cleanText = (v, max) => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));

// 日期序列号 ↔ 毫秒（序列 1 = 1900-01-01；与 sort.js 的 serialToMs 一致，60 起以 1899-12-30 为基准）
export function msToSerial(ms) {
  if (!isNum(ms)) return null;
  const serial = (ms - DATE_BASE_MS) / 86400000;
  return serial >= 0 && serial <= MAX_SERIAL ? Math.round(serial * 1e6) / 1e6 : null;
}

// 解析日期输入：接受数字序列号（或数字文本）与 YYYY-MM-DD / YYYY/M/D 等日期文本，返回序列号；非法返回 null
export function parseDateSerial(v) {
  if (isNum(v)) return v >= 0 && v <= MAX_SERIAL ? v : null;
  const s = String(v === undefined || v === null ? '' : v).trim();
  if (s === '') return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    return n >= 0 && n <= MAX_SERIAL ? n : null;
  }
  const ms = parseDateMs(s);
  return ms === null ? null : msToSerial(ms);
}

// 日期序列号 → 输入框文本 YYYY-MM-DD（带时间部分时只显示日期）
export function serialToDateInput(serial) {
  const m = /^(\d+)/.exec(String(serial ?? '').trim());
  if (!m) return '';
  const n = Number(m[1]);
  const ms = serialToMs(n);
  if (ms === null) return '';
  const dt = new Date(ms);
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${mm}-${dd}`;
}

// 解析时间输入：HH:MM[:SS] 文本或 0..1 之间的小数（天）；返回 0..1 的比例；非法返回 null
export function parseTimeFraction(v) {
  if (isNum(v)) return v >= 0 && v < 1 ? v : null;
  const s = String(v === undefined || v === null ? '' : v).trim();
  if (s === '') return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    return n >= 0 && n < 1 ? n : null;
  }
  const m = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  const se = m[3] === undefined ? 0 : Number(m[3]);
  if (h > 23 || mi > 59 || se > 59) return null;
  return (h * 3600 + mi * 60 + se) / 86400;
}

// 时间比例 → HH:MM 或 HH:MM:SS 输入文本
export function fractionToTimeInput(frac) {
  if (!isNum(frac) || frac < 0 || frac >= 1) return '';
  let total = Math.round(frac * 86400);
  const h = Math.floor(total / 3600);
  total -= h * 3600;
  const mi = Math.floor(total / 60);
  const se = total - mi * 60;
  const p = (n) => String(n).padStart(2, '0');
  return se ? `${p(h)}:${p(mi)}:${p(se)}` : `${p(h)}:${p(mi)}`;
}

// 序列来源规范化：去掉开头的 '=' 并整理空白；返回 '' 表示空
export function normalizeListSource(v) {
  let s = v === undefined || v === null ? '' : String(v).trim();
  if (s.startsWith('=')) s = s.slice(1).trim();
  return s.slice(0, 1000);
}

// 判断序列来源是不是区域引用（如 A1:A5 / $A$1:$A$5 / B2）
export function isListRange(source, rows = 2000, cols = 52) {
  const s = normalizeListSource(source);
  if (!s) return false;
  const r = parseRangeRef(s, rows, cols);
  return !!r && /^[$A-Za-z]/.test(s);
}

// 字面量序列：按逗号 / 顿号 / 分号 / 换行分隔，去空白、去空项
export function parseListItems(source) {
  return String(source ?? '')
    .split(/[,，、;；\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function valueText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

// 规则的下拉列表值：来源是区域时读取该区域的结果值（去空、去重），否则拆字面量
export function dvListValues(rule, cells, results, rows = 2000, cols = 52) {
  if (!rule || rule.type !== 'list') return [];
  const source = normalizeListSource(rule.v1);
  if (!source) return [];
  if (isListRange(source, rows, cols)) {
    const rect = parseRangeRef(source, rows, cols);
    if (!rect) return [];
    const out = [];
    const seen = new Set();
    if ((rect.r2 - rect.r1 + 1) * (rect.c2 - rect.c1 + 1) > 5000) return out;
    for (let r = rect.r1; r <= rect.r2; r++) {
      for (let c = rect.c1; c <= rect.c2; c++) {
        const key = keyOf(r, c);
        const cell = cells && cells[key];
        const res = results && results[key];
        let text = '';
        if (res) {
          if (res.error) continue;
          text = valueText(res.value);
        } else if (cell) {
          if (cell.raw === '' || cell.raw === undefined || cell.raw === null) continue;
          text = String(cell.raw);
        }
        text = text.trim();
        if (!text || seen.has(text)) continue;
        seen.add(text);
        out.push(text);
      }
    }
    return out;
  }
  return parseListItems(source);
}

// 非公式文本的粗略求值结果（与引擎的常规输入保持一致：数字 / 逻辑 / 错误 / 文本）
export function parseRawResult(raw) {
  const text = raw === undefined || raw === null ? '' : String(raw);
  const s = text.trim();
  if (s === '') return { value: '' };
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) return { value: Number(s) };
  if (/^(TRUE|FALSE)$/i.test(s)) return { value: /^true$/i.test(s) };
  if (/^#(?:DIV\/0!|N\/A|VALUE!|REF!|NAME\?|NUM!|NULL!)$/i.test(s)) return { error: s.toUpperCase() };
  return { value: text };
}

function fmtBound(rule, v) {
  if (rule.type === 'date') {
    const t = serialToDateInput(v);
    return t || String(v);
  }
  if (rule.type === 'time') return fractionToTimeInput(v) || String(v);
  return valueText(v);
}

// 自然语言描述规则（用于列表、提示与错误消息）
export function describeDV(rule) {
  if (!rule) return '';
  const typeLabel = DV_TYPE_LABELS[rule.type] || rule.type;
  if (rule.type === 'list') {
    const source = normalizeListSource(rule.v1);
    if (isListRange(source)) return `序列（来源 ${source}）`;
    const items = parseListItems(source);
    return `序列「${items.join('、')}」`;
  }
  if (rule.type === 'custom') return `自定义公式 =${String(rule.v1 || '').replace(/^=+/, '')}`;
  const opLabel = DV_OP_LABELS[rule.op] || '';
  if (rule.op === 'between' || rule.op === 'notBetween') {
    return `${typeLabel}${opLabel} ${fmtBound(rule, rule.v1)} 与 ${fmtBound(rule, rule.v2)}`;
  }
  return `${typeLabel}${opLabel} ${fmtBound(rule, rule.v1)}`;
}

export function dvRangeLabel(rule) {
  if (!rule) return '';
  return `${colName(rule.c1)}${rule.r1 + 1}:${colName(rule.c2)}${rule.r2 + 1}`;
}

// 默认出错提示（未填写自定义错误消息时）
export function dvErrorText(rule) {
  if (rule && rule.errorMsg) return rule.errorMsg;
  return `输入值不符合数据验证条件（${describeDV(rule)}）`;
}

function compareNum(val, op, a, b) {
  if (op === 'eq') return val === a;
  if (op === 'ne') return val !== a;
  if (op === 'gt') return val > a;
  if (op === 'ge') return val >= a;
  if (op === 'lt') return val < a;
  if (op === 'le') return val <= a;
  if (op === 'between') return val >= a && val <= b;
  if (op === 'notBetween') return val < a || val > b;
  return false;
}

// 校验一个输入值。input = { raw, value, error, row, col, cells, results, list, rows, cols }
// 返回 { ok, blank }
export function checkDV(rule, input) {
  if (!rule) return { ok: true, blank: false };
  const raw = input.raw === undefined || input.raw === null ? '' : String(input.raw);
  const blank = raw === '';
  if (blank) return { ok: rule.allowBlank !== false, blank: true };
  const rows = input.rows || 2000;
  const cols = input.cols || 52;
  const row = input.row || 0;
  const col = input.col || 0;

  if (rule.type === 'custom') {
    const f = String(rule.v1 || '').replace(/^=+/, '').trim();
    if (!f) return { ok: true, blank: false };
    const translated = translateFormula('=' + f, row - rule.r1, col - rule.c1);
    const scratch = keyOf(rows, 0);
    const temp = { ...(input.cells || {}), [keyOf(row, col)]: { raw }, [scratch]: { raw: translated } };
    const res = evaluateWorkbook(temp, rows + 1, cols)[scratch];
    if (!res || res.error) return { ok: false, blank: false };
    const v = res.value;
    const ok = v === true || (typeof v === 'number' && Number.isFinite(v) && v !== 0);
    return { ok, blank: false };
  }

  if (input.error) return { ok: false, blank: false };
  const value = input.value;

  if (rule.type === 'list') {
    const items = Array.isArray(input.list) ? input.list : dvListValues(rule, input.cells, input.results, rows, cols);
    let text;
    if (typeof value === 'number' || typeof value === 'boolean') text = valueText(value);
    else if (value === undefined || value === null) text = raw;
    else text = String(value);
    const cand = text.trim().toLowerCase();
    if (!cand) return { ok: false, blank: false };
    return { ok: items.some((it) => String(it).trim().toLowerCase() === cand), blank: false };
  }

  if (rule.type === 'whole' || rule.type === 'decimal') {
    if (!isNum(value)) return { ok: false, blank: false };
    if (rule.type === 'whole' && !Number.isInteger(value)) return { ok: false, blank: false };
    const ok = compareNum(value, rule.op, rule.v1, rule.v2);
    return { ok, blank: false };
  }

  if (rule.type === 'textLength') {
    // 公式格按计算结果文本计长，普通输入按原文计长
    const isFormula = raw.startsWith('=');
    const text = isFormula ? valueText(value) : raw;
    const len = [...text].length;
    return { ok: compareNum(len, rule.op, rule.v1, rule.v2), blank: false };
  }

  if (rule.type === 'date') {
    let serial = null;
    if (isNum(value)) serial = value >= 0 && value <= MAX_SERIAL ? value : null;
    else if (typeof value === 'string') serial = parseDateSerial(value);
    else serial = parseDateSerial(raw);
    if (serial === null) return { ok: false, blank: false };
    return { ok: compareNum(serial, rule.op, rule.v1, rule.v2), blank: false };
  }

  if (rule.type === 'time') {
    let frac = null;
    if (isNum(value)) frac = parseTimeFraction(value);
    else frac = parseTimeFraction(value !== undefined && value !== null && value !== '' ? value : raw);
    if (frac === null) return { ok: false, blank: false };
    return { ok: compareNum(frac, rule.op, rule.v1, rule.v2), blank: false };
  }

  return { ok: true, blank: false };
}

// 清洗单条规则：范围归一化并夹在表格内；数值 / 日期 / 时间条件必须完整合法；序列来源与公式不能为空。
// 不合法返回 null。
export function sanitizeValidation(raw, rows = 2000, cols = 52) {
  if (!raw || typeof raw !== 'object') return null;
  const nums = [raw.r1, raw.c1, raw.r2, raw.c2].map((v) => Math.trunc(Number(v)));
  if (!nums.every(Number.isInteger)) return null;
  const r1 = Math.max(0, Math.min(nums[0], nums[2]));
  const r2 = Math.min(rows - 1, Math.max(nums[0], nums[2]));
  const c1 = Math.max(0, Math.min(nums[1], nums[3]));
  const c2 = Math.min(cols - 1, Math.max(nums[1], nums[3]));
  if (r1 > r2 || c1 > c2) return null;
  const type = raw.type;
  if (!DV_TYPES.includes(type)) return null;

  let op = '';
  let v1 = '';
  let v2 = '';

  if (type === 'list') {
    const source = normalizeListSource(raw.v1);
    if (!source) return null;
    if (isListRange(source, rows, cols)) {
      if (!parseRangeRef(source, rows, cols)) return null;
      v1 = source;
    } else {
      const items = parseListItems(source);
      if (!items.length) return null;
      v1 = items.join(',').slice(0, 1000);
    }
  } else if (type === 'custom') {
    const formula = String(raw.v1 === undefined || raw.v1 === null ? '' : raw.v1).trim().replace(/^=+/, '').trim().slice(0, 500);
    if (!formula) return null;
    v1 = formula;
  } else {
    op = DV_OPS.includes(raw.op) ? raw.op : 'between';
    const needTwo = op === 'between' || op === 'notBetween';
    const parseBound = (x) => {
      if (type === 'whole') {
        const n = toNum(x);
        return Number.isInteger(n) ? n : null;
      }
      if (type === 'decimal') {
        const n = toNum(x);
        return Number.isFinite(n) ? n : null;
      }
      if (type === 'textLength') {
        const n = toNum(x);
        return Number.isInteger(n) && n >= 0 ? n : null;
      }
      if (type === 'date') return parseDateSerial(x);
      if (type === 'time') return parseTimeFraction(x);
      return null;
    };
    const a = parseBound(raw.v1);
    if (a === null) return null;
    v1 = a;
    if (needTwo) {
      const b = parseBound(raw.v2);
      if (b === null) return null;
      if (a > b) return null;
      v2 = b;
    }
  }

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 40) : newId(),
    r1, c1, r2, c2,
    type,
    op,
    v1,
    v2,
    allowBlank: raw.allowBlank === undefined ? true : !!raw.allowBlank,
    style: DV_STYLES.includes(raw.style) ? raw.style : 'stop',
    showInput: raw.showInput === undefined ? true : !!raw.showInput,
    title: cleanText(raw.title, 64),
    message: cleanText(raw.message, 255),
    errorTitle: cleanText(raw.errorTitle, 64),
    errorMsg: cleanText(raw.errorMsg, 255),
  };
}

// 清洗规则列表：丢弃非法项、id 去重、最多 DV_LIMIT 条
export function sanitizeValidations(input, rows = 2000, cols = 52) {
  const out = [];
  if (!Array.isArray(input)) return out;
  const ids = new Set();
  for (const raw of input) {
    if (out.length >= DV_LIMIT) break;
    const rule = sanitizeValidation(raw, rows, cols);
    if (!rule) continue;
    if (ids.has(rule.id)) rule.id = newId();
    ids.add(rule.id);
    out.push(rule);
  }
  return out;
}

// 规则范围随行列增删调整（与条件格式同一套区间移动规则）
function shiftSeg(s, e, op) {
  const at = op.at;
  const end = op.at + op.count;
  const n = op.count;
  if (op.mode === 'insert') {
    if (at <= s) return [s + n, e + n];
    if (at <= e) return [s, e + n];
    return [s, e];
  }
  const delBefore = Math.max(0, Math.min(s, end) - at);
  const removedInside = Math.max(0, Math.min(e + 1, end) - Math.max(at, s));
  return [s - delBefore, e - removedInside - delBefore];
}

export function shiftValidations(list, op, rows = 2000, cols = 52) {
  const out = [];
  for (const rule of list || []) {
    let [r1, r2] = [rule.r1, rule.r2];
    let [c1, c2] = [rule.c1, rule.c2];
    if (op.axis === 'row') [r1, r2] = shiftSeg(r1, r2, op);
    else [c1, c2] = shiftSeg(c1, c2, op);
    if (r1 < 0 || c1 < 0 || r1 > r2 || c1 > c2 || r2 >= rows || c2 >= cols) continue;
    out.push({ ...rule, r1, c1, r2, c2 });
  }
  return out;
}
