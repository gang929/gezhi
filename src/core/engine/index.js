// 公式引擎 · 第 4 层：求值器（记忆化 + 循环引用检测）、整表计算、相对引用平移
import { colName, colIndex, keyOf } from '../utils.js';
import { FormulaError, ERR, errVal, isErrVal, isRange, parseFormula, tokenize } from './tokens.js';
import { toNum, toText, toBool, compare, scalarOf } from './values.js';
import { FUNCTIONS } from './functions.js';

export { ERR } from './tokens.js';

// 求值器：支持跨工作表引用（Sheet2!A1、'带空格 的表'!A1:B2）。
// opts.sheet 是 cells 所属工作表名；opts.book 是全部工作表 [{ name, cells }]，用于解析带工作表前缀的引用。
// 每张工作表各自维护缓存与循环引用栈，所以跨表循环引用（Sheet1!A1 ↔ Sheet2!A1）也能被检测出来。
function createEvaluator(cells, rows, cols, opts = {}) {
  const book = Array.isArray(opts.book) ? opts.book : null;
  const names = opts.names || null; // 定义名称：[{ name, refersTo }] 或 { 小写名: 引用文本 }
  const selfName = typeof opts.sheet === 'string' ? opts.sheet.toLowerCase() : '';
  const states = new Map(); // cells 对象 -> { cells, cache, stack }

  function stateOf(cellsObj) {
    let st = states.get(cellsObj);
    if (!st) {
      st = { cells: cellsObj, cache: new Map(), stack: new Set() };
      states.set(cellsObj, st);
    }
    return st;
  }

  const baseState = stateOf(cells);

  // 解析引用前面的工作表名：空 -> 公式所在表（cur）；否则按名称（不区分大小写）在当前工作簿里找；找不到返回 null（→ #REF!）
  function resolveSheet(sheetName, cur) {
    if (sheetName === undefined || sheetName === null || sheetName === '') return cur || baseState;
    const n = String(sheetName).toLowerCase();
    if (selfName && n === selfName) return baseState;
    if (book) {
      const hit = book.find((s) => s && typeof s.name === 'string' && s.name.toLowerCase() === n);
      if (hit) return stateOf(hit.cells || {});
    } else if (!selfName && n === '') {
      return baseState;
    }
    return null;
  }

  function getCell(st, sheet, r, c) {
    if (r < 0 || c < 0 || r >= rows || c >= cols) throw new FormulaError(ERR.REF);
    const target = resolveSheet(sheet, st);
    if (!target) throw new FormulaError(ERR.REF);
    const key = keyOf(r, c);
    if (target.cache.has(key)) return target.cache.get(key);
    const cell = target.cells[key];
    const raw = cell && cell.raw !== undefined && cell.raw !== null ? cell.raw : '';
    if (raw === '') return null;

    if (typeof raw === 'string' && raw[0] === '=') {
      if (target.stack.has(key)) return errVal(ERR.CIRC); // 循环引用（含跨表）
      target.stack.add(key);
      let v;
      try {
        const ast = parseFormula(raw.slice(1));
        v = evalNode(ast, target, { r, c });
        if (isRange(v)) v = errVal(ERR.VALUE);
        if (v === undefined) v = null;
      } catch (e) {
        v = errVal(e instanceof FormulaError ? e.code : ERR.VALUE);
      }
      target.stack.delete(key);
      if (!target.cache.has(key)) target.cache.set(key, v);
      return target.cache.get(key);
    }

    // 普通字面量：数字、布尔、其余按文本
    let v;
    const t = raw.trim();
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) v = Number(t);
    else if (/^(TRUE|FALSE)$/i.test(t)) v = /^TRUE$/i.test(t);
    else v = raw;
    target.cache.set(key, v);
    return v;
  }

  function evalRange(node, st) {
    const r1 = Math.min(node.r1, node.r2);
    const r2 = Math.max(node.r1, node.r2);
    const c1 = Math.min(node.c1, node.c2);
    const c2 = Math.max(node.c1, node.c2);
    if (r1 < 0 || c1 < 0 || r2 >= rows || c2 >= cols) throw new FormulaError(ERR.REF);
    const target = resolveSheet(node.sheet, st);
    if (!target) throw new FormulaError(ERR.REF);
    const out = [];
    for (let r = r1; r <= r2; r++) {
      const line = [];
      for (let c = c1; c <= c2; c++) line.push(getCell(target, null, r, c));
      out.push(line);
    }
    return { __range: true, rows: out, r1, c1, r2, c2 };
  }

  function evalNode(node, st, pos) {
    switch (node.t) {
      case 'num':
      case 'str':
      case 'bool':
        return node.v;
      case 'err':
        throw new FormulaError(node.v);
      case 'ref':
        return getCell(st, node.sheet, node.r, node.c);
      case 'range':
        return evalRange(node, st);
      case 'name': {
        // 定义名称：按名称（不区分大小写）找到引用文本，再当作公式求值（相对公式所在表解析）
        let text = null;
        if (names) {
          const key = node.v.toLowerCase();
          if (Array.isArray(names)) {
            const hit = names.find((n) => n && typeof n.name === 'string' && n.name.toLowerCase() === key);
            if (hit) text = hit.refersTo;
          } else {
            for (const k of Object.keys(names)) {
              if (k.toLowerCase() === key) {
                text = names[k];
                break;
              }
            }
          }
        }
        if (text === null || text === undefined) throw new FormulaError(ERR.NAME);
        const body = String(text).replace(/^=+/, '').trim();
        if (!body) throw new FormulaError(ERR.NAME);
        let ast;
        try {
          ast = parseFormula(body);
        } catch {
          throw new FormulaError(ERR.NAME);
        }
        return evalNode(ast, st, pos);
      }
      case 'pct':
        return toNum(scalarOf(evalNode(node.a, st, pos))) / 100;
      case 'un': {
        const v = toNum(scalarOf(evalNode(node.a, st, pos)));
        return node.op === '-' ? -v : v;
      }
      case 'bin': {
        const a = evalNode(node.a, st, pos);
        const b = evalNode(node.b, st, pos);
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
          const cond = toBool(scalarOf(evalNode(node.args[0], st, pos)));
          if (cond) return evalNode(node.args[1], st, pos);
          return node.args.length > 2 ? evalNode(node.args[2], st, pos) : false;
        }
        if (name === 'IFERROR' || name === 'IFNA') {
          if (node.args.length < 2) throw new FormulaError(ERR.VALUE);
          try {
            const v = evalNode(node.args[0], st, pos);
            if (isErrVal(v)) throw new FormulaError(v.error);
            return v;
          } catch (e) {
            if (e instanceof FormulaError && (name === 'IFERROR' || e.code === ERR.NA)) return evalNode(node.args[1], st, pos);
            throw e;
          }
        }
        if (name === 'ISERROR' || name === 'ISERR' || name === 'ISNA') {
          if (!node.args.length) throw new FormulaError(ERR.VALUE);
          try {
            const v = evalNode(node.args[0], st, pos);
            if (isErrVal(v)) {
              if (name === 'ISNA') return v.error === ERR.NA;
              if (name === 'ISERR') return v.error !== ERR.NA;
              return true;
            }
            return false;
          } catch (e) {
            if (!(e instanceof FormulaError)) throw e;
            if (name === 'ISNA') return e.code === ERR.NA;
            if (name === 'ISERR') return e.code !== ERR.NA;
            return true;
          }
        }
        // 信息类函数：参数求值出错时把错误值传给函数（如 ISNUMBER(#REF!) → FALSE、ERROR.TYPE(#REF!) → 4）
        if (name === 'ISBLANK' || name === 'ISNUMBER' || name === 'ISTEXT' || name === 'ISNONTEXT' || name === 'ISLOGICAL' || name === 'TYPE' || name === 'ERROR.TYPE' || name === 'N') {
          if (!node.args.length) throw new FormulaError(ERR.VALUE);
          let v;
          try {
            v = evalNode(node.args[0], st, pos);
          } catch (e) {
            if (!(e instanceof FormulaError)) throw e;
            v = errVal(e.code);
          }
          const fn = FUNCTIONS[name];
          const r = fn([v]);
          if (isRange(r)) throw new FormulaError(ERR.VALUE);
          return r;
        }
        if (name === 'IFS') {
          if (node.args.length < 2 || node.args.length % 2 !== 0) throw new FormulaError(ERR.VALUE);
          for (let i = 0; i < node.args.length; i += 2) {
            if (toBool(scalarOf(evalNode(node.args[i], st, pos)))) return evalNode(node.args[i + 1], st, pos);
          }
          throw new FormulaError(ERR.NA);
        }
        if (name === 'SWITCH') {
          if (node.args.length < 3) throw new FormulaError(ERR.VALUE);
          const target = scalarOf(evalNode(node.args[0], st, pos));
          if (isErrVal(target)) throw new FormulaError(target.error);
          const rest = node.args.length - 1;
          let i = 1;
          for (; i + 1 < node.args.length; i += 2) {
            const cand = scalarOf(evalNode(node.args[i], st, pos));
            if (isErrVal(cand)) throw new FormulaError(cand.error);
            if (compare(cand, target) === 0) return evalNode(node.args[i + 1], st, pos);
          }
          if (rest % 2 === 1) return evalNode(node.args[node.args.length - 1], st, pos);
          throw new FormulaError(ERR.NA);
        }
        if (name === 'CHOOSE') {
          if (node.args.length < 2) throw new FormulaError(ERR.VALUE);
          const idx = Math.trunc(toNum(scalarOf(evalNode(node.args[0], st, pos))));
          if (idx < 1 || idx >= node.args.length) throw new FormulaError(ERR.VALUE);
          return evalNode(node.args[idx], st, pos);
        }
        // 引用类函数：参数是引用本身，不先求值成值
        if (name === 'ROW' || name === 'COLUMN') {
          const a = node.args[0];
          if (!a) {
            if (!pos) throw new FormulaError(ERR.VALUE);
            return name === 'ROW' ? pos.r + 1 : pos.c + 1;
          }
          if (a.t === 'ref') return name === 'ROW' ? a.r + 1 : a.c + 1;
          if (a.t === 'range') return name === 'ROW' ? Math.min(a.r1, a.r2) + 1 : Math.min(a.c1, a.c2) + 1;
          const v = evalNode(a, st, pos);
          if (isRange(v)) return name === 'ROW' ? v.r1 + 1 : v.c1 + 1;
          throw new FormulaError(ERR.VALUE);
        }
        if (name === 'ROWS' || name === 'COLUMNS') {
          const a = node.args[0];
          if (!a) throw new FormulaError(ERR.VALUE);
          if (a.t === 'range') return name === 'ROWS' ? Math.abs(a.r2 - a.r1) + 1 : Math.abs(a.c2 - a.c1) + 1;
          if (a.t === 'ref') return 1;
          const v = evalNode(a, st, pos);
          if (isRange(v)) return name === 'ROWS' ? v.rows.length : v.rows[0].length;
          if (isErrVal(v)) throw new FormulaError(v.error);
          return 1;
        }
        // INDIRECT("A1") / INDIRECT("Sheet2!A1:B2")：把文本当作引用解析（相对公式所在表）
        if (name === 'INDIRECT') {
          if (!node.args.length) throw new FormulaError(ERR.VALUE);
          const txt = toText(scalarOf(evalNode(node.args[0], st, pos)));
          let ast = null;
          try {
            ast = parseFormula(txt.trim());
          } catch {
            throw new FormulaError(ERR.REF);
          }
          if (ast.t !== 'ref' && ast.t !== 'range') throw new FormulaError(ERR.REF);
          return evalNode(ast, st, pos);
        }
        // OFFSET(reference, rows, cols, [height], [width])
        if (name === 'OFFSET') {
          if (node.args.length < 3) throw new FormulaError(ERR.VALUE);
          const a = node.args[0];
          let sr = 0, sc = 0, er = 0, ec = 0, sheetName;
          if (a.t === 'ref') { sr = er = a.r; sc = ec = a.c; sheetName = a.sheet; }
          else if (a.t === 'range') { sr = Math.min(a.r1, a.r2); er = Math.max(a.r1, a.r2); sc = Math.min(a.c1, a.c2); ec = Math.max(a.c1, a.c2); sheetName = a.sheet; }
          else {
            const v = evalNode(a, st, pos);
            if (!isRange(v)) throw new FormulaError(ERR.VALUE);
            sr = v.r1; er = v.r2; sc = v.c1; ec = v.c2;
          }
          const dr = Math.trunc(toNum(scalarOf(evalNode(node.args[1], st, pos))));
          const dc = Math.trunc(toNum(scalarOf(evalNode(node.args[2], st, pos))));
          const h = node.args.length > 3 ? Math.trunc(toNum(scalarOf(evalNode(node.args[3], st, pos)))) : er - sr + 1;
          const w = node.args.length > 4 ? Math.trunc(toNum(scalarOf(evalNode(node.args[4], st, pos)))) : ec - sc + 1;
          if (h < 1 || w < 1) throw new FormulaError(ERR.REF);
          const r1 = sr + dr;
          const c1 = sc + dc;
          if (r1 < 0 || c1 < 0 || r1 + h - 1 >= rows || c1 + w - 1 >= cols) throw new FormulaError(ERR.REF);
          const rng = evalRange({ t: 'range', r1, c1, r2: r1 + h - 1, c2: c1 + w - 1, sheet: sheetName }, st);
          return h === 1 && w === 1 ? rng.rows[0][0] : rng;
        }
        const fn = FUNCTIONS[name];
        if (!fn) throw new FormulaError(ERR.NAME);
        const args = node.args.map((a) => evalNode(a, st, pos));
        const ctx = { pos, rows, cols, hiddenRows: opts.hiddenRows };
        const r = fn(args, ctx);
        if (isRange(r)) throw new FormulaError(ERR.VALUE);
        if (typeof r === 'number' && !Number.isFinite(r)) throw new FormulaError(ERR.NUM);
        return r;
      }
      default:
        throw new FormulaError(ERR.VALUE);
    }
  }

  return { getCell: (r, c) => getCell(baseState, null, r, c) };
}

