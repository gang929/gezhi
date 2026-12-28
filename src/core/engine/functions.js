// 公式引擎 · 第 3 层：内置函数库
import { FormulaError, ERR, check, isErrVal, isRange } from './tokens.js';
import { toNum, toText, toBool, compare, typeRank, scalarOf, flatten } from './values.js';

// 统计类函数收集参与计算的数字，遇到错误值则向上传播。
// 规则与 Excel 一致：区域引用里只取数字（文本、布尔、空值忽略）；
// 直接写在参数里的值则尽量转成数字（"3"、TRUE 都算）。
export function collectNumbers(args) {
  const nums = [];
  for (const a of args) {
    if (isRange(a)) {
      for (const row of a.rows)
        for (const v of row) {
          if (isErrVal(v)) throw new FormulaError(v.error);
          if (typeof v === 'number') nums.push(v);
        }
    } else {
      const v = scalarOf(a);
      check(v);
      if (typeof v === 'number') nums.push(v);
      else if (typeof v === 'boolean') nums.push(v ? 1 : 0);
      else if (typeof v === 'string') {
        const t = v.trim();
        if (t !== '' && Number.isFinite(Number(t))) nums.push(Number(t));
      }
    }
  }
  return nums;
}

export const roundTo = (x, d) => {
  const f = Math.pow(10, d);
  const s = x < 0 ? -1 : 1;
  return (s * Math.round(Math.abs(x) * f + 1e-9)) / f;
};

export const escapeRe = (s) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');

const wildcardToRe = (pattern) => new RegExp('^' + escapeRe(pattern).replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');

// SUMIF / COUNTIF 的条件：支持 >、>=、<、<=、<>、= 前缀和 * ? 通配符
export function makeMatcher(crit) {
  const c = scalarOf(crit);
  check(c);
  if (typeof c === 'number' || typeof c === 'boolean') {
    return (v) => v === c;
  }
  const s = c === null || c === undefined ? '' : String(c);
  const m = /^(>=|<=|<>|>|<|=)(.*)$/.exec(s);
  let op = '=';
  let operand = s;
  if (m) {
    op = m[1];
    operand = m[2];
  }
  const num = operand.trim() !== '' && Number.isFinite(Number(operand)) ? Number(operand) : null;
  const wild = op === '=' || op === '<>' ? wildcardToRe(operand) : null;

  const eq = (v) => {
    if (isErrVal(v)) return false;
    if (num !== null) {
      if (typeof v === 'number') return v === num;
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v) === num;
      return false;
    }
    if (operand === '') return v === null || v === undefined || v === '';
    if (typeof v !== 'string') return false;
    return wild.test(v);
  };

  return (v) => {
    if (isErrVal(v)) return false;
    if (op === '=') return eq(v);
    if (op === '<>') return !eq(v);
    if (num !== null) {
      if (typeof v !== 'number') return false;
      return op === '>' ? v > num : op === '>=' ? v >= num : op === '<' ? v < num : v <= num;
    }
    if (typeof v !== 'string') return false;
    const x = v.toLowerCase();
    const y = operand.toLowerCase();
    return op === '>' ? x > y : op === '>=' ? x >= y : op === '<' ? x < y : x <= y;
  };
}

