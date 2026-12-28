// 公式引擎 · 第 2 层：值类型转换与比较（数字、文本、布尔、空值、区域、错误）
import { numberToText } from '../utils.js';
import { FormulaError, ERR, check, isErrVal, isRange } from './tokens.js';

export function toNum(v) {
  check(v);
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const t = v.trim();
    if (t === '') return 0;
    const n = Number(t);
    if (Number.isFinite(n)) return n;
    throw new FormulaError(ERR.VALUE);
  }
  throw new FormulaError(ERR.VALUE);
}

export function toText(v) {
  check(v);
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return numberToText(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'string') return v;
  throw new FormulaError(ERR.VALUE);
}

export function toBool(v) {
  check(v);
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === null || v === undefined) return false;
  throw new FormulaError(ERR.VALUE);
}

// Excel 的比较顺序：数字 < 文本 < 逻辑值；文本不区分大小写
export const typeRank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);

export function compare(a, b) {
  if (isErrVal(a)) throw new FormulaError(a.error);
  if (isErrVal(b)) throw new FormulaError(b.error);
  if (a === null || a === undefined) a = typeof b === 'number' ? 0 : typeof b === 'string' ? '' : false;
  if (b === null || b === undefined) b = typeof a === 'number' ? 0 : typeof a === 'string' ? '' : false;
  const ra = typeRank(a);
  const rb = typeRank(b);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (ra === 1) {
    const x = a.toLowerCase();
    const y = b.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

// 区域出现在只接受单个值的位置时：1×1 区域自动取值，否则 #VALUE!
export const scalarOf = (v) => {
  if (isRange(v)) {
    const flat = v.rows.flat();
    if (flat.length === 1) return flat[0];
    throw new FormulaError(ERR.VALUE);
  }
  return v;
};

export function flatten(args) {
  const out = [];
  for (const a of args) {
    if (isRange(a)) for (const row of a.rows) for (const v of row) out.push(v);
    else out.push(a);
  }
  return out;
}
