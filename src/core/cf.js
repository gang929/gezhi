// 条件格式（首版）：规则清洗、描述与求值（纯函数，不依赖 Vue / DOM）
// 规则结构：{ id, r1, c1, r2, c2, type, op, v1, v2, formula, fill, color, bold, stopIfTrue }
// 数组顺序即优先级（越靠前越高）；带 stopIfTrue 的规则命中后该格不再应用后续规则。
import { keyOf, parseKey } from './utils.js';
import { translateFormula, evaluateWorkbook } from './engine/index.js';

export const CF_TYPES = ['cell', 'text', 'duplicate', 'formula'];
export const CF_CELL_OPS = ['gt', 'ge', 'lt', 'le', 'eq', 'ne', 'between', 'notBetween'];
export const CF_TEXT_OPS = ['contains', 'notContains', 'beginsWith', 'endsWith'];
export const CF_LIMIT = 200;
const MAX_FORMULA_CELLS = 2000;
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
let seq = 0;
function newId() {
  seq += 1;
  return 'cf' + Date.now().toString(36) + seq.toString(36);
}
const cleanHex = (v) => (typeof v === 'string' && HEX.test(v.trim()) ? v.trim().toLowerCase() : '');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const toNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  const t = String(v === undefined || v === null ? '' : v).trim();
  if (t === '') return NaN;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

// 清洗规则列表：边界归一化并截到表格范围内，丢弃缺条件 / 缺格式的规则，id 去重
export function sanitizeCF(input, rows = 2000, cols = 52) {
  const out = [];
  if (!Array.isArray(input)) return out;
  const ids = new Set();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object' || out.length >= CF_LIMIT) continue;
    const nums = [raw.r1, raw.c1, raw.r2, raw.c2].map((v) => Math.trunc(Number(v)));
    if (!nums.every(Number.isInteger)) continue;
    const r1 = Math.max(0, Math.min(nums[0], nums[2]));
    const r2 = Math.min(rows - 1, Math.max(nums[0], nums[2]));
    const c1 = Math.max(0, Math.min(nums[1], nums[3]));
    const c2 = Math.min(cols - 1, Math.max(nums[1], nums[3]));
    if (r1 > r2 || c1 > c2) continue;
    const type = CF_TYPES.includes(raw.type) ? raw.type : 'cell';
    const op = type === 'text' ? (CF_TEXT_OPS.includes(raw.op) ? raw.op : 'contains') : type === 'cell' ? (CF_CELL_OPS.includes(raw.op) ? raw.op : 'gt') : '';
    const v1 = raw.v1 === undefined || raw.v1 === null ? '' : String(raw.v1).trim().slice(0, 200);
    const v2 = raw.v2 === undefined || raw.v2 === null ? '' : String(raw.v2).trim().slice(0, 200);
    const formula = raw.formula ? String(raw.formula).replace(/^=/, '').trim().slice(0, 500) : '';
    const fill = cleanHex(raw.fill);
    const color = cleanHex(raw.color);
    const bold = !!raw.bold;
    const rule = {
      id: typeof raw.id === 'string' && raw.id && !ids.has(raw.id) ? raw.id.slice(0, 40) : newId(),
      r1, c1, r2, c2, type, op,
      v1: type === 'cell' || type === 'text' ? v1 : '',
      v2: type === 'cell' ? v2 : '',
      formula: type === 'formula' ? formula : '',
      fill, color, bold,
      stopIfTrue: !!raw.stopIfTrue,
    };
    if (type === 'cell') {
      const needNum = ['gt', 'ge', 'lt', 'le', 'between', 'notBetween'].includes(op);
      if (needNum && (rule.v1 === '' || !Number.isFinite(Number(rule.v1)))) continue;
      if ((op === 'between' || op === 'notBetween') && (rule.v2 === '' || !Number.isFinite(Number(rule.v2)))) continue;
      if ((op === 'eq' || op === 'ne') && rule.v1 === '') continue;
    }
    if (type === 'text' && !rule.v1) continue;
    if (type === 'formula' && !rule.formula) continue;
    if (!rule.fill && !rule.color && !rule.bold) continue;
    ids.add(rule.id);
    out.push(rule);
  }
  return out;
}

const OP_LABEL = {
  gt: '大于', ge: '大于等于', lt: '小于', le: '小于等于', eq: '等于', ne: '不等于',
  between: '介于', notBetween: '不介于',
  contains: '包含', notContains: '不包含', beginsWith: '开头是', endsWith: '结尾是',
};

export function describeCF(rule) {
  if (rule.type === 'duplicate') return '重复值';
  if (rule.type === 'formula') return '公式 =' + rule.formula;
  if (rule.type === 'text') return `文本${OP_LABEL[rule.op] || ''}「${rule.v1}」`;
  if (rule.op === 'between' || rule.op === 'notBetween') return `${OP_LABEL[rule.op]} ${rule.v1} 与 ${rule.v2}`;
  return `${OP_LABEL[rule.op] || ''} ${rule.v1}`;
}

