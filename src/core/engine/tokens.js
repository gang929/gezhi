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
  SPILL: '#SPILL!',
  CALC: '#CALC!',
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

// 工作表名：简单标识符（字母、下划线、CJK 等开头，后接字母数字下划线点）或单引号包裹（内部 '' 表示一个单引号）。
// 只有紧跟 ! 时才算工作表前缀；返回 { name, end }（end 在 ! 之后），不是则返回 null。
export function readSheetPrefix(src, i) {
  const rest = src.slice(i);
  if (rest[0] === "'") {
    let j = 1;
    let name = '';
    while (j < rest.length) {
      if (rest[j] === "'") {
        if (rest[j + 1] === "'") {
          name += "'";
          j += 2;
          continue;
        }
        if (rest[j + 1] === '!') return name === '' ? null : { name, end: i + j + 2 };
        return null;
      }
      name += rest[j++];
    }
    return null;
  }
  const m = /^[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_.\u0080-\uFFFF]*/.exec(rest);
  if (!m || rest[m[0].length] !== '!') return null;
  const name = m[0];
  // 长得像单元格引用或 TRUE/FALSE 的词不当作未加引号的工作表名（与 Excel 一致，这类名称需要加引号）
  if (/^(?:[A-Za-z]{1,3}\d+|TRUE|FALSE)$/i.test(name)) return null;
  return { name, end: i + m[0].length + 1 };
}

export function tokenize(src) {
  const tokens = [];
  let pendingSheet = null; // 刚读到的工作表前缀，附在紧随其后的单元格引用上
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    // 工作表前缀：'带空格 的表'!A1 或 Sheet1!A1 / 工作表1!A1
    if (ch === "'" || /[A-Za-z_\u0080-\uFFFF]/.test(ch)) {
      const pfx = readSheetPrefix(src, i);
      if (pfx) {
        pendingSheet = { t: 'sheet', v: pfx.name, s: i, e: pfx.end };
        tokens.push(pendingSheet);
        i = pfx.end;
        continue;
      }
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
    if (/[A-Za-z_$\u0080-\uFFFF]/.test(ch)) {
      const start = i;
      const m = /^[A-Za-z_$\u0080-\uFFFF][A-Za-z0-9_$.\u0080-\uFFFF]*/.exec(src.slice(i));
      const word = m[0];
      i += word.length;
      const isCall = /^\s*\(/.test(src.slice(i));
      if (!isCall) {
        const ref = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/.exec(word);
        if (ref) {
          const row = Number(ref[4]) - 1;
          const col = colIndex(ref[2]);
          if (row >= 0 && col >= 0) {
            let spill = false;
            if (src[i] === '#') {
              spill = true; // A1#：引用溢出区域
              i++;
            }
            const tok = { t: 'ref', r: row, c: col, absR: ref[3] === '$', absC: ref[1] === '$', s: start, e: i };
            if (spill) tok.spill = true;
            if (pendingSheet) {
              tok.sheet = pendingSheet.v;
              tok.pfxS = pendingSheet.s;
              tok.pfxE = pendingSheet.e;
            }
            pendingSheet = null;
            tokens.push(tok);
            continue;
          }
        }
        if (/^(TRUE|FALSE)$/i.test(word)) {
          pendingSheet = null;
          tokens.push({ t: 'bool', v: /^TRUE$/i.test(word) });
          continue;
        }
      }
      pendingSheet = null;
      tokens.push({ t: 'ident', v: word });
      continue;
    }
    // 错误字面量，如 #REF!、#DIV/0!（删除行列把引用改成 #REF! 后仍要能被解析和求值）
    if (ch === '#') {
      const m = /^#(?:DIV\/0!|VALUE!|REF!|NAME\?|N\/A|NUM!|CIRC!|SPILL!|CALC!)/i.exec(src.slice(i));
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
    // 隐式交集运算符 @：@A1:A4 按公式所在行 / 列取值，@数组 取左上角
    if (ch === '@') {
      tokens.push({ t: 'at' });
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
    // 数组常量分隔：{1,2;3,4}
    if (ch === '{') {
      tokens.push({ t: 'lbrace' });
      i++;
      continue;
    }
    if (ch === '}') {
      tokens.push({ t: 'rbrace' });
      i++;
      continue;
    }
    if (ch === ';') {
      tokens.push({ t: 'semi' });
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
    if (peek().t === 'at') {
      next();
      return { t: 'intersect', a: parseUnary() };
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
    if (t.t === 'sheet') {
      next();
      const from = peek();
      if (from.t !== 'ref') throw new FormulaError(ERR.VALUE);
      next();
      if (peek().t === 'colon') {
        next();
        const to = peek();
        if (to.t !== 'ref') throw new FormulaError(ERR.VALUE);
        next();
        return { t: 'range', r1: from.r, c1: from.c, r2: to.r, c2: to.c, sheet: t.v };
      }
      return { t: 'ref', r: from.r, c: from.c, absR: from.absR, absC: from.absC, sheet: t.v, spill: !!from.spill };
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
      return { t: 'ref', r: t.r, c: t.c, absR: t.absR, absC: t.absC, spill: !!t.spill };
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
    if (t.t === 'lbrace') {
      // 数组常量：行用 ; 分隔，列用 , 分隔；每行等宽（与 Excel 一致）
      next();
      const rows = [];
      let row = [];
      while (peek().t !== 'rbrace') {
        row.push(parseExpr());
        if (peek().t === 'comma') next();
        else if (peek().t === 'semi') {
          next();
          rows.push(row);
          row = [];
        } else break;
      }
      expect('rbrace');
      rows.push(row);
      if (!rows.length || !row.length) throw new FormulaError(ERR.VALUE);
      const w = rows[0].length;
      if (rows.some((r) => r.length !== w)) throw new FormulaError(ERR.VALUE);
      return { t: 'array', rows };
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
