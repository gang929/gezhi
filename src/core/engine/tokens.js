// 公式引擎 · 第 1 层：错误类型、分词与语法分析（生成 AST）
import { colIndex } from '../utils.js';

export const ERR = {
  DIV0: '#DIV/0!',
  VALUE: '#VALUE!',
  REF: '#REF!',
  NAME: '#NAME?',
  NA: '#N/A',
  NUM: '#NUM!',
  CIRC: '#CIRC!',
};

export class FormulaError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export const errVal = (code) => ({ error: code });
export const isErrVal = (v) => v !== null && typeof v === 'object' && typeof v.error === 'string';
export const check = (v) => {
  if (isErrVal(v)) throw new FormulaError(v.error);
  return v;
};
export const isRange = (v) => v !== null && typeof v === 'object' && v.__range === true;

// ---------------- 分词 ----------------

export function tokenize(src) {
  const tokens = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    // 字符串
    if (ch === '"') {
      let j = i + 1;
      let s = '';
      let closed = false;
      while (j < n) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') {
            s += '"';
            j += 2;
            continue;
          }
          closed = true;
          break;
        }
        s += src[j++];
      }
      if (!closed) throw new FormulaError(ERR.VALUE);
      tokens.push({ t: 'str', v: s });
      i = j + 1;
      continue;
    }
    // 数字
    if (/[0-9.]/.test(ch)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new FormulaError(ERR.VALUE);
      tokens.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    // 引用 / 函数名 / 标识符（引用记录原文起止位置 s / e，供插入删除行列时改写公式用）
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      const m = /^[A-Za-z_$][A-Za-z0-9_$.]*/.exec(src.slice(i));
      const word = m[0];
      i += word.length;
      const isCall = /^\s*\(/.test(src.slice(i));
      if (!isCall) {
        const ref = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(word);
        if (ref) {
          const row = Number(ref[4]) - 1;
          const col = colIndex(ref[2]);
          if (row >= 0 && col >= 0) {
            tokens.push({ t: 'ref', r: row, c: col, absR: ref[3] === '$', absC: ref[1] === '$', s: start, e: i });
            continue;
          }
        }
        if (/^(TRUE|FALSE)$/i.test(word)) {
          tokens.push({ t: 'bool', v: /^TRUE$/i.test(word) });
          continue;
        }
      }
      tokens.push({ t: 'ident', v: word });
      continue;
    }
    // 错误字面量，如 #REF!、#DIV/0!（删除行列把引用改成 #REF! 后仍要能被解析和求值）
    if (ch === '#') {
      const m = /^#(?:DIV\/0!|VALUE!|REF!|NAME\?|N\/A|NUM!|CIRC!)/i.exec(src.slice(i));
      if (!m) throw new FormulaError(ERR.VALUE);
      tokens.push({ t: 'err', v: m[0].toUpperCase() });
      i += m[0].length;
      continue;
    }
    // 运算符
    const two = src.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>') {
      tokens.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('+-*/^&=<>'.includes(ch)) {
      tokens.push({ t: 'op', v: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ t: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ t: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ t: 'comma' });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ t: 'colon', s: i, e: i + 1 });
      i++;
      continue;
    }
    if (ch === '%') {
      tokens.push({ t: 'pct' });
      i++;
      continue;
    }
    throw new FormulaError(ERR.VALUE);
  }
  return tokens;
}

// ---------------- 语法分析（递归下降，按运算符优先级分层） ----------------

export function parseTokens(tokens) {
  let p = 0;
  const peek = () => tokens[p] || { t: 'eof' };
  const next = () => tokens[p++];
  const isOp = (...ops) => {
    const t = peek();
    return t.t === 'op' && ops.includes(t.v);
  };
  const expect = (type) => {
    const t = peek();
    if (t.t !== type) throw new FormulaError(ERR.VALUE);
    return next();
  };

  function parseExpr() {
    return parseCompare();
  }
  function parseCompare() {
    let left = parseConcat();
    while (isOp('=', '<>', '<', '>', '<=', '>=')) {
      const op = next().v;
      left = { t: 'bin', op, a: left, b: parseConcat() };
    }
    return left;
  }
  function parseConcat() {
    let left = parseAdd();
    while (isOp('&')) {
      next();
      left = { t: 'bin', op: '&', a: left, b: parseAdd() };
    }
    return left;
  }
  function parseAdd() {
    let left = parseMul();
    while (isOp('+', '-')) {
      const op = next().v;
      left = { t: 'bin', op, a: left, b: parseMul() };
    }
    return left;
  }
  function parseMul() {
    let left = parsePow();
    while (isOp('*', '/')) {
      const op = next().v;
      left = { t: 'bin', op, a: left, b: parsePow() };
    }
    return left;
  }
  function parsePow() {
    const base = parseUnary();
    if (isOp('^')) {
      next();
      return { t: 'bin', op: '^', a: base, b: parsePow() };
    }
    return base;
  }
  function parseUnary() {
    if (isOp('+', '-')) {
      const op = next().v;
      return { t: 'un', op, a: parseUnary() };
    }
    return parsePostfix();
  }
  function parsePostfix() {
    let node = parsePrimary();
    while (peek().t === 'pct') {
      next();
      node = { t: 'pct', a: node };
    }
    return node;
  }
  function parsePrimary() {
    const t = peek();
    if (t.t === 'num') {
      next();
      return { t: 'num', v: t.v };
    }
    if (t.t === 'str') {
      next();
      return { t: 'str', v: t.v };
    }
    if (t.t === 'bool') {
      next();
      return { t: 'bool', v: t.v };
    }
    if (t.t === 'err') {
      next();
      return { t: 'err', v: t.v };
    }
    if (t.t === 'ref') {
      next();
      const from = t;
      if (peek().t === 'colon') {
        next();
        const to = peek();
        if (to.t !== 'ref') throw new FormulaError(ERR.VALUE);
        next();
        return { t: 'range', r1: from.r, c1: from.c, r2: to.r, c2: to.c };
      }
      return { t: 'ref', r: t.r, c: t.c, absR: t.absR, absC: t.absC };
    }
    if (t.t === 'ident') {
      next();
      if (peek().t === 'lparen') {
        next();
        const args = [];
        if (peek().t !== 'rparen') {
          args.push(parseExpr());
          while (peek().t === 'comma') {
            next();
            args.push(parseExpr());
          }
        }
        expect('rparen');
        return { t: 'fn', name: t.v.toUpperCase(), args };
      }
      return { t: 'name', v: t.v };
    }
    if (t.t === 'lparen') {
      next();
      const e = parseExpr();
      expect('rparen');
      return e;
    }
    throw new FormulaError(ERR.VALUE);
  }

  const ast = parseExpr();
  if (p < tokens.length) throw new FormulaError(ERR.VALUE);
  return ast;
}

// 解析结果缓存：重算时同一公式不重复解析
const astCache = new Map();
export function parseFormula(src) {
  let ast = astCache.get(src);
  if (ast) return ast;
  ast = parseTokens(tokenize(src));
  if (astCache.size > 4000) astCache.clear();
  astCache.set(src, ast);
  return ast;
}