// 计算一张工作表，返回 { A1: { value } | { error } }。
// opts.sheet / opts.book 可选：带跨工作表引用的公式需要传入当前表名与全部工作表 [{ name, cells }]。
export function evaluateWorkbook(cells, rows, cols, opts) {
  const { getCell } = createEvaluator(cells, rows, cols, opts || {});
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

// ---------- 公式文本改写（工作表前缀感知） ----------

// 工作表名写成公式里的前缀：简单名称直接写（工作表1、Sheet2），含空格 / 特殊字符 / 像单元格引用的加单引号
export function quoteSheetName(name) {
  const raw = String(name ?? '');
  const simple = /^[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_.\u0080-\uFFFF]*$/.test(raw) && !/^(?:[A-Za-z]{1,3}\d+|TRUE|FALSE)$/i.test(raw);
  return simple ? raw : `'${raw.replace(/'/g, "''")}'`;
}

// 引用是否指向别的工作表（带前缀且名称不等于自身表名；selfName 缺省时视为所有带前缀的引用都是外部表）
function isForeignRef(tok, selfName) {
  if (!tok || !tok.sheet) return false;
  return !(selfName && tok.sheet.toLowerCase() === String(selfName).toLowerCase());
}

// 把一组 { s, e, text } 替换应用到公式正文
function applyEdits(body, edits) {
  if (!edits.length) return null;
  edits.sort((a, b) => a.s - b.s);
  let out = '';
  let pos = 0;
  for (const ed of edits) {
    if (ed.s < pos) continue; // 防御：重叠的替换跳过
    out += body.slice(pos, ed.s) + ed.text;
    pos = ed.e;
  }
  return '=' + out + body.slice(pos);
}

// 插入 / 删除行列后调整公式里的引用。op = { axis: 'row' | 'col', mode: 'insert' | 'delete', at, count }
// - 插入：插入点及之后的引用整体后移 count 位；区间包含插入点时随之扩大；
// - 删除：落在被删范围内的单格引用变成 #REF!；区间收缩，整个被删掉时变成 #REF!；
// - 绝对引用（$）同样跟着移动（与 Excel 一致），$ 标记保留；字符串字面量不受影响；
// - 只调整本表（不带前缀或前缀等于 selfName）的引用，指向别的工作表的引用保持不变；
// - 公式本身解析失败时原样返回，不做改动。
export function shiftFormulaRefs(formula, op, selfName) {
  if (typeof formula !== 'string' || formula[0] !== '=') return formula;
  const body = formula.slice(1);
  let tokens;
  try {
    tokens = tokenize(body);
  } catch {
    return formula;
  }
  const end = op.at + op.count;

  const shiftPoint = (r, c) => {
    if (op.axis === 'row') {
      if (op.mode === 'insert') return { r: r >= op.at ? r + op.count : r, c };
      if (r >= op.at && r < end) return null;
      return { r: r >= end ? r - op.count : r, c };
    }
    if (op.mode === 'insert') return { r, c: c >= op.at ? c + op.count : c };
    if (c >= op.at && c < end) return null;
    return { r, c: c >= end ? c - op.count : c };
  };

  // 一维区间 [a1, a2]（已按从小到大排好）在插入 / 删除后的新范围；整体被删时返回 null
  const shiftSpan = (a1, a2) => {
    if (op.mode === 'insert') return [a1 >= op.at ? a1 + op.count : a1, a2 >= op.at ? a2 + op.count : a2];
    if (a1 >= op.at && a2 < end) return null;
    const low = a1 < op.at ? a1 : a1 < end ? op.at : a1 - op.count;
    const high = a2 < op.at ? a2 : a2 < end ? op.at - 1 : a2 - op.count;
    return high < low ? null : [low, high];
  };

  const fmtRef = (r, c, absC, absR) => (absC ? '$' : '') + colName(c) + (absR ? '$' : '') + (r + 1);

  const edits = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.t !== 'ref') continue;
    const mid = tokens[i + 1];
    const to = tokens[i + 2];
    const isPair = mid && mid.t === 'colon' && to && to.t === 'ref';
    if (isForeignRef(t, selfName)) {
      if (isPair) i += 2; // 跨表区域整体跳过（第二个 ref 也带同一个前缀）
      continue;
    }
    if (isPair) {
      // 相邻的 ref : ref 组成一个区域；跨轴的区间不受影响
      let r1 = Math.min(t.r, to.r);
      let r2 = Math.max(t.r, to.r);
      let c1 = Math.min(t.c, to.c);
      let c2 = Math.max(t.c, to.c);
      const span = shiftSpan(op.axis === 'row' ? r1 : c1, op.axis === 'row' ? r2 : c2);
      if (!span) {
        edits.push({ s: t.s, e: to.e, text: ERR.REF });
      } else {
        if (op.axis === 'row') {
          r1 = span[0];
          r2 = span[1];
        } else {
          c1 = span[0];
          c2 = span[1];
        }
        const text = fmtRef(r1, c1, t.absC, t.absR) + ':' + fmtRef(r2, c2, to.absC, to.absR);
        if (text !== body.slice(t.s, to.e)) edits.push({ s: t.s, e: to.e, text });
      }
      i += 2; // 跳过 colon 与第二个 ref
      continue;
    }
    const p = shiftPoint(t.r, t.c);
    if (!p) {
      edits.push({ s: t.s, e: t.e, text: ERR.REF });
    } else if (p.r !== t.r || p.c !== t.c) {
      edits.push({ s: t.s, e: t.e, text: fmtRef(p.r, p.c, t.absC, t.absR) });
    }
  }
  const out = applyEdits(body, edits);
  return out === null ? formula : out;
}

