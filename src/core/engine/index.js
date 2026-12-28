// 公式引擎 · 第 4 层：求值器（记忆化 + 循环引用检测）、整表计算、相对引用平移
import { colName, colIndex, keyOf } from '../utils.js';
import { FormulaError, ERR, errVal, isErrVal, isRange, parseFormula } from './tokens.js';
import { toNum, toText, toBool, compare, scalarOf } from './values.js';
import { FUNCTIONS } from './functions.js';

export { ERR } from './tokens.js';

function createEvaluator(cells, rows, cols) {
  const cache = new Map();
  const stack = new Set();

  function getCell(r, c) {
    if (r < 0 || c < 0 || r >= rows || c >= cols) throw new FormulaError(ERR.REF);
    const key = keyOf(r, c);
    if (cache.has(key)) return cache.get(key);
    const cell = cells[key];
    const raw = cell && cell.raw !== undefined && cell.raw !== null ? cell.raw : '';
    if (raw === '') return null;

    if (typeof raw === 'string' && raw[0] === '=') {
      if (stack.has(key)) return errVal(ERR.CIRC); // 循环引用
      stack.add(key);
      let v;
      try {
        const ast = parseFormula(raw.slice(1));
        v = evalNode(ast);
        if (isRange(v)) v = errVal(ERR.VALUE);
        if (v === undefined) v = null;
      } catch (e) {
        v = errVal(e instanceof FormulaError ? e.code : ERR.VALUE);
      }
      stack.delete(key);
      if (!cache.has(key)) cache.set(key, v);
      return cache.get(key);
    }

    // 普通字面量：数字、布尔、其余按文本
    let v;
    const t = raw.trim();
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) v = Number(t);
    else if (/^(TRUE|FALSE)$/i.test(t)) v = /^TRUE$/i.test(t);
    else v = raw;
    cache.set(key, v);
    return v;
  }

  function evalRange(node) {
    const r1 = Math.min(node.r1, node.r2);
    const r2 = Math.max(node.r1, node.r2);
    const c1 = Math.min(node.c1, node.c2);
    const c2 = Math.max(node.c1, node.c2);
    if (r1 < 0 || c1 < 0 || r2 >= rows || c2 >= cols) throw new FormulaError(ERR.REF);
    const out = [];
    for (let r = r1; r <= r2; r++) {
      const line = [];
      for (let c = c1; c <= c2; c++) line.push(getCell(r, c));
      out.push(line);
    }
    return { __range: true, rows: out, r1, c1, r2, c2 };
  }

  function evalNode(node) {
    switch (node.t) {
      case 'num':
      case 'str':
      case 'bool':
        return node.v;
      case 'ref':
        return getCell(node.r, node.c);
      case 'range':
        return evalRange(node);
      case 'name':
        throw new FormulaError(ERR.NAME);
      case 'pct':
        return toNum(scalarOf(evalNode(node.a))) / 100;
      case 'un': {
        const v = toNum(scalarOf(evalNode(node.a)));
        return node.op === '-' ? -v : v;
      }
      case 'bin': {
        const a = evalNode(node.a);
        const b = evalNode(node.b);
        if (node.op === '&') return toText(scalarOf(a)) + toText(scalarOf(b));
        if (node.op === '=' || node.op === '<>' || node.op === '<' || node.op === '>' || node.op === '<=' || node.op === '>=') {
          const cmp = compare(scalarOf(a), scalarOf(b));
          switch (node.op) {
            case '=':
              return cmp === 0;
            case '<>':
              return cmp !== 0;
            case '<':
              return cmp < 0;
            case '>':
              return cmp > 0;
            case '<=':
              return cmp <= 0;
            default:
              return cmp >= 0;
          }
        }
        const x = toNum(scalarOf(a));
        const y = toNum(scalarOf(b));
        let r;
        switch (node.op) {
          case '+':
            r = x + y;
            break;
          case '-':
            r = x - y;
            break;
          case '*':
            r = x * y;
            break;
          case '/':
            if (y === 0) throw new FormulaError(ERR.DIV0);
            r = x / y;
            break;
          case '^':
            r = Math.pow(x, y);
            break;
          default:
            throw new FormulaError(ERR.VALUE);
        }
        if (!Number.isFinite(r)) throw new FormulaError(ERR.NUM);
        return r;
      }
      case 'fn': {
        const name = node.name;
        // 惰性求值：只计算用到的分支
        if (name === 'IF') {
          if (node.args.length < 2) throw new FormulaError(ERR.VALUE);
          const cond = toBool(scalarOf(evalNode(node.args[0])));
          if (cond) return evalNode(node.args[1]);
          return node.args.length > 2 ? evalNode(node.args[2]) : false;
        }
        if (name === 'IFERROR') {
          if (node.args.length < 2) throw new FormulaError(ERR.VALUE);
          try {
            const v = evalNode(node.args[0]);
            if (isErrVal(v)) throw new FormulaError(v.error);
            return v;
          } catch (e) {
            if (e instanceof FormulaError) return evalNode(node.args[1]);
            throw e;
          }
        }
        const fn = FUNCTIONS[name];
        if (!fn) throw new FormulaError(ERR.NAME);
        const args = node.args.map((a) => evalNode(a));
        const r = fn(args);
        if (isRange(r)) throw new FormulaError(ERR.VALUE);
        if (typeof r === 'number' && !Number.isFinite(r)) throw new FormulaError(ERR.NUM);
        return r;
      }
      default:
        throw new FormulaError(ERR.VALUE);
    }
  }

  return { getCell };
}

// 计算整个工作簿，返回 { A1: { value } | { error } }
export function evaluateWorkbook(cells, rows, cols) {
  const { getCell } = createEvaluator(cells, rows, cols);
  const results = {};
  for (const key of Object.keys(cells)) {
    const cell = cells[key];
    if (!cell || cell.raw === undefined || cell.raw === null || cell.raw === '') continue;
    const m = /^([A-Z]+)(\d+)$/.exec(key);
    if (!m) continue;
    const c = colIndex(m[1]);
    const r = Number(m[2]) - 1;
    try {
      const v = getCell(r, c);
      results[key] = isErrVal(v) ? { error: v.error } : { value: v === undefined ? null : v };
    } catch (e) {
      results[key] = { error: e instanceof FormulaError ? e.code : ERR.VALUE };
    }
  }
  return results;
}

// 复制粘贴时，按偏移量平移公式中的相对引用（字符串字面量里的内容不动）
export function translateFormula(formula, dr, dc) {
  if (typeof formula !== 'string' || formula[0] !== '=') return formula;
  if (dr === 0 && dc === 0) return formula;
  const parts = formula.split(/("(?:[^"]|"")*")/g);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i].replace(/(^|[^A-Za-z0-9_$.])(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![\w(!])/g, (m, pre, absC, colStr, absR, rowStr) => {
      let c = colIndex(colStr);
      let r = Number(rowStr) - 1;
      if (!absC) c += dc;
      if (!absR) r += dr;
      if (c < 0 || r < 0 || c > 16383) return pre + ERR.REF;
      return pre + absC + colName(c) + absR + (r + 1);
    });
  }
  return parts.join('');
}
