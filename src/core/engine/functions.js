// 公式引擎 · 第 3 层：内置函数库
import { FormulaError, ERR, check, isErrVal, isRange, errVal } from './tokens.js';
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

// TEXT 函数用：把数字按简单的 Excel 数字格式转成文本。
// 支持数字占位 0 / #、千分位逗号、小数位、百分号、前后缀字面量（如 ¥、"元"）；
// 不认识的格式返回 null，由调用方回退到普通数字文本。
export function formatTextPattern(num, pattern) {
  let pat = String(pattern ?? '').trim();
  let pct = 0;
  while (pat.endsWith('%')) {
    pct++;
    pat = pat.slice(0, -1).trimEnd();
  }
  const m = /[#0][#0,]*(?:\.[#0]+)?/.exec(pat);
  if (!m) return null;
  const numPat = m[0];
  const prefix = pat.slice(0, m.index).replace(/"/g, '');
  const suffix = pat.slice(m.index + numPat.length).replace(/"/g, '') + '%'.repeat(pct);
  const value = num * Math.pow(100, pct);
  const [intPat, fracPat = ''] = numPat.split('.');
  const group = intPat.includes(',');
  const minInt = (intPat.match(/0/g) || []).length;
  const fracZeros = (fracPat.match(/0/g) || []).length;
  const fracMax = fracPat.length;
  const text = Math.abs(value).toFixed(fracMax);
  const neg = value < 0 && Number(text) !== 0;
  let [intPart, fracPart = ''] = text.split('.');
  if (fracPart.length > fracZeros) {
    // 去掉 # 对应的尾随 0，至少保留 0 占位的小数位
    let end = fracPart.length;
    while (end > fracZeros && fracPart[end - 1] === '0') end--;
    fracPart = fracPart.slice(0, end);
  }
  if (minInt > 0) intPart = intPart.padStart(minInt, '0');
  if (group) intPart = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = fracPart ? `${intPart}.${fracPart}` : intPart;
  return (neg ? '-' : '') + prefix + body + suffix;
}

// ---------- 日期序列号（Excel 1900 日期系统） ----------
const DAY_MS = 86400000;
const SERIAL_EPOCH = Date.UTC(1899, 11, 30); // 序列号 60（1900-03-01）及之后用这个起点

export function dateToSerial(y, m, d) {
  const ms = Date.UTC(y, m - 1, d);
  return Math.round((ms - SERIAL_EPOCH) / DAY_MS);
}

// 把数字（序列号）或日期/时间文本转成序列号；无法识别则抛 #VALUE!
export function toSerial(v) {
  if (isRange(v)) {
    const flat = v.rows.flat();
    if (flat.length === 1) return toSerial(flat[0]);
    throw new FormulaError(ERR.VALUE);
  }
  check(v);
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v === 'number') {
    if (v < 0) throw new FormulaError(ERR.NUM);
    return v;
  }
  if (typeof v === 'boolean') throw new FormulaError(ERR.VALUE);
  const s = String(v).trim();
  let m = /^(\d{4})[\/\-年](\d{1,2})[\/\-月](\d{1,2})日?(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(s);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const h = Number(m[4] || 0);
    const mi = Number(m[5] || 0);
    const sec = Number(m[6] || 0);
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 59) throw new FormulaError(ERR.VALUE);
    return dateToSerial(y, mo, d) + (h * 3600 + mi * 60 + sec) / 86400;
  }
  m = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
  if (m) {
    const h = Number(m[1]);
    const mi = Number(m[2]);
    const sec = Number(m[3] || 0);
    if (h > 23 || mi > 59 || sec > 59) throw new FormulaError(ERR.VALUE);
    return (h * 3600 + mi * 60 + sec) / 86400;
  }
  throw new FormulaError(ERR.VALUE);
}

export function serialToParts(serial) {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2958466) throw new FormulaError(ERR.NUM);
  let days = Math.floor(serial);
  let ms = Math.round((serial - days) * DAY_MS);
  if (ms >= DAY_MS) {
    days += 1;
    ms -= DAY_MS;
  }
  const base = days >= 60 ? SERIAL_EPOCH : Date.UTC(1899, 11, 31);
  const d = new Date(base + days * DAY_MS + ms);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    mi: d.getUTCMinutes(),
    s: d.getUTCSeconds(),
    dow: d.getUTCDay(), // 0 = 周日
  };
}

// ---------- 统计 / 条件汇总辅助 ----------
function variance(nums, sample) {
  const n = nums.length;
  if (n < (sample ? 2 : 1)) throw new FormulaError(ERR.DIV0);
  const mean = nums.reduce((a, b) => a + b, 0) / n;
  const ss = nums.reduce((a, b) => a + (b - mean) * (b - mean), 0);
  return ss / (sample ? n - 1 : n);
}

// 多条件（SUMIFS / COUNTIFS 等）：offset=1 表示 args[0] 是求和 / 统计范围
function multiCriteria(args, offset) {
  const valueRange = offset ? args[0] : null;
  if (offset && !isRange(valueRange)) throw new FormulaError(ERR.VALUE);
  const rest = args.slice(offset);
  if (!rest.length || rest.length % 2 !== 0) throw new FormulaError(ERR.VALUE);
  const crit = [];
  for (let i = 0; i < rest.length; i += 2) {
    if (!isRange(rest[i])) throw new FormulaError(ERR.VALUE);
    crit.push({ range: rest[i], match: makeMatcher(rest[i + 1]) });
  }
  const h = crit[0].range.rows.length;
  const w = crit[0].range.rows[0].length;
  for (const c of crit) {
    if (c.range.rows.length !== h || c.range.rows[0].length !== w) throw new FormulaError(ERR.VALUE);
  }
  if (offset && (valueRange.rows.length !== h || valueRange.rows[0].length !== w)) throw new FormulaError(ERR.VALUE);
  const out = [];
  for (let i = 0; i < h; i++) {
    for (let j = 0; j < w; j++) {
      let ok = true;
      for (const c of crit) {
        if (!c.match(c.range.rows[i][j])) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (!offset) out.push(1);
      else {
        const v = valueRange.rows[i][j];
        if (isErrVal(v)) throw new FormulaError(v.error);
        if (typeof v === 'number') out.push(v);
      }
    }
  }
  return out;
}

// 百分位（线性插值，等同 Excel PERCENTILE.INC / QUARTILE.INC）
function percentile(nums, k) {
  if (!nums.length || k < 0 || k > 1) throw new FormulaError(ERR.NUM);
  const a = [...nums].sort((x, y) => x - y);
  const pos = (a.length - 1) * k;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return a[lo];
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

// 成对数字（相关系数 / 回归用）：非数字对忽略，遇到错误值传播
function pairedNumbers(a, b) {
  if (!isRange(a) || !isRange(b)) throw new FormulaError(ERR.VALUE);
  const fa = a.rows.flat();
  const fb = b.rows.flat();
  if (fa.length !== fb.length) throw new FormulaError(ERR.NA);
  const xs = [];
  const ys = [];
  for (let i = 0; i < fa.length; i++) {
    const x = fa[i];
    const y = fb[i];
    if (isErrVal(x)) throw new FormulaError(x.error);
    if (isErrVal(y)) throw new FormulaError(y.error);
    if (typeof x === 'number' && typeof y === 'number') {
      xs.push(x);
      ys.push(y);
    }
  }
  return { xs, ys };
}

// 文本辅助：SEARCH 的通配符（* ? ~ 转义）→ 正则
function searchRegex(pat) {
  let re = '';
  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i];
    if (ch === '~' && i + 1 < pat.length) {
      re += escapeRe(pat[++i]);
    } else if (ch === '*') re += '.*';
    else if (ch === '?') re += '.';
    else re += escapeRe(ch);
  }
  return new RegExp(re, 'i');
}

// 财务辅助
function num(v, d = undefined) {
  const x = scalarOf(v);
  check(x);
  if (d !== undefined && (x === null || x === undefined || x === '')) return d;
  return toNum(x);
}
const finPmt = (rate, nper, pv, fv, type) => {
  if (nper === 0) throw new FormulaError(ERR.NUM);
  if (rate === 0) return -(pv + fv) / nper;
  const p = Math.pow(1 + rate, nper);
  return (-(pv * p + fv) * rate) / ((1 + rate * type) * (p - 1));
};

function bitOp(args, fn) {
  const a = num(args[0]);
  const b = num(args[1]);
  if (a < 0 || b < 0 || a >= Math.pow(2, 48) || b >= Math.pow(2, 48) || a !== Math.trunc(a) || b !== Math.trunc(b)) {
    throw new FormulaError(ERR.NUM);
  }
  return fn(a, b);
}