// 复制粘贴时，按偏移量平移公式中的相对引用（字符串字面量、工作表名里的内容都不动；
// 跨表引用同样平移目标地址，例如 =Sheet2!A1 向下复制变成 =Sheet2!A2）
export function translateFormula(formula, dr, dc) {
  if (typeof formula !== 'string' || formula[0] !== '=') return formula;
  if (dr === 0 && dc === 0) return formula;
  const body = formula.slice(1);
  let tokens = null;
  try {
    tokens = tokenize(body);
  } catch {
    tokens = null;
  }
  if (tokens) {
    const edits = [];
    for (const t of tokens) {
      if (t.t !== 'ref') continue;
      let c = t.c + (t.absC ? 0 : dc);
      let r = t.r + (t.absR ? 0 : dr);
      if (c < 0 || r < 0 || c > 16383 || r > 1048575) {
        if (c !== t.c || r !== t.r) edits.push({ s: t.s, e: t.e, text: ERR.REF });
        continue;
      }
      if (c === t.c && r === t.r) continue;
      const text = (t.absC ? '$' : '') + colName(c) + (t.absR ? '$' : '') + (r + 1);
      if (text !== body.slice(t.s, t.e)) edits.push({ s: t.s, e: t.e, text });
    }
    const out = applyEdits(body, edits);
    return out === null ? formula : out;
  }
  // 分词失败（含引擎不支持的写法）时退回正则版本，尽量保持旧行为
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

// 移动单元格区域后，其他公式里指向源区域内的引用跟着移动（绝对引用同样跟随，字符串字面量不动）。
// 只调整指向本表的引用：不带前缀，或前缀等于 selfName；指向别的表的引用不动。
export function moveFormulaRefs(formula, src, dr, dc, selfName) {
  if (typeof formula !== 'string' || formula[0] !== '=') return formula;
  if (!src || (!dr && !dc)) return formula;
  const body = formula.slice(1);
  let tokens;
  try {
    tokens = tokenize(body);
  } catch {
    return formula;
  }
  const inSrc = (r, c) => r >= src.r1 && r <= src.r2 && c >= src.c1 && c <= src.c2;
  const fmtRef = (r, c, absC, absR) => (absC ? '$' : '') + colName(c) + (absR ? '$' : '') + (r + 1);
  const edits = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.t !== 'ref') continue;
    const mid = tokens[i + 1];
    const to = tokens[i + 2];
    const isPair = mid && mid.t === 'colon' && to && to.t === 'ref';
    if (isForeignRef(t, selfName)) {
      if (isPair) i += 2;
      continue;
    }
    if (isPair) {
      // 整个区域都在源区域里才随移动平移；只覆盖一部分的区域保持不变
      if (inSrc(t.r, t.c) && inSrc(to.r, to.c)) {
        const text = fmtRef(t.r + dr, t.c + dc, t.absC, t.absR) + ':' + fmtRef(to.r + dr, to.c + dc, to.absC, to.absR);
        if (text !== body.slice(t.s, to.e)) edits.push({ s: t.s, e: to.e, text });
      }
      i += 2;
      continue;
    }
    if (inSrc(t.r, t.c)) {
      const text = fmtRef(t.r + dr, t.c + dc, t.absC, t.absR);
      if (text !== body.slice(t.s, t.e)) edits.push({ s: t.s, e: t.e, text });
    }
  }
  const out = applyEdits(body, edits);
  return out === null ? formula : out;
}