export function colLetters(c) {
  let n = c + 1;
  let s = '';
  while (n > 0) {
    const k = (n - 1) % 26;
    s = String.fromCharCode(65 + k) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function cfRangeLabel(rule) {
  return `${colLetters(rule.c1)}${rule.r1 + 1}:${colLetters(rule.c2)}${rule.r2 + 1}`;
}

function applyRule(rule, key, out, locked) {
  if (locked.has(key)) return;
  const cur = out[key] || (out[key] = {});
  if (rule.fill && !cur.fill) cur.fill = rule.fill;
  if (rule.color && !cur.color) cur.color = rule.color;
  if (rule.bold && !cur.bold) cur.bold = true;
  if (rule.stopIfTrue) locked.add(key);
}

// 计算当前表各格命中的条件格式：返回 { [key]: { fill?, color?, bold? } }
export function evaluateCF(rules, cells, results, rows = 2000, cols = 52) {
  const out = {};
  if (!Array.isArray(rules) || !rules.length || !cells) return out;
  const keys = Object.keys(cells);
  const locked = new Set();
  for (const rule of rules) {
    const r1 = Math.max(0, rule.r1);
    const c1 = Math.max(0, rule.c1);
    const r2 = Math.min(rows - 1, rule.r2);
    const c2 = Math.min(cols - 1, rule.c2);
    if (r1 > r2 || c1 > c2) continue;
    const inRect = (pos) => pos && pos.r >= r1 && pos.r <= r2 && pos.c >= c1 && pos.c <= c2;
    if (rule.type === 'duplicate') {
      const counts = new Map();
      const seen = [];
      for (const key of keys) {
        if (!inRect(parseKey(key))) continue;
        const cell = cells[key];
        if (!cell || cell.raw === '' || cell.raw === undefined || cell.raw === null) continue;
        const res = results[key];
        const text = String(res && !res.error ? res.value : cell.raw).trim().toLowerCase();
        counts.set(text, (counts.get(text) || 0) + 1);
        seen.push([key, text]);
      }
      for (const [key, text] of seen) if (counts.get(text) > 1) applyRule(rule, key, out, locked);
      continue;
    }
    if (rule.type === 'formula') {
      if (!rule.formula) continue;
      let n = 0;
      for (const key of keys) {
        if (n >= MAX_FORMULA_CELLS) break;
        const pos = parseKey(key);
        if (!inRect(pos)) continue;
        n++;
        if (locked.has(key)) continue;
        const f = translateFormula('=' + String(rule.formula).replace(/^=+/, ''), pos.r - r1, pos.c - c1);
        // 公式规则引用当前格自身（如 =A1>5 用于 A2 时变成 =A2>5），写在原格上会成循环引用；
        // 放到表格外的一格（最后一行之后的第一列）求值，相对引用仍指向真实单元格。
        const scratch = keyOf(rows, 0);
        const temp = { ...cells, [scratch]: { raw: f } };
        const res = evaluateWorkbook(temp, rows + 1, cols)[scratch];
        const v = res && !res.error ? res.value : undefined;
        if (v === true || (isNum(v) && v !== 0)) applyRule(rule, key, out, locked);
      }
      continue;
    }
    for (const key of keys) {
      if (locked.has(key)) continue;
      const pos = parseKey(key);
      if (!inRect(pos)) continue;
      const cell = cells[key];
      if (!cell || cell.raw === '' || cell.raw === undefined || cell.raw === null) continue;
      const res = results[key];
      const ok = res && !res.error;
      const val = ok ? res.value : undefined;
      const text = String(ok ? res.value : cell.raw);
      let hit = false;
      if (rule.type === 'text') {
        const hay = text.toLowerCase();
        const needle = rule.v1.toLowerCase();
        if (rule.op === 'contains') hit = hay.includes(needle);
        else if (rule.op === 'notContains') hit = !hay.includes(needle);
        else if (rule.op === 'beginsWith') hit = hay.startsWith(needle);
        else if (rule.op === 'endsWith') hit = hay.endsWith(needle);
      } else if (rule.op === 'eq' || rule.op === 'ne') {
        const a = toNum(rule.v1);
        let same;
        if (isNum(val) && Number.isFinite(a)) same = val === a;
        else if (typeof val === 'boolean') same = String(val).toLowerCase() === rule.v1.toLowerCase();
        else same = text.trim().toLowerCase() === rule.v1.toLowerCase();
        hit = rule.op === 'eq' ? same : !same;
      } else if (isNum(val)) {
        const a = toNum(rule.v1);
        const b = toNum(rule.v2);
        if (rule.op === 'gt') hit = val > a;
        else if (rule.op === 'ge') hit = val >= a;
        else if (rule.op === 'lt') hit = val < a;
        else if (rule.op === 'le') hit = val <= a;
        else if (rule.op === 'between') hit = val >= a && val <= b;
        else if (rule.op === 'notBetween') hit = val < a || val > b;
      }
      if (hit) applyRule(rule, key, out, locked);
    }
  }
  return out;
}