export const FUNCTIONS = {
  SUM: (args) => collectNumbers(args).reduce((a, b) => a + b, 0),
  AVERAGE: (args) => {
    const n = collectNumbers(args);
    if (!n.length) throw new FormulaError(ERR.DIV0);
    return n.reduce((a, b) => a + b, 0) / n.length;
  },
  MIN: (args) => {
    const n = collectNumbers(args);
    return n.length ? Math.min(...n) : 0;
  },
  MAX: (args) => {
    const n = collectNumbers(args);
    return n.length ? Math.max(...n) : 0;
  },
  COUNT: (args) => collectNumbers(args).length,
  COUNTA: (args) => flatten(args).filter((v) => v !== null && v !== undefined && v !== '').length,
  AND: (args) => {
    const vals = flatten(args).filter((v) => typeof v === 'boolean' || typeof v === 'number');
    if (!vals.length) throw new FormulaError(ERR.VALUE);
    return vals.every((v) => toBool(v));
  },
  OR: (args) => {
    const vals = flatten(args).filter((v) => typeof v === 'boolean' || typeof v === 'number');
    if (!vals.length) throw new FormulaError(ERR.VALUE);
    return vals.some((v) => toBool(v));
  },
  NOT: (args) => !toBool(scalarOf(args[0])),
  ABS: (args) => Math.abs(toNum(scalarOf(args[0]))),
  INT: (args) => Math.floor(toNum(scalarOf(args[0]))),
  ROUND: (args) => roundTo(toNum(scalarOf(args[0])), args.length > 1 ? Math.trunc(toNum(scalarOf(args[1]))) : 0),
  MOD: (args) => {
    const a = toNum(scalarOf(args[0]));
    const b = toNum(scalarOf(args[1]));
    if (b === 0) throw new FormulaError(ERR.DIV0);
    return a - b * Math.floor(a / b);
  },
  SQRT: (args) => {
    const x = toNum(scalarOf(args[0]));
    if (x < 0) throw new FormulaError(ERR.NUM);
    return Math.sqrt(x);
  },
  POWER: (args) => {
    const r = Math.pow(toNum(scalarOf(args[0])), toNum(scalarOf(args[1])));
    if (!Number.isFinite(r)) throw new FormulaError(ERR.NUM);
    return r;
  },
  LEN: (args) => toText(scalarOf(args[0])).length,
  LEFT: (args) => {
    const s = toText(scalarOf(args[0]));
    const n = args.length > 1 ? Math.trunc(toNum(scalarOf(args[1]))) : 1;
    if (n < 0) throw new FormulaError(ERR.VALUE);
    return s.slice(0, n);
  },
  RIGHT: (args) => {
    const s = toText(scalarOf(args[0]));
    const n = args.length > 1 ? Math.trunc(toNum(scalarOf(args[1]))) : 1;
    if (n < 0) throw new FormulaError(ERR.VALUE);
    return n === 0 ? '' : s.slice(-n);
  },
  MID: (args) => {
    const s = toText(scalarOf(args[0]));
    const start = Math.trunc(toNum(scalarOf(args[1])));
    const len = Math.trunc(toNum(scalarOf(args[2])));
    if (start < 1 || len < 0) throw new FormulaError(ERR.VALUE);
    return s.substr(start - 1, len);
  },
  UPPER: (args) => toText(scalarOf(args[0])).toUpperCase(),
  LOWER: (args) => toText(scalarOf(args[0])).toLowerCase(),
  TRIM: (args) => toText(scalarOf(args[0])).trim().replace(/\s+/g, ' '),
  CONCAT: (args) => flatten(args).map((v) => toText(v)).join(''),
  CONCATENATE: (args) => flatten(args).map((v) => toText(v)).join(''),
  VLOOKUP: (args) => {
    const lookup = scalarOf(args[0]);
    check(lookup);
    const range = args[1];
    if (!isRange(range)) throw new FormulaError(ERR.VALUE);
    const colIdx = Math.trunc(toNum(scalarOf(args[2])));
    const approx = args.length > 3 ? toBool(scalarOf(args[3])) : true;
    const rows = range.rows;
    if (colIdx < 1 || colIdx > rows[0].length) throw new FormulaError(ERR.REF);
    const eq = (a) => {
      if (isErrVal(a)) return false;
      if (typeof lookup === 'string' && typeof a === 'string') {
        if (/[*?]/.test(lookup)) return wildcardToRe(lookup).test(a);
        return a.toLowerCase() === lookup.toLowerCase();
      }
      return a === lookup;
    };
    if (!approx) {
      for (const row of rows) if (eq(row[0])) return check(row[colIdx - 1]) ?? null;
      throw new FormulaError(ERR.NA);
    }
    let best = -1;
    for (let i = 0; i < rows.length; i++) {
      const v = rows[i][0];
      if (isErrVal(v) || v === null || v === undefined) continue;
      if (typeRank(v) !== typeRank(lookup)) continue;
      if (compare(v, lookup) <= 0) best = i;
      else break;
    }
    if (best < 0) throw new FormulaError(ERR.NA);
    return check(rows[best][colIdx - 1]) ?? null;
  },
  COUNTIF: (args) => {
    const range = args[0];
    if (!isRange(range)) throw new FormulaError(ERR.VALUE);
    const match = makeMatcher(args[1]);
    let n = 0;
    for (const row of range.rows) for (const v of row) if (match(v)) n++;
    return n;
  },
  SUMIF: (args) => {
    const range = args[0];
    if (!isRange(range)) throw new FormulaError(ERR.VALUE);
    const match = makeMatcher(args[1]);
    const sumRange = args.length > 2 ? args[2] : range;
    if (!isRange(sumRange)) throw new FormulaError(ERR.VALUE);
    let total = 0;
    const rows = range.rows;
    for (let i = 0; i < rows.length; i++) {
      for (let j = 0; j < rows[i].length; j++) {
        if (!match(rows[i][j])) continue;
        const sv = sumRange.rows[i] && sumRange.rows[i][j];
        if (isErrVal(sv)) throw new FormulaError(sv.error);
        if (typeof sv === 'number') total += sv;
      }
    }
    return total;
  },
  TODAY: () => {
    const d = new Date();
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  },
  NOW: () => {
    const d = new Date();
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  },
};