// 工作表重命名后改写公式里的前缀（保留原来的绝对 / 相对标记与区域写法；字符串字面量不动）
export function renameSheetRefs(formula, oldName, newName) {
  if (typeof formula !== 'string' || formula[0] !== '=') return formula;
  if (!oldName || !newName || oldName.toLowerCase() === String(newName).toLowerCase()) return formula;
  const body = formula.slice(1);
  let tokens;
  try {
    tokens = tokenize(body);
  } catch {
    return formula;
  }
  const prefix = quoteSheetName(newName) + '!';
  const edits = [];
  for (const t of tokens) {
    if (t.t !== 'ref' || !t.sheet) continue;
    if (t.sheet.toLowerCase() !== String(oldName).toLowerCase()) continue;
    if (body.slice(t.pfxS, t.pfxE) !== prefix) edits.push({ s: t.pfxS, e: t.pfxE, text: prefix });
  }
  const out = applyEdits(body, edits);
  return out === null ? formula : out;
}

// 工作表删除后，指向它的引用整体变成 #REF!（Sheet2!A1 / Sheet2!A1:B2 都算一个整体）
export function breakSheetRefs(formula, sheetName) {
  if (typeof formula !== 'string' || formula[0] !== '=') return formula;
  if (!sheetName) return formula;
  const body = formula.slice(1);
  let tokens;
  try {
    tokens = tokenize(body);
  } catch {
    return formula;
  }
  const edits = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.t !== 'ref' || !t.sheet) continue;
    if (t.sheet.toLowerCase() !== String(sheetName).toLowerCase()) continue;
    let e = t.e;
    if (tokens[i + 1] && tokens[i + 1].t === 'colon' && tokens[i + 2] && tokens[i + 2].t === 'ref') {
      e = tokens[i + 2].e;
      i += 2;
    }
    edits.push({ s: t.pfxS, e, text: ERR.REF });
  }
  const out = applyEdits(body, edits);
  return out === null ? formula : out;
}

// 公式里引用到的工作表名列表（去重，保持书写顺序；不含不带前缀的引用与解析失败的公式）
export function listSheetRefs(formula) {
  if (typeof formula !== 'string' || formula[0] !== '=') return [];
  let tokens;
  try {
    tokens = tokenize(formula.slice(1));
  } catch {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const t of tokens) {
    if (t.t !== 'ref' || !t.sheet) continue;
    const k = t.sheet.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t.sheet);
  }
  return out;
}