// 数组值：与区域一样可传给函数（rows 是二维数组），但不对应工作表坐标，可被公式溢出到相邻格
export function makeArray(rows) {
  return { __range: true, __array: true, rows, r1: 0, c1: 0, r2: rows.length - 1, c2: rows[0].length - 1 };
}
const truthy = (v) => v === true || (typeof v === 'number' && v !== 0);
const matrixOf = (v) => {
  if (!isRange(v)) throw new FormulaError(ERR.VALUE);
  return v.rows;
};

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
  SUMPRODUCT: (args) => {
    if (!args.length) throw new FormulaError(ERR.VALUE);
    const ranges = args.map((a) => {
      if (!isRange(a)) throw new FormulaError(ERR.VALUE);
      return a;
    });
    const h = ranges[0].rows.length;
    const w = ranges[0].rows[0].length;
    for (const r of ranges) {
      if (r.rows.length !== h || r.rows[0].length !== w) throw new FormulaError(ERR.VALUE);
    }
    let total = 0;
    for (let i = 0; i < h; i++) {
      for (let j = 0; j < w; j++) {
        let prod = 1;
        for (const r of ranges) {
          const v = r.rows[i][j];
          if (isErrVal(v)) throw new FormulaError(v.error);
          prod *= typeof v === 'number' ? v : 0; // 文本、布尔、空白按 0 参与乘积
        }
        total += prod;
      }
    }
    return total;
  },
  INDEX: (args) => {
    const range = args[0];
    if (!isRange(range)) throw new FormulaError(ERR.VALUE);
    if (args.length < 2) throw new FormulaError(ERR.VALUE);
    const h = range.rows.length;
    const w = range.rows[0].length;
    const first = Math.trunc(toNum(scalarOf(args[1])));
    let rowIdx;
    let colIdx;
    if (args.length > 2) {
      rowIdx = first;
      colIdx = Math.trunc(toNum(scalarOf(args[2])));
    } else if (h === 1) {
      // 只有一行时，第二个参数当作列号
      rowIdx = 1;
      colIdx = first;
    } else {
      // 只有一列（或多行多列省略列号）时，第二个参数当作行号，列号默认 1
      rowIdx = first;
      colIdx = 1;
    }
    if (rowIdx < 1 || rowIdx > h || colIdx < 1 || colIdx > w) throw new FormulaError(ERR.REF);
    const v = range.rows[rowIdx - 1][colIdx - 1];
    if (isErrVal(v)) throw new FormulaError(v.error);
    return v === null || v === undefined ? 0 : v; // 空白格按 0 返回
  },
  MATCH: (args) => {
    const lookup = scalarOf(args[0]);
    check(lookup);
    const range = args[1];
    if (!isRange(range)) throw new FormulaError(ERR.VALUE);
    if (range.rows.length > 1 && range.rows[0].length > 1) throw new FormulaError(ERR.NA);
    const values = range.rows.flat();
    const mode = args.length > 2 ? Math.trunc(toNum(scalarOf(args[2]))) : 1;
    const equal = (a) => {
      if (isErrVal(a)) return false;
      if (typeof lookup === 'string' && typeof a === 'string') {
        if (/[*?]/.test(lookup)) return wildcardToRe(lookup).test(a);
        return a.toLowerCase() === lookup.toLowerCase();
      }
      return a === lookup;
    };
    if (mode === 0) {
      for (let i = 0; i < values.length; i++) if (equal(values[i])) return i + 1;
      throw new FormulaError(ERR.NA);
    }
    if (mode !== 1 && mode !== -1) throw new FormulaError(ERR.NA);
    // 1：升序近似匹配最后一个 ≤ 查找值的项；-1：降序近似匹配最后一个 ≥ 查找值的项
    let best = -1;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (isErrVal(v) || v === null || v === undefined) continue;
      if (typeRank(v) !== typeRank(lookup)) continue;
      const cmp = compare(v, lookup);
      if (mode === 1 ? cmp <= 0 : cmp >= 0) best = i;
      else break;
    }
    if (best < 0) throw new FormulaError(ERR.NA);
    return best + 1;
  },
  TEXT: (args) => {
    const v = scalarOf(args[0]);
    check(v);
    const fmt = toText(scalarOf(args[1]));
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    let num;
    if (typeof v === 'number') num = v;
    else if (typeof v === 'string') {
      const t = v.trim();
      if (t === '' || !Number.isFinite(Number(t))) return v; // 非数字文本原样返回
      num = Number(t);
    } else {
      num = 0; // 空白按 0 处理
    }
    if (fmt.trim() === '@') return typeof v === 'string' ? v : String(num);
    const out = formatTextPattern(num, fmt);
    return out === null ? String(num) : out;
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

  // ===== 数学与三角 =====
  PRODUCT: (args) => {
    const n = collectNumbers(args);
    if (!n.length) return 0;
    return n.reduce((a, b) => a * b, 1);
  },
  SUMSQ: (args) => collectNumbers(args).reduce((a, b) => a + b * b, 0),
  COUNTIFS: (args) => multiCriteria(args, 0).length,
  SUMIFS: (args) => multiCriteria(args, 1).reduce((a, b) => a + b, 0),
  AVERAGEIFS: (args) => {
    const n = multiCriteria(args, 1);
    if (!n.length) throw new FormulaError(ERR.DIV0);
    return n.reduce((a, b) => a + b, 0) / n.length;
  },
  MAXIFS: (args) => {
    const n = multiCriteria(args, 1);
    return n.length ? Math.max(...n) : 0;
  },
  MINIFS: (args) => {
    const n = multiCriteria(args, 1);
    return n.length ? Math.min(...n) : 0;
  },
  AVERAGEIF: (args) => {
    const range = args[0];
    if (!isRange(range)) throw new FormulaError(ERR.VALUE);
    const match = makeMatcher(args[1]);
    const avgRange = args.length > 2 ? args[2] : range;
    if (!isRange(avgRange)) throw new FormulaError(ERR.VALUE);
    let total = 0;
    let n = 0;
    const rows = range.rows;
    for (let i = 0; i < rows.length; i++) {
      for (let j = 0; j < rows[i].length; j++) {
        if (!match(rows[i][j])) continue;
        const v = avgRange.rows[i] && avgRange.rows[i][j];
        if (isErrVal(v)) throw new FormulaError(v.error);
        if (typeof v === 'number') {
          total += v;
          n++;
        }
      }
    }
    if (!n) throw new FormulaError(ERR.DIV0);
    return total / n;
  },
  ROUNDUP: (args) => {
    const x = toNum(scalarOf(args[0]));
    const d = args.length > 1 ? Math.trunc(toNum(scalarOf(args[1]))) : 0;
    const f = Math.pow(10, d);
    const r = (x < 0 ? -1 : 1) * Math.ceil(Math.abs(x) * f - 1e-9) / f;
    return r;
  },
  ROUNDDOWN: (args) => {
    const x = toNum(scalarOf(args[0]));
    const d = args.length > 1 ? Math.trunc(toNum(scalarOf(args[1]))) : 0;
    const f = Math.pow(10, d);
    return ((x < 0 ? -1 : 1) * Math.floor(Math.abs(x) * f + 1e-9)) / f;
  },
  TRUNC: (args) => {
    const x = toNum(scalarOf(args[0]));
    const d = args.length > 1 ? Math.trunc(toNum(scalarOf(args[1]))) : 0;
    const f = Math.pow(10, d);
    return Math.trunc(x * f) / f;
  },
  SIGN: (args) => Math.sign(toNum(scalarOf(args[0]))),
  EVEN: (args) => {
    const x = toNum(scalarOf(args[0]));
    const s = x < 0 ? -1 : 1;
    const a = Math.abs(x);
    const r = Math.ceil(a / 2 - 1e-12) * 2;
    return s * r;
  },
  ODD: (args) => {
    const x = toNum(scalarOf(args[0]));
    const s = x < 0 ? -1 : 1;
    const a = Math.abs(x);
    if (a === 0) return 1;
    let r = Math.ceil(a);
    if (r % 2 === 0) r += 1;
    return s * r;
  },
  CEILING: (args) => {
    const x = toNum(scalarOf(args[0]));
    const sig = args.length > 1 ? toNum(scalarOf(args[1])) : 1;
    if (sig === 0) return 0;
    if (x > 0 && sig < 0) throw new FormulaError(ERR.NUM);
    return Math.ceil(x / sig - 1e-12) * sig;
  },
  FLOOR: (args) => {
    const x = toNum(scalarOf(args[0]));
    const sig = args.length > 1 ? toNum(scalarOf(args[1])) : 1;
    if (sig === 0) throw new FormulaError(ERR.DIV0);
    if (x > 0 && sig < 0) throw new FormulaError(ERR.NUM);
    return Math.floor(x / sig + 1e-12) * sig;
  },
  MROUND: (args) => {
    const x = toNum(scalarOf(args[0]));
    const m = toNum(scalarOf(args[1]));
    if (m === 0) return 0;
    if (x * m < 0) throw new FormulaError(ERR.NUM);
    return Math.round(x / m) * m;
  },
  QUOTIENT: (args) => {
    const a = toNum(scalarOf(args[0]));
    const b = toNum(scalarOf(args[1]));
    if (b === 0) throw new FormulaError(ERR.DIV0);
    return Math.trunc(a / b);
  },
  GCD: (args) => {
    const n = collectNumbers(args).map((x) => Math.abs(Math.trunc(x)));
    const gcd2 = (a, b) => {
      while (b) [a, b] = [b, a % b];
      return a;
    };
    return n.length ? n.reduce(gcd2) : 0;
  },
  LCM: (args) => {
    const n = collectNumbers(args).map((x) => Math.abs(Math.trunc(x)));
    if (!n.length) return 0;
    const gcd2 = (a, b) => {
      while (b) [a, b] = [b, a % b];
      return a;
    };
    return n.reduce((a, b) => (a === 0 || b === 0 ? 0 : (a / gcd2(a, b)) * b));
  },
  FACT: (args) => {
    const x = Math.trunc(num(args[0]));
    if (x < 0 || x > 170) throw new FormulaError(ERR.NUM);
    let r = 1;
    for (let i = 2; i <= x; i++) r *= i;
    return r;
  },
  COMBIN: (args) => {
    const n = Math.trunc(num(args[0]));
    const k = Math.trunc(num(args[1]));
    if (n < 0 || k < 0 || k > n) throw new FormulaError(ERR.NUM);
    const m = Math.min(k, n - k);
    let r = 1;
    for (let i = 1; i <= m; i++) r = (r * (n - m + i)) / i;
    return Math.round(r);
  },
  PERMUT: (args) => {
    const n = Math.trunc(num(args[0]));
    const k = Math.trunc(num(args[1]));
    if (n < 0 || k < 0 || k > n) throw new FormulaError(ERR.NUM);
    let r = 1;
    for (let i = 0; i < k; i++) r *= n - i;
    return r;
  },
  PI: () => Math.PI,
  SIN: (args) => Math.sin(num(args[0])),
  COS: (args) => Math.cos(num(args[0])),
  TAN: (args) => Math.tan(num(args[0])),
  ASIN: (args) => {
    const x = num(args[0]);
    if (x < -1 || x > 1) throw new FormulaError(ERR.NUM);
    return Math.asin(x);
  },
  ACOS: (args) => {
    const x = num(args[0]);
    if (x < -1 || x > 1) throw new FormulaError(ERR.NUM);
    return Math.acos(x);
  },
  ATAN: (args) => Math.atan(num(args[0])),
  ATAN2: (args) => {
    const x = num(args[0]);
    const y = num(args[1]);
    if (x === 0 && y === 0) throw new FormulaError(ERR.DIV0);
    return Math.atan2(y, x);
  },
  DEGREES: (args) => (num(args[0]) * 180) / Math.PI,
  RADIANS: (args) => (num(args[0]) * Math.PI) / 180,
  LN: (args) => {
    const x = num(args[0]);
    if (x <= 0) throw new FormulaError(ERR.NUM);
    return Math.log(x);
  },
  LOG: (args) => {
    const x = num(args[0]);
    const b = args.length > 1 ? num(args[1]) : 10;
    if (x <= 0 || b <= 0 || b === 1) throw new FormulaError(ERR.NUM);
    return Math.log(x) / Math.log(b);
  },
  LOG10: (args) => {
    const x = num(args[0]);
    if (x <= 0) throw new FormulaError(ERR.NUM);
    return Math.log10(x);
  },
  EXP: (args) => Math.exp(num(args[0])),
  RAND: () => Math.random(),
  RANDBETWEEN: (args) => {
    const lo = Math.ceil(num(args[0]));
    const hi = Math.floor(num(args[1]));
    if (lo > hi) throw new FormulaError(ERR.NUM);
    return lo + Math.floor(Math.random() * (hi - lo + 1));
  },

  // ===== 统计 =====
  MEDIAN: (args) => {
    const n = collectNumbers(args).sort((a, b) => a - b);
    if (!n.length) throw new FormulaError(ERR.NUM);
    const mid = n.length >> 1;
    return n.length % 2 ? n[mid] : (n[mid - 1] + n[mid]) / 2;
  },
  MODE: (args) => {
    const n = collectNumbers(args);
    const count = new Map();
    let best = null;
    let bestN = 1;
    for (const x of n) {
      const c = (count.get(x) || 0) + 1;
      count.set(x, c);
      if (c > bestN) {
        bestN = c;
        best = x;
      }
    }
    if (best === null) throw new FormulaError(ERR.NA);
    return best;
  },
  STDEV: (args) => Math.sqrt(variance(collectNumbers(args), true)),
  STDEVP: (args) => Math.sqrt(variance(collectNumbers(args), false)),
  'STDEV.S': (args) => Math.sqrt(variance(collectNumbers(args), true)),
  'STDEV.P': (args) => Math.sqrt(variance(collectNumbers(args), false)),
  VAR: (args) => variance(collectNumbers(args), true),
  VARP: (args) => variance(collectNumbers(args), false),
  'VAR.S': (args) => variance(collectNumbers(args), true),
  'VAR.P': (args) => variance(collectNumbers(args), false),
  LARGE: (args) => {
    const n = collectNumbers([args[0]]).sort((a, b) => b - a);
    const k = Math.trunc(num(args[1]));
    if (k < 1 || k > n.length) throw new FormulaError(ERR.NUM);
    return n[k - 1];
  },
  SMALL: (args) => {
    const n = collectNumbers([args[0]]).sort((a, b) => a - b);
    const k = Math.trunc(num(args[1]));
    if (k < 1 || k > n.length) throw new FormulaError(ERR.NUM);
    return n[k - 1];
  },
  RANK: (args) => {
    const x = num(args[0]);
    const n = collectNumbers([args[1]]);
    const order = args.length > 2 ? num(args[2]) : 0;
    if (!n.includes(x)) throw new FormulaError(ERR.NA);
    const better = order === 0 ? n.filter((v) => v > x).length : n.filter((v) => v < x).length;
    return better + 1;
  },
  PERCENTILE: (args) => percentile(collectNumbers([args[0]]), num(args[1])),
  QUARTILE: (args) => {
    const q = Math.trunc(num(args[1]));
    if (q < 0 || q > 4) throw new FormulaError(ERR.NUM);
    return percentile(collectNumbers([args[0]]), q / 4);
  },
  AVEDEV: (args) => {
    const n = collectNumbers(args);
    if (!n.length) throw new FormulaError(ERR.NUM);
    const mean = n.reduce((a, b) => a + b, 0) / n.length;
    return n.reduce((a, b) => a + Math.abs(b - mean), 0) / n.length;
  },
  GEOMEAN: (args) => {
    const n = collectNumbers(args);
    if (!n.length) throw new FormulaError(ERR.NUM);
    if (n.some((x) => x <= 0)) throw new FormulaError(ERR.NUM);
    return Math.exp(n.reduce((a, b) => a + Math.log(b), 0) / n.length);
  },
  HARMEAN: (args) => {
    const n = collectNumbers(args);
    if (!n.length) throw new FormulaError(ERR.NUM);
    if (n.some((x) => x <= 0)) throw new FormulaError(ERR.NUM);
    return n.length / n.reduce((a, b) => a + 1 / b, 0);
  },
  COUNTBLANK: (args) => {
    let n = 0;
    for (const a of args) {
      if (isRange(a)) {
        for (const row of a.rows) for (const v of row) if (v === null || v === undefined || v === '') n++;
      } else if (a === null || a === undefined || a === '') n++;
    }
    return n;
  },
  DEVSQ: (args) => {
    const n = collectNumbers(args);
    if (!n.length) return 0;
    const mean = n.reduce((a, b) => a + b, 0) / n.length;
    return n.reduce((a, b) => a + (b - mean) * (b - mean), 0);
  },
  CORREL: (args) => {
    const { xs, ys } = pairedNumbers(args[0], args[1]);
    if (xs.length < 2) throw new FormulaError(ERR.DIV0);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < xs.length; i++) {
      sxy += (xs[i] - mx) * (ys[i] - my);
      sxx += (xs[i] - mx) ** 2;
      syy += (ys[i] - my) ** 2;
    }
    if (sxx === 0 || syy === 0) throw new FormulaError(ERR.DIV0);
    return sxy / Math.sqrt(sxx * syy);
  },
  RSQ: (args) => {
    const c = FUNCTIONS.CORREL(args);
    return c * c;
  },
  SLOPE: (args) => {
    const { xs, ys } = pairedNumbers(args[1], args[0]); // SLOPE(known_y, known_x)
    if (xs.length < 2) throw new FormulaError(ERR.DIV0);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let sxy = 0, sxx = 0;
    for (let i = 0; i < xs.length; i++) {
      sxy += (xs[i] - mx) * (ys[i] - my);
      sxx += (xs[i] - mx) ** 2;
    }
    if (sxx === 0) throw new FormulaError(ERR.DIV0);
    return sxy / sxx;
  },
  INTERCEPT: (args) => {
    const k = FUNCTIONS.SLOPE(args);
    const { xs, ys } = pairedNumbers(args[1], args[0]);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const my = ys.reduce((a, b) => a + b, 0) / ys.length;
    return my - k * mx;
  },
  FORECAST: (args) => {
    const x = num(args[0]);
    const k = FUNCTIONS.SLOPE([args[1], args[2]]);
    const b = FUNCTIONS.INTERCEPT([args[1], args[2]]);
    return b + k * x;
  },
  'FORECAST.LINEAR': (args) => FUNCTIONS.FORECAST(args),

  // ===== 文本 =====
  FIND: (args) => {
    const find = toText(scalarOf(args[0]));
    const within = toText(scalarOf(args[1]));
    const start = args.length > 2 ? Math.trunc(num(args[2])) : 1;
    if (start < 1 || start > within.length + 1) throw new FormulaError(ERR.VALUE);
    const pos = within.indexOf(find, start - 1);
    if (pos < 0) throw new FormulaError(ERR.VALUE);
    return pos + 1;
  },
  SEARCH: (args) => {
    const find = toText(scalarOf(args[0]));
    const within = toText(scalarOf(args[1]));
    const start = args.length > 2 ? Math.trunc(num(args[2])) : 1;
    if (start < 1 || start > within.length + 1) throw new FormulaError(ERR.VALUE);
    const sub = within.slice(start - 1);
    let pos;
    if (/[*?~]/.test(find)) {
      const m = searchRegex(find).exec(sub);
      pos = m ? m.index : -1;
    } else {
      pos = sub.toLowerCase().indexOf(find.toLowerCase());
    }
    if (pos < 0) throw new FormulaError(ERR.VALUE);
    return start + pos;
  },
  SUBSTITUTE: (args) => {
    const text = toText(scalarOf(args[0]));
    const oldText = toText(scalarOf(args[1]));
    const newText = toText(scalarOf(args[2]));
    if (oldText === '') return text;
    if (args.length < 4) return text.split(oldText).join(newText);
    const inst = Math.trunc(num(args[3]));
    if (inst < 1) throw new FormulaError(ERR.VALUE);
    let idx = -1;
    for (let k = 0; k < inst; k++) {
      idx = text.indexOf(oldText, idx + 1);
      if (idx < 0) return text;
    }
    return text.slice(0, idx) + newText + text.slice(idx + oldText.length);
  },
  REPLACE: (args) => {
    const text = toText(scalarOf(args[0]));
    const start = Math.trunc(num(args[1]));
    const n = Math.trunc(num(args[2]));
    const newText = toText(scalarOf(args[3]));
    if (start < 1 || n < 0) throw new FormulaError(ERR.VALUE);
    return text.slice(0, start - 1) + newText + text.slice(start - 1 + n);
  },
  REPT: (args) => {
    const text = toText(scalarOf(args[0]));
    const n = Math.trunc(num(args[1]));
    if (n < 0) throw new FormulaError(ERR.VALUE);
    const out = text.repeat(n);
    if (out.length > 32767) throw new FormulaError(ERR.VALUE);
    return out;
  },
  EXACT: (args) => toText(scalarOf(args[0])) === toText(scalarOf(args[1])),
  PROPER: (args) =>
    toText(scalarOf(args[0])).toLowerCase().replace(/(^|[^A-Za-z\u00C0-\u024F])([a-z\u00C0-\u024F])/g, (m, a, b) => a + b.toUpperCase()),
  CLEAN: (args) => toText(scalarOf(args[0])).replace(/[\u0000-\u001F]/g, ''),
  CHAR: (args) => {
    const n = Math.trunc(num(args[0]));
    if (n < 1 || n > 255) throw new FormulaError(ERR.VALUE);
    return String.fromCharCode(n);
  },
  CODE: (args) => {
    const t = toText(scalarOf(args[0]));
    if (!t) throw new FormulaError(ERR.VALUE);
    return t.charCodeAt(0);
  },
  UNICHAR: (args) => {
    const n = Math.trunc(num(args[0]));
    if (n < 1 || n > 0x10ffff) throw new FormulaError(ERR.VALUE);
    return String.fromCodePoint(n);
  },
  UNICODE: (args) => {
    const t = toText(scalarOf(args[0]));
    if (!t) throw new FormulaError(ERR.VALUE);
    return t.codePointAt(0);
  },
  VALUE: (args) => {
    const v = scalarOf(args[0]);
    check(v);
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') throw new FormulaError(ERR.VALUE);
    if (v === null || v === undefined) return 0;
    let t = String(v).trim().replace(/[,\s]/g, '').replace(/^[¥$￥€£]/, '');
    let pct = false;
    if (t.endsWith('%')) {
      pct = true;
      t = t.slice(0, -1);
    }
    if (t === '' || !Number.isFinite(Number(t))) throw new FormulaError(ERR.VALUE);
    return pct ? Number(t) / 100 : Number(t);
  },
  NUMBERVALUE: (args) => {
    const text = toText(scalarOf(args[0]));
    const dec = args.length > 1 && scalarOf(args[1]) !== null && scalarOf(args[1]) !== '' ? toText(scalarOf(args[1])) : '.';
    const grp = args.length > 2 && scalarOf(args[2]) !== null && scalarOf(args[2]) !== '' ? toText(scalarOf(args[2])) : ',';
    let t = text.trim().replace(/\s/g, '');
    if (grp) t = t.split(grp).join('');
    if (dec !== '.') t = t.replace(dec, '.');
    let pct = 0;
    while (t.endsWith('%')) {
      pct++;
      t = t.slice(0, -1);
    }
    if (t === '' || !Number.isFinite(Number(t))) throw new FormulaError(ERR.VALUE);
    return Number(t) / Math.pow(100, pct);
  },
  T: (args) => {
    const v = scalarOf(args[0]);
    check(v);
    return typeof v === 'string' ? v : '';
  },
  TEXTJOIN: (args) => {
    if (args.length < 3) throw new FormulaError(ERR.VALUE);
    const delim = toText(scalarOf(args[0]));
    const ignore = toBool(scalarOf(args[1]));
    const parts = [];
    for (const a of args.slice(2)) {
      if (isRange(a)) {
        for (const row of a.rows) for (const v of row) {
          if (isErrVal(v)) throw new FormulaError(v.error);
          if (ignore && (v === null || v === undefined || v === '')) continue;
          parts.push(toText(v));
        }
      } else {
        check(a);
        if (ignore && (a === null || a === undefined || a === '')) continue;
        parts.push(toText(a));
      }
    }
    return parts.join(delim);
  },
  FIXED: (args) => {
    const x = num(args[0]);
    const d = args.length > 1 ? Math.trunc(num(args[1])) : 2;
    const noCommas = args.length > 2 ? toBool(scalarOf(args[2])) : false;
    const neg = x < 0 && roundTo(x, d) !== 0;
    const s = Math.abs(roundTo(x, d)).toFixed(Math.max(0, d));
    const [ip, fp] = s.split('.');
    const body = (noCommas ? ip : ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',')) + (fp ? '.' + fp : '');
    return (neg ? '-' : '') + body;
  },

  // ===== 日期与时间 =====
  DATE: (args) => {
    const y = Math.trunc(num(args[0]));
    const m = Math.trunc(num(args[1]));
    const d = Math.trunc(num(args[2]));
    if (y < 0 || y > 9999) throw new FormulaError(ERR.NUM);
    const yy = y < 1900 ? 1900 + y : y; // 与 Excel 一致：0–1899 视为 1900–3799 年
    const serial = dateToSerial(yy, m, d);
    if (serial < 0) throw new FormulaError(ERR.NUM);
    return serial;
  },
  TIME: (args) => {
    const h = Math.trunc(num(args[0]));
    const mi = Math.trunc(num(args[1]));
    const s = Math.trunc(num(args[2]));
    let total = h * 3600 + mi * 60 + s;
    if (total < 0) throw new FormulaError(ERR.NUM);
    total %= 86400;
    return total / 86400;
  },
  YEAR: (args) => serialToParts(toSerial(args[0])).y,
  MONTH: (args) => serialToParts(toSerial(args[0])).m,
  DAY: (args) => serialToParts(toSerial(args[0])).d,
  HOUR: (args) => serialToParts(toSerial(args[0])).h,
  MINUTE: (args) => serialToParts(toSerial(args[0])).mi,
  SECOND: (args) => serialToParts(toSerial(args[0])).s,
  WEEKDAY: (args) => {
    const p = serialToParts(toSerial(args[0]));
    const type = args.length > 1 ? Math.trunc(num(args[1])) : 1;
    if (type === 1) return p.dow + 1;
    if (type === 2) return p.dow === 0 ? 7 : p.dow;
    if (type === 3) return p.dow === 0 ? 6 : p.dow - 1;
    if (type >= 11 && type <= 17) {
      const start = type - 11; // 11 = 周一，… 17 = 周日
      return ((p.dow - start + 7) % 7) + 1;
    }
    throw new FormulaError(ERR.NUM);
  },
  WEEKNUM: (args) => {
    const p = serialToParts(toSerial(args[0]));
    const type = args.length > 1 ? Math.trunc(num(args[1])) : 1;
    const serial = Math.floor(toSerial(args[0]));
    const jan1 = dateToSerial(p.y, 1, 1);
    const dowJan1 = serialToParts(jan1).dow;
    let offset;
    if (type === 1) offset = dowJan1; // 周日为一周开始
    else if (type === 2) offset = (dowJan1 + 6) % 7; // 周一为一周开始
    else if (type === 21) {
      // ISO 周：所在周的周四决定年份
      const dow = p.dow === 0 ? 7 : p.dow;
      const thursday = serial + (4 - dow);
      const ty = serialToParts(thursday).y;
      return Math.floor((thursday - dateToSerial(ty, 1, 1)) / 7) + 1;
    } else throw new FormulaError(ERR.NUM);
    return Math.floor((serial - jan1 + offset) / 7) + 1;
  },
  EDATE: (args) => {
    const serial = toSerial(args[0]);
    const months = Math.trunc(num(args[1]));
    const p = serialToParts(Math.floor(serial));
    const total = p.y * 12 + (p.m - 1) + months;
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
    return dateToSerial(ny, nm, Math.min(p.d, lastDay)) + (serial - Math.floor(serial));
  },
  EOMONTH: (args) => {
    const serial = toSerial(args[0]);
    const months = Math.trunc(num(args[1]));
    const p = serialToParts(Math.floor(serial));
    const total = p.y * 12 + (p.m - 1) + months;
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
    return dateToSerial(ny, nm, lastDay);
  },
  DAYS: (args) => Math.floor(toSerial(args[0])) - Math.floor(toSerial(args[1])),
  DAYS360: (args) => {
    const method = args.length > 2 ? toBool(scalarOf(args[2])) : false;
    const a = serialToParts(Math.floor(toSerial(args[0])));
    const b = serialToParts(Math.floor(toSerial(args[1])));
    let d1 = a.d;
    let d2 = b.d;
    if (method) {
      d1 = Math.min(d1, 30);
      d2 = Math.min(d2, 30);
    } else {
      if (d1 === 31) d1 = 30;
      if (d2 === 31 && d1 >= 30) d2 = 30;
    }
    return (b.y - a.y) * 360 + (b.m - a.m) * 30 + (d2 - d1);
  },
  DATEDIF: (args) => {
    const s0 = Math.floor(toSerial(args[0]));
    const s1 = Math.floor(toSerial(args[1]));
    const unit = toText(scalarOf(args[2])).toUpperCase();
    if (s0 > s1) throw new FormulaError(ERR.NUM);
    const a = serialToParts(s0);
    const b = serialToParts(s1);
    if (unit === 'D') return s1 - s0;
    let months = (b.y - a.y) * 12 + (b.m - a.m);
    if (b.d < a.d) months--;
    if (unit === 'M') return months;
    if (unit === 'Y') return Math.floor(months / 12);
    if (unit === 'YM') return months % 12;
    if (unit === 'YD') {
      const t = dateToSerial(b.y - (b.m < a.m || (b.m === a.m && b.d < a.d) ? 1 : 0), a.m, a.d);
      return s1 - t;
    }
    if (unit === 'MD') {
      if (b.d >= a.d) return b.d - a.d;
      const prevMonthDays = new Date(Date.UTC(b.y, b.m - 1, 0)).getUTCDate();
      return prevMonthDays - a.d + b.d;
    }
    throw new FormulaError(ERR.NUM);
  },
  DATEVALUE: (args) => Math.floor(toSerial(args[0])),
  TIMEVALUE: (args) => toSerial(args[0]) % 1,
  NETWORKDAYS: (args) => {
    let s0 = Math.floor(toSerial(args[0]));
    let s1 = Math.floor(toSerial(args[1]));
    const holidays = new Set();
    if (args.length > 2) {
      for (const v of flatten([args[2]])) {
        if (isErrVal(v)) throw new FormulaError(v.error);
        if (v === null || v === undefined || v === '') continue;
        holidays.add(Math.floor(toSerial(v)));
      }
    }
    const sign = s0 <= s1 ? 1 : -1;
    if (s0 > s1) [s0, s1] = [s1, s0];
    let n = 0;
    for (let d = s0; d <= s1; d++) {
      const dow = serialToParts(d).dow;
      if (dow !== 0 && dow !== 6 && !holidays.has(d)) n++;
    }
    return sign * n;
  },
  WORKDAY: (args) => {
    let d = Math.floor(toSerial(args[0]));
    let days = Math.trunc(num(args[1]));
    const holidays = new Set();
    if (args.length > 2) {
      for (const v of flatten([args[2]])) {
        if (isErrVal(v)) throw new FormulaError(v.error);
        if (v === null || v === undefined || v === '') continue;
        holidays.add(Math.floor(toSerial(v)));
      }
    }
    const step = days >= 0 ? 1 : -1;
    days = Math.abs(days);
    while (days > 0) {
      d += step;
      const dow = serialToParts(d).dow;
      if (dow !== 0 && dow !== 6 && !holidays.has(d)) days--;
    }
    return d;
  },

  // ===== 查找与引用 =====
  HLOOKUP: (args) => {
    const lookup = scalarOf(args[0]);
    check(lookup);
    const range = args[1];
    if (!isRange(range)) throw new FormulaError(ERR.VALUE);
    const rowIdx = Math.trunc(num(args[2]));
    const approx = args.length > 3 ? toBool(scalarOf(args[3])) : true;
    const rows = range.rows;
    if (rowIdx < 1 || rowIdx > rows.length) throw new FormulaError(ERR.REF);
    const first = rows[0];
    const eq = (a) => {
      if (isErrVal(a)) return false;
      if (typeof lookup === 'string' && typeof a === 'string') {
        if (/[*?]/.test(lookup)) return wildcardToRe(lookup).test(a);
        return a.toLowerCase() === lookup.toLowerCase();
      }
      return a === lookup;
    };
    if (!approx) {
      for (let j = 0; j < first.length; j++) if (eq(first[j])) return check(rows[rowIdx - 1][j]) ?? null;
      throw new FormulaError(ERR.NA);
    }
    let best = -1;
    for (let j = 0; j < first.length; j++) {
      const v = first[j];
      if (isErrVal(v) || v === null || v === undefined) continue;
      if (typeRank(v) !== typeRank(lookup)) continue;
      if (compare(v, lookup) <= 0) best = j;
      else break;
    }
    if (best < 0) throw new FormulaError(ERR.NA);
    return check(rows[rowIdx - 1][best]) ?? null;
  },
  LOOKUP: (args) => {
    const lookup = scalarOf(args[0]);
    check(lookup);
    const findIn = (vec, res) => {
      let best = -1;
      for (let i = 0; i < vec.length; i++) {
        const v = vec[i];
        if (isErrVal(v)) throw new FormulaError(v.error);
        if (v === null || v === undefined) continue;
        if (typeRank(v) !== typeRank(lookup)) continue;
        if (compare(v, lookup) <= 0) best = i;
        else break;
      }
      if (best < 0) throw new FormulaError(ERR.NA);
      const v = res ? res[best] : vec[best];
      if (isErrVal(v)) throw new FormulaError(v.error);
      return v === null || v === undefined ? null : v;
    };
    if (args.length >= 3) {
      const vec = args[1];
      const res = args[2];
      if (!isRange(vec) || !isRange(res)) throw new FormulaError(ERR.VALUE);
      return findIn(vec.rows.flat(), res.rows.flat());
    }
    const range = args[1];
    if (!isRange(range)) throw new FormulaError(ERR.VALUE);
    const h = range.rows.length;
    const w = range.rows[0].length;
    if (w > h) return findIn(range.rows[0], h > 1 ? range.rows[h - 1] : null);
    const firstCol = range.rows.map((r) => r[0]);
    const lastCol = range.rows.map((r) => r[w - 1]);
    return findIn(firstCol, w > 1 ? lastCol : null);
  },
  ADDRESS: (args) => {
    const row = Math.trunc(num(args[0]));
    const col = Math.trunc(num(args[1]));
    const absNum = args.length > 2 ? Math.trunc(num(args[2])) : 1;
    const a1 = args.length > 3 ? toBool(scalarOf(args[3])) : true;
    const sheetText = args.length > 4 ? toText(scalarOf(args[4])) : '';
    if (row < 1 || col < 1 || row > 1048576 || col > 16384) throw new FormulaError(ERR.VALUE);
    const absRow = absNum === 1 || absNum === 2;
    const absCol = absNum === 1 || absNum === 3;
    let addr;
    if (a1) {
      let cn = '';
      let c = col;
      while (c > 0) {
        const r = (c - 1) % 26;
        cn = String.fromCharCode(65 + r) + cn;
        c = Math.floor((c - 1) / 26);
      }
      addr = (absCol ? '$' : '') + cn + (absRow ? '$' : '') + row;
    } else {
      // R1C1：R1C1 / R[1]C[1]
      addr = (absRow ? `R${row}` : `R[${row}]`) + (absCol ? `C${col}` : `C[${col}]`);
    }
    if (sheetText) {
      const simple = /^[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_.\u0080-\uFFFF]*$/.test(sheetText) && !/^(?:[A-Za-z]{1,3}\d+|TRUE|FALSE)$/i.test(sheetText);
      addr = (simple ? sheetText : `'${sheetText.replace(/'/g, "''")}'`) + '!' + addr;
    }
    return addr;
  },
  HYPERLINK: (args) => {
    if (!args.length) throw new FormulaError(ERR.VALUE);
    const link = toText(scalarOf(args[0]));
    if (args.length > 1) {
      const f = scalarOf(args[1]);
      check(f);
      return f === null || f === undefined ? '' : typeof f === 'number' ? f : toText(f);
    }
    return link;
  },

  // ===== 逻辑 =====
  TRUE: () => true,
  FALSE: () => false,
  XOR: (args) => {
    const vals = flatten(args).filter((v) => typeof v === 'boolean' || typeof v === 'number');
    if (!vals.length) throw new FormulaError(ERR.VALUE);
    return vals.filter((v) => toBool(v)).length % 2 === 1;
  },

  // ===== 信息 =====
  ISBLANK: (args) => {
    const v = args[0];
    return v === null || v === undefined;
  },
  ISNUMBER: (args) => {
    const v = args[0];
    return typeof v === 'number';
  },
  ISTEXT: (args) => typeof args[0] === 'string',
  ISNONTEXT: (args) => typeof args[0] !== 'string',
  ISLOGICAL: (args) => typeof args[0] === 'boolean',
  ISEVEN: (args) => Math.trunc(num(args[0])) % 2 === 0,
  ISODD: (args) => Math.abs(Math.trunc(num(args[0])) % 2) === 1,
  N: (args) => {
    const v = scalarOf(args[0]);
    if (isErrVal(v)) throw new FormulaError(v.error);
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'string') {
      try {
        return toSerial(v);
      } catch {
        return 0;
      }
    }
    return 0;
  },
  NA: () => errVal(ERR.NA),
  TYPE: (args) => {
    const v = args[0];
    if (isErrVal(v)) return 16;
    if (isRange(v)) return 64;
    if (typeof v === 'number' || (v === null || v === undefined)) return 1;
    if (typeof v === 'string') return 2;
    if (typeof v === 'boolean') return 4;
    return 1;
  },
  'ERROR.TYPE': (args) => {
    const v = args[0];
    if (!isErrVal(v)) throw new FormulaError(ERR.NA);
    const map = { '#NULL!': 1, '#DIV/0!': 2, '#VALUE!': 3, '#REF!': 4, '#NAME?': 5, '#NUM!': 6, '#N/A': 7, '#CIRC!': 8 };
    return map[v.error] ?? errVal(ERR.NA);
  },

  // ===== 财务 =====
  PV: (args) => {
    const r = num(args[0]);
    const n = num(args[1]);
    const pmt = num(args[2]);
    const fv = args.length > 3 ? num(args[3]) : 0;
    const type = args.length > 4 ? (num(args[4]) !== 0 ? 1 : 0) : 0;
    if (r === 0) return -(fv + pmt * n);
    const p = Math.pow(1 + r, n);
    return -(fv + pmt * (1 + r * type) * ((p - 1) / r)) / p;
  },
  FV: (args) => {
    const r = num(args[0]);
    const n = num(args[1]);
    const pmt = num(args[2]);
    const pv = args.length > 3 ? num(args[3]) : 0;
    const type = args.length > 4 ? (num(args[4]) !== 0 ? 1 : 0) : 0;
    if (r === 0) return -(pv + pmt * n);
    const p = Math.pow(1 + r, n);
    return -(pv * p + pmt * (1 + r * type) * ((p - 1) / r));
  },
  PMT: (args) => {
    const r = num(args[0]);
    const n = num(args[1]);
    const pv = num(args[2]);
    const fv = args.length > 3 ? num(args[3]) : 0;
    const type = args.length > 4 ? (num(args[4]) !== 0 ? 1 : 0) : 0;
    return finPmt(r, n, pv, fv, type);
  },
  NPER: (args) => {
    const r = num(args[0]);
    const pmt = num(args[1]);
    const pv = num(args[2]);
    const fv = args.length > 3 ? num(args[3]) : 0;
    const type = args.length > 4 ? (num(args[4]) !== 0 ? 1 : 0) : 0;
    if (r === 0) {
      if (pmt === 0) throw new FormulaError(ERR.DIV0);
      return -(pv + fv) / pmt;
    }
    const nume = pmt * (1 + r * type) - fv * r;
    const den = pv * r + pmt * (1 + r * type);
    if (den === 0 || nume / den <= 0) throw new FormulaError(ERR.NUM);
    return Math.log(nume / den) / Math.log(1 + r);
  },
  IPMT: (args) => {
    const r = num(args[0]);
    const per = Math.trunc(num(args[1]));
    const n = num(args[2]);
    const pv = num(args[3]);
    const fv = args.length > 4 ? num(args[4]) : 0;
    const type = args.length > 5 ? (num(args[5]) !== 0 ? 1 : 0) : 0;
    if (per < 1 || per > n) throw new FormulaError(ERR.NUM);
    const pmt = finPmt(r, n, pv, fv, type);
    if (type === 1 && per === 1) return 0;
    if (r === 0) return 0;
    const p = Math.pow(1 + r, per - 1);
    const bal = pv * p + pmt * (1 + r * type) * ((p - 1) / r);
    return -bal * r;
  },
  PPMT: (args) => {
    const pmt = FUNCTIONS.PMT([args[0], args[2], args[3], args[4] ?? 0, args[5] ?? 0]);
    return pmt - FUNCTIONS.IPMT(args);
  },
  NPV: (args) => {
    const r = num(args[0]);
    if (r === -1) throw new FormulaError(ERR.DIV0);
    const vals = [];
    for (const a of args.slice(1)) {
      if (isRange(a)) {
        for (const row of a.rows) for (const v of row) {
          if (isErrVal(v)) throw new FormulaError(v.error);
          if (typeof v === 'number') vals.push(v);
        }
      } else {
        check(a);
        if (typeof a === 'number' || typeof a === 'boolean') vals.push(toNum(a));
        else if (typeof a === 'string' && a.trim() !== '') {
          if (!Number.isFinite(Number(a))) throw new FormulaError(ERR.VALUE);
          vals.push(Number(a));
        }
      }
    }
    let total = 0;
    for (let i = 0; i < vals.length; i++) total += vals[i] / Math.pow(1 + r, i + 1);
    return total;
  },
  IRR: (args) => {
    const vals = [];
    for (const v of flatten([args[0]])) {
      if (isErrVal(v)) throw new FormulaError(v.error);
      if (typeof v === 'number') vals.push(v);
    }
    if (vals.length < 2 || !vals.some((v) => v > 0) || !vals.some((v) => v < 0)) throw new FormulaError(ERR.NUM);
    let r = args.length > 1 ? num(args[1]) : 0.1;
    for (let iter = 0; iter < 100; iter++) {
      let f = 0;
      let df = 0;
      for (let i = 0; i < vals.length; i++) {
        const p = Math.pow(1 + r, i);
        f += vals[i] / p;
        if (i > 0) df -= (i * vals[i]) / Math.pow(1 + r, i + 1);
      }
      if (Math.abs(f) < 1e-9) return r;
      if (df === 0) break;
      const next = r - f / df;
      if (!Number.isFinite(next)) break;
      if (Math.abs(next - r) < 1e-9) return next;
      r = next;
    }
    throw new FormulaError(ERR.NUM);
  },
  SLN: (args) => {
    const life = num(args[2]);
    if (life === 0) throw new FormulaError(ERR.DIV0);
    return (num(args[0]) - num(args[1])) / life;
  },
  SYD: (args) => {
    const cost = num(args[0]);
    const salv = num(args[1]);
    const life = num(args[2]);
    const per = num(args[3]);
    if (life <= 0 || per < 1 || per > life) throw new FormulaError(ERR.NUM);
    return ((cost - salv) * (life - per + 1) * 2) / (life * (life + 1));
  },
  DB: (args) => {
    const cost = num(args[0]);
    const salv = num(args[1]);
    const life = num(args[2]);
    const period = Math.trunc(num(args[3]));
    const month = args.length > 4 ? Math.trunc(num(args[4])) : 12;
    if (cost < 0 || salv < 0 || life <= 0 || period < 1 || month < 1 || month > 12) throw new FormulaError(ERR.NUM);
    if (cost === 0) return 0;
    const rate = roundTo(1 - Math.pow(salv / cost, 1 / life), 3);
    let total = 0;
    let dep = 0;
    const maxPer = month === 12 ? life : life + 1;
    if (period > maxPer) throw new FormulaError(ERR.NUM);
    for (let p = 1; p <= period; p++) {
      if (p === 1) dep = (cost * rate * month) / 12;
      else if (p === life + 1) dep = ((cost - total) * rate * (12 - month)) / 12;
      else dep = (cost - total) * rate;
      total += dep;
    }
    return dep;
  },
  EFFECT: (args) => {
    const nom = num(args[0]);
    const n = Math.trunc(num(args[1]));
    if (nom <= 0 || n < 1) throw new FormulaError(ERR.NUM);
    return Math.pow(1 + nom / n, n) - 1;
  },
  NOMINAL: (args) => {
    const eff = num(args[0]);
    const n = Math.trunc(num(args[1]));
    if (eff <= 0 || n < 1) throw new FormulaError(ERR.NUM);
    return n * (Math.pow(1 + eff, 1 / n) - 1);
  },
  RATE: (args) => {
    const n = num(args[0]);
    const pmt = num(args[1]);
    const pv = num(args[2]);
    const fv = args.length > 3 ? num(args[3], 0) : 0;
    const type = args.length > 4 ? (num(args[4], 0) !== 0 ? 1 : 0) : 0;
    let r = args.length > 5 ? num(args[5], 0.1) : 0.1;
    const f = (x) => {
      if (Math.abs(x) < 1e-10) return pv + pmt * n + fv;
      const p = Math.pow(1 + x, n);
      return pv * p + pmt * (1 + x * type) * ((p - 1) / x) + fv;
    };
    for (let iter = 0; iter < 100; iter++) {
      const y = f(r);
      if (Math.abs(y) < 1e-9) return r;
      const h = 1e-7;
      const dy = (f(r + h) - f(r - h)) / (2 * h);
      if (dy === 0 || !Number.isFinite(dy)) break;
      const next = r - y / dy;
      if (!Number.isFinite(next)) break;
      if (Math.abs(next - r) < 1e-9) return next;
      r = next;
    }
    throw new FormulaError(ERR.NUM);
  },

  // ===== 工程 / 进制 =====
  DEC2BIN: (args) => {
    const n = Math.trunc(num(args[0]));
    const places = args.length > 1 ? Math.trunc(num(args[1])) : 0;
    if (n < -512 || n > 511) throw new FormulaError(ERR.NUM);
    let s = n < 0 ? (n + 1024).toString(2) : n.toString(2);
    if (n >= 0 && places > 0) {
      if (places < s.length || places > 10) throw new FormulaError(ERR.NUM);
      s = s.padStart(places, '0');
    }
    return s;
  },
  BIN2DEC: (args) => {
    const s = toText(scalarOf(args[0])).trim();
    if (!/^[01]{1,10}$/.test(s)) throw new FormulaError(ERR.NUM);
    const n = parseInt(s, 2);
    return s.length === 10 && s[0] === '1' ? n - 1024 : n;
  },
  DEC2HEX: (args) => {
    const n = Math.trunc(num(args[0]));
    const places = args.length > 1 ? Math.trunc(num(args[1])) : 0;
    if (n < -549755813888 || n > 549755813887) throw new FormulaError(ERR.NUM);
    let s = n < 0 ? (n + Math.pow(2, 40)).toString(16).toUpperCase() : n.toString(16).toUpperCase();
    if (n >= 0 && places > 0) {
      if (places < s.length || places > 10) throw new FormulaError(ERR.NUM);
      s = s.padStart(places, '0');
    }
    return s;
  },
  HEX2DEC: (args) => {
    const s = toText(scalarOf(args[0])).trim();
    if (!/^[0-9A-Fa-f]{1,10}$/.test(s)) throw new FormulaError(ERR.NUM);
    const n = parseInt(s, 16);
    return s.length === 10 && n >= 0x8000000000 ? n - Math.pow(2, 40) : n;
  },
  DEC2OCT: (args) => {
    const n = Math.trunc(num(args[0]));
    const places = args.length > 1 ? Math.trunc(num(args[1])) : 0;
    if (n < -536870912 || n > 536870911) throw new FormulaError(ERR.NUM);
    let s = n < 0 ? (n + 1073741824).toString(8) : n.toString(8);
    if (n >= 0 && places > 0) {
      if (places < s.length || places > 10) throw new FormulaError(ERR.NUM);
      s = s.padStart(places, '0');
    }
    return s;
  },
  OCT2DEC: (args) => {
    const s = toText(scalarOf(args[0])).trim();
    if (!/^[0-7]{1,10}$/.test(s)) throw new FormulaError(ERR.NUM);
    const n = parseInt(s, 8);
    return s.length === 10 && s[0] >= '4' ? n - 1073741824 : n;
  },
  BITAND: (args) => bitOp(args, (a, b) => a & b),
  BITOR: (args) => bitOp(args, (a, b) => a | b),
  BITXOR: (args) => bitOp(args, (a, b) => a ^ b),

  // ===== 其他与功能联动 =====
  SUBTOTAL: (args, ctx) => {
    if (args.length < 2) throw new FormulaError(ERR.VALUE);
    let code = Math.trunc(num(args[0]));
    if (code > 100) code -= 100;
    if (code < 1 || code > 11) throw new FormulaError(ERR.VALUE);
    const hidden = ctx && ctx.hiddenRows;
    const hasHidden = hidden && Object.keys(hidden).length > 0;
    const nums = [];
    const all = [];
    for (const a of args.slice(1)) {
      if (!isRange(a)) {
        const sv = scalarOf(a);
        check(sv);
        all.push(sv);
        if (typeof sv === 'number') nums.push(sv);
        else if (typeof sv === 'boolean') nums.push(sv ? 1 : 0);
        else if (typeof sv === 'string' && sv.trim() !== '' && Number.isFinite(Number(sv))) nums.push(Number(sv));
        continue;
      }
      for (let i = 0; i < a.rows.length; i++) {
        if (hasHidden && !a.__array && hidden[a.r1 + i]) continue;
        for (const v of a.rows[i]) {
          if (isErrVal(v)) throw new FormulaError(v.error);
          all.push(v);
          if (typeof v === 'number') nums.push(v);
        }
      }
    }
    switch (code) {
      case 1:
        if (!nums.length) throw new FormulaError(ERR.DIV0);
        return nums.reduce((a, b) => a + b, 0) / nums.length;
      case 2:
        return nums.length;
      case 3:
        return all.filter((v) => v !== null && v !== undefined && v !== '').length;
      case 4:
        return nums.length ? Math.max(...nums) : 0;
      case 5:
        return nums.length ? Math.min(...nums) : 0;
      case 6:
        return nums.length ? nums.reduce((a, b) => a * b, 1) : 0;
      case 7:
        return Math.sqrt(variance(nums, true));
      case 8:
        return Math.sqrt(variance(nums, false));
      case 9:
        return nums.reduce((a, b) => a + b, 0);
      case 10:
        return variance(nums, true);
      default:
        return variance(nums, false);
    }
  },

  // ===== 动态数组 =====
  TRANSPOSE: (args) => {
    const m = matrixOf(args[0]);
    const h = m.length, w = m[0].length;
    const out = [];
    for (let j = 0; j < w; j++) {
      const line = [];
      for (let i = 0; i < h; i++) line.push(m[i][j]);
      out.push(line);
    }
    return makeArray(out);
  },
  SEQUENCE: (args) => {
    const r = Math.trunc(num(args[0]));
    const c = args.length > 1 ? Math.trunc(num(args[1])) : 1;
    const start = args.length > 2 ? num(args[2]) : 1;
    const step = args.length > 3 ? num(args[3]) : 1;
    if (r < 1 || c < 1 || r * c > 100000) throw new FormulaError(ERR.VALUE);
    const out = [];
    let v = start;
    for (let i = 0; i < r; i++) {
      const line = [];
      for (let j = 0; j < c; j++) {
        line.push(v);
        v += step;
      }
      out.push(line);
    }
    return makeArray(out);
  },
  UNIQUE: (args) => {
    const m = matrixOf(args[0]);
    const byCol = args.length > 1 ? toBool(scalarOf(args[1])) : false;
    const once = args.length > 2 ? toBool(scalarOf(args[2])) : false;
    const vecs = byCol
      ? m[0].map((_, j) => m.map((row) => row[j]))
      : m.map((row) => row.slice());
    const keyOfVec = (v) =>
      v
        .map((x) => {
          if (isErrVal(x)) return 'e:' + x.error;
          if (x === null || x === undefined) return 'z:';
          if (typeof x === 'number') return 'n:' + x;
          if (typeof x === 'boolean') return 'b:' + x;
          return 's:' + x.toLowerCase();
        })
        .join('\u0001');
    const counts = new Map();
    for (const v of vecs) {
      const k = keyOfVec(v);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    const seen = new Set();
    const picked = [];
    for (const v of vecs) {
      const k = keyOfVec(v);
      if (seen.has(k)) continue;
      seen.add(k);
      if (once && counts.get(k) !== 1) continue;
      picked.push(v);
    }
    if (!picked.length) throw new FormulaError(ERR.CALC);
    if (byCol) {
      const h = picked[0].length;
      const out = [];
      for (let i = 0; i < h; i++) out.push(picked.map((v) => v[i]));
      return makeArray(out);
    }
    return makeArray(picked);
  },
  SORT: (args) => {
    const m = matrixOf(args[0]);
    const idx = args.length > 1 && scalarOf(args[1]) !== null && scalarOf(args[1]) !== '' ? Math.trunc(num(args[1])) : 1;
    const order = args.length > 2 && scalarOf(args[2]) !== null && scalarOf(args[2]) !== '' ? num(args[2]) : 1;
    const byCol = args.length > 3 ? toBool(scalarOf(args[3])) : false;
    if (order !== 1 && order !== -1) throw new FormulaError(ERR.VALUE);
    const h = m.length, w = m[0].length;
    const vecs = byCol
      ? m[0].map((_, j) => m.map((row) => row[j]))
      : m.map((row) => row.slice());
    if (idx < 1 || idx > (byCol ? h : w)) throw new FormulaError(ERR.VALUE);
    const keyAt = (v) => v[idx - 1];
    const sorted = vecs
      .map((v, i) => ({ v, i }))
      .sort((p, q) => {
        const a = keyAt(p.v);
        const b = keyAt(q.v);
        const ea = a === null || a === undefined || a === '';
        const eb = b === null || b === undefined || b === '';
        if (ea && eb) return p.i - q.i; // 空白始终排在最后
        if (ea) return 1;
        if (eb) return -1;
        if (isErrVal(a) || isErrVal(b)) return isErrVal(a) && isErrVal(b) ? 0 : isErrVal(a) ? -1 : 1;
        let cmp = 0;
        if (typeof a === 'number' && typeof b === 'number') cmp = a - b;
        else if (typeof a === 'string' && typeof b === 'string') cmp = a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
        else cmp = typeRank(a) - typeRank(b);
        return cmp !== 0 ? cmp * order : p.i - q.i;
      })
      .map((x) => x.v);
    if (byCol) {
      const out = [];
      for (let i = 0; i < h; i++) out.push(sorted.map((v) => v[i]));
      return makeArray(out);
    }
    return makeArray(sorted);
  },
  FILTER: (args) => {
    if (args.length < 2) throw new FormulaError(ERR.VALUE);
    const m = matrixOf(args[0]);
    const inc = matrixOf(args[1]);
    const h = m.length, w = m[0].length;
    const empty = () => {
      if (args.length > 2) {
        if (isRange(args[2])) return args[2];
        if (isErrVal(args[2])) throw new FormulaError(args[2].error);
        return args[2];
      }
      throw new FormulaError(ERR.CALC);
    };
    let out = [];
    if (inc.length === h && inc[0].length === 1) {
      // 列向量条件：按行筛选
      for (let i = 0; i < h; i++) if (truthy(inc[i][0])) out.push(m[i].slice());
    } else if (inc.length === 1 && inc[0].length === w) {
      // 行向量条件：按列筛选
      const keep = [];
      for (let j = 0; j < w; j++) if (truthy(inc[0][j])) keep.push(j);
      if (keep.length) {
        for (let i = 0; i < h; i++) out.push(keep.map((j) => m[i][j]));
      }
    } else if (inc.length === h && inc[0].length === w) {
      for (let i = 0; i < h; i++) if (inc[i].some(truthy)) out.push(m[i].slice());
    } else {
      throw new FormulaError(ERR.VALUE);
    }
    if (!out.length) return empty();
    if (out.length === 1 && out[0].length === 1) return out[0][0];
    return makeArray(out);
  },
  XLOOKUP: (args) => {
    if (args.length < 3) throw new FormulaError(ERR.VALUE);
    const lookup = scalarOf(args[0]);
    if (isErrVal(lookup)) throw new FormulaError(lookup.error);
    const la = matrixOf(args[1]);
    const ret = matrixOf(args[2]);
    const hasIf = args.length > 3 && scalarOf(args[3]) !== null && scalarOf(args[3]) !== undefined;
    const mode = args.length > 4 ? Math.trunc(num(args[4])) : 0;
    const search = args.length > 5 ? Math.trunc(num(args[5])) : 1;
    const laH = la.length, laW = la[0].length;
    if (laH > 1 && laW > 1) throw new FormulaError(ERR.VALUE);
    const byRow = laW === 1; // 列向量：返回 return_array 对应的整行
    const len = byRow ? laH : laW;
    if (byRow && ret.length !== len) throw new FormulaError(ERR.VALUE);
    if (!byRow && ret[0].length !== len) throw new FormulaError(ERR.VALUE);
    const valAt = (i) => (byRow ? la[i][0] : la[0][i]);
    const eq = (a) => {
      if (isErrVal(a)) return false;
      if (mode === 2 && typeof lookup === 'string' && typeof a === 'string') return wildcardToRe(lookup).test(a);
      if (typeof lookup === 'string' && typeof a === 'string') return a.toLowerCase() === lookup.toLowerCase();
      return a === lookup;
    };
    const order = [];
    if (search === 1) for (let i = 0; i < len; i++) order.push(i);
    else if (search === -1) for (let i = len - 1; i >= 0; i--) order.push(i);
    else throw new FormulaError(ERR.VALUE);
    let hit = -1;
    if (mode === 0 || mode === 2) {
      for (const i of order) if (eq(valAt(i))) { hit = i; break; }
    } else if (mode === -1 || mode === 1) {
      // -1：精确匹配或下一个较小项；1：精确匹配或下一个较大项
      let best = -1;
      let bestV = null;
      for (const i of order) {
        const v = valAt(i);
        if (isErrVal(v) || v === null || v === undefined) continue;
        if (eq(v)) { best = i; bestV = null; break; }
        if (typeRank(v) !== typeRank(lookup)) continue;
        let cmp;
        if (typeof v === 'number' && typeof lookup === 'number') cmp = v - lookup;
        else if (typeof v === 'string' && typeof lookup === 'string') cmp = compare(v, lookup);
        else cmp = compare(v, lookup);
        const ok = mode === -1 ? cmp < 0 : cmp > 0;
        if (!ok) continue;
        if (best < 0 || (mode === -1 ? compare(v, bestV) > 0 : compare(v, bestV) < 0)) {
          best = i;
          bestV = v;
        }
      }
      if (bestV !== null || (best >= 0 && eq(valAt(best)))) hit = best;
    } else throw new FormulaError(ERR.VALUE);
    if (hit < 0) {
      if (hasIf) {
        if (isRange(args[3])) return args[3];
        if (isErrVal(args[3])) throw new FormulaError(args[3].error);
        return args[3];
      }
      throw new FormulaError(ERR.NA);
    }
    if (byRow) {
      const row = ret[hit].slice();
      return row.length === 1 ? row[0] : makeArray([row]);
    }
    const col = ret.map((row) => [row[hit]]);
    return col.length === 1 ? col[0][0] : makeArray(col);
  },

};
