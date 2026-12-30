// 公式审核：追踪引用 / 从属单元格、逐步求值。
// 只是把公式文本解析成 AST 后做静态遍历，不改动任何数据。
import { parseFormula } from './engine/tokens.js';
import { evaluateAst, quoteSheetName } from './engine/index.js';
import { colIndex, colName } from './utils.js';

const MAX_RANGE = 4000; // 单个区域最多展开多少格（防止整列引用拖慢审核）
const MAX_NAME_DEPTH = 8;

const keyOf = (r, c) => colName(c) + (r + 1);

// 解析公式（去掉前导 '='），失败返回 null
function parseRaw(raw) {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t.startsWith('=')) return null;
  try {
    return parseFormula(t.slice(1));
  } catch (e) {
    return null;
  }
}

// 收集公式里（静态可见的）单元格 / 区域引用。
// 返回 { refs: [{ sheet, r, c }], ranges: [{ sheet, r1, c1, r2, c2 }] }，
// sheet 为 null 表示公式所在表。names 里的定义名称会递归展开（深度受限）。
export function collectRefs(raw, names = [], ownSheet = null, depth = 0) {
  const refs = [];
  const ranges = [];
  const ast = typeof raw === 'string' ? parseRaw(raw) : raw;
  if (!ast || depth > MAX_NAME_DEPTH) return { refs, ranges };

  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    switch (node.t) {
      case 'ref':
        refs.push({ sheet: node.sheet || null, r: node.r, c: node.c });
        return;
      case 'range':
        ranges.push({
          sheet: node.sheet || null,
          r1: Math.min(node.r1, node.r2),
          c1: Math.min(node.c1, node.c2),
          r2: Math.max(node.r1, node.r2),
          c2: Math.max(node.c1, node.c2),
        });
        return;
      case 'name': {
        const key = String(node.v).toLowerCase();
        const hit = (Array.isArray(names) ? names : []).find(
          (n) => n && typeof n.name === 'string' && n.name.toLowerCase() === key
        );
        if (!hit || typeof hit.refersTo !== 'string') return;
        const sub = collectRefs('=' + hit.refersTo.replace(/^=/, ''), names, ownSheet, depth + 1);
        refs.push(...sub.refs);
        ranges.push(...sub.ranges);
        return;
      }
      case 'bin':
        walk(node.a);
        walk(node.b);
        return;
      case 'un':
      case 'pct':
      case 'intersect':
        walk(node.a);
        return;
      case 'fn':
        for (const a of node.args || []) walk(a);
        return;
      case 'array':
        for (const row of node.rows || []) for (const a of row) walk(a);
        return;
      default:
    }
  };
  walk(ast);
  return { refs, ranges };
}

// 把引用里写的表名解析成实际表对象（不区分大小写）；没有表前缀或找不到都返回 null
function sheetByName(sheets, name) {
  if (!name || !Array.isArray(sheets)) return null;
  const key = String(name).toLowerCase();
  return sheets.find((s) => s && typeof s.name === 'string' && s.name.toLowerCase() === key) || null;
}

// 目标单元格（sheetId, r, c）直接引用的单元格：返回 [{ sheetId, r, c, key }]（去重）
export function precedentsOf(sheets, sheetId, r, c, names = []) {
  const sheet = (sheets || []).find((s) => s && s.id === sheetId);
  if (!sheet) return [];
  const cell = (sheet.cells || {})[keyOf(r, c)];
  const raw = cell && cell.raw;
  const ast = parseRaw(raw);
  if (!ast) return [];
  const { refs, ranges } = collectRefs(ast, names, sheet.name);
  const out = [];
  const seen = new Set();
  const add = (targetSheet, rr, cc) => {
    const id = targetSheet ? targetSheet.id : null;
    const k = `${id}|${rr}|${cc}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ sheetId: id, r: rr, c: cc, key: keyOf(rr, cc), sheetName: targetSheet ? targetSheet.name : null });
  };
  for (const ref of refs) {
    const target = ref.sheet ? sheetByName(sheets, ref.sheet) : sheet;
    if (!target) continue;
    add(target, ref.r, ref.c);
  }
  let budget = MAX_RANGE;
  for (const rg of ranges) {
    const target = rg.sheet ? sheetByName(sheets, rg.sheet) : sheet;
    if (!target) continue;
    for (let rr = rg.r1; rr <= rg.r2 && budget > 0; rr++) {
      for (let cc = rg.c1; cc <= rg.c2 && budget > 0; cc++) {
        add(target, rr, cc);
        budget--;
      }
    }
  }
  return out;
}

// 直接或间接依赖目标单元格的公式格（只看直接引用）：返回 [{ sheetId, r, c, key, sheetName }]
export function dependentsOf(sheets, targetSheetId, r, c, names = []) {
  const targetSheet = (sheets || []).find((s) => s && s.id === targetSheetId);
  if (!targetSheet) return [];
  const targetName = String(targetSheet.name).toLowerCase();
  const out = [];
  for (const sheet of sheets || []) {
    if (!sheet || !sheet.cells) continue;
    for (const key of Object.keys(sheet.cells)) {
      const cell = sheet.cells[key];
      const raw = cell && cell.raw;
      if (typeof raw !== 'string' || !raw.trim().startsWith('=')) continue;
      const ast = parseRaw(raw);
      if (!ast) continue;
      const { refs, ranges } = collectRefs(ast, names, sheet.name);
      // 引用的表：没有前缀或前缀不区分大小写等于目标表名
      const onTarget = (sheetRef) => {
        const nm = sheetRef ? String(sheetRef).toLowerCase() : String(sheet.name).toLowerCase();
        return nm === targetName;
      };
      let hit = refs.some((x) => x.r === r && x.c === c && onTarget(x.sheet));
      if (!hit) {
        hit = ranges.some((x) => r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2 && onTarget(x.sheet));
      }
      if (!hit) continue;
      const pos = sheet.cells[key] && parseKeyOf(key);
      if (!pos) continue;
      out.push({ sheetId: sheet.id, r: pos.r, c: pos.c, key, sheetName: sheet.name });
    }
  }
  return out;
}

function parseKeyOf(key) {
  const m = /^([A-Z]{1,3})(\d+)$/.exec(key);
  if (!m) return null;
  const c = colIndex(m[1]);
  const r = Number(m[2]) - 1;
  return c < 0 || r < 0 ? null : { r, c };
}

// ---------- 逐步求值 ----------

const PREC = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };

// 数值的简短显示：避免 0.30000000000000004 这类浮点尾巴
function numText(v) {
  if (!Number.isFinite(v)) return String(v);
  const r = Math.abs(v) < 1e15 ? Math.round(v * 1e10) / 1e10 : v;
  return String(r);
}

// 把一个求值结果渲染成文字（用于步骤列表和替换后的 AST）
export function valueText(v) {
  if (v === null || v === undefined) return '0';
  if (typeof v === 'number') return numText(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'string') return `"${v}"`;
  if (typeof v === 'object' && typeof v.error === 'string') return v.error;
  if (v && v.__range) {
    const rows = v.rows || [];
    const body = rows.map((row) => row.map((x) => arrayItemText(x)).join(',')).join(';');
    const s = `{${body}}`;
    return s.length > 40 ? s.slice(0, 39) + '…}' : s;
  }
  return String(v);
}
function arrayItemText(x) {
  if (typeof x === 'string') return `"${x}"`;
  return valueText(x);
}

const isLiteral = (n) => !n || n.t === 'num' || n.t === 'str' || n.t === 'bool' || n.t === 'val' || n.t === 'err';

// AST → 公式文本（只用于展示，保留必要的括号）
export function astText(node, parentPrec = 0, rightSide = false, parentOp = '') {
  if (!node) return '';
  switch (node.t) {
    case 'num':
      return numText(node.v);
    case 'str':
      return `"${node.v}"`;
    case 'bool':
      return node.v ? 'TRUE' : 'FALSE';
    case 'err':
      return node.v;
    case 'val':
      return valueText(node.v);
    case 'ref': {
      const cell = (node.absC ? '$' : '') + colName(node.c) + (node.absR ? '$' : '') + (node.r + 1);
      const pfx = node.sheet ? quoteSheetName(node.sheet) + '!' : '';
      return pfx + cell + (node.spill ? '#' : '');
    }
    case 'range': {
      const a = (node.absC1 ? '$' : '') + colName(Math.min(node.c1, node.c2)) + (node.absR1 ? '$' : '') + (Math.min(node.r1, node.r2) + 1);
      const b = (node.absC2 ? '$' : '') + colName(Math.max(node.c1, node.c2)) + (node.absR2 ? '$' : '') + (Math.max(node.r1, node.r2) + 1);
      const pfx = node.sheet ? quoteSheetName(node.sheet) + '!' : '';
      return `${pfx}${a}:${b}`;
    }
    case 'name':
      return node.v;
    case 'array':
      return `{${(node.rows || []).map((row) => row.map((x) => astText(x)).join(',')).join(';')}}`;
    case 'intersect':
      return '@' + astText(node.a, 6);
    case 'pct':
      return astText(node.a, 6) + '%';
    case 'un':
      return node.op + astText(node.a, 6);
    case 'fn':
      return node.name + '(' + (node.args || []).map((a) => astText(a)).join(', ') + ')';
    case 'bin': {
      const p = PREC[node.op] || 0;
      const left = astText(node.a, p, false, node.op);
      const rp = node.op === '-' || node.op === '/' || node.op === '^' ? p + (node.op === '^' ? 0 : 1) : p;
      const right = astText(node.b, rp, true, node.op);
      const body = `${left} ${node.op} ${right}`;
      return p < parentPrec || (rightSide && p === parentPrec && parentOp !== '+') ? `(${body})` : body;
    }
    default:
      return '';
  }
}

// 把 AST 中第一个可求值的子表达式（后序：先子节点，再自身）求值并替换成字面量。
// 返回 { node, step } 或 null（没有可化简的节点）。不修改传入的节点（浅拷贝路径）。
function reduceOnce(root, evalOne) {
  let changed = false;
  let produced = null;
  const visit = (node) => {
    if (!node || typeof node !== 'object') return node;
    if (isLiteral(node)) return node;
    // 先尝试子节点
    let next = node;
    if (node.t === 'bin') {
      const a = visit(node.a);
      const b = visit(node.b);
      if (changed) next = { ...node, a, b };
    } else if (node.t === 'un' || node.t === 'pct' || node.t === 'intersect') {
      const a = visit(node.a);
      if (changed) next = { ...node, a };
    } else if (node.t === 'fn') {
      const args = (node.args || []).map((x) => visit(x));
      if (changed) next = { ...node, args };
    } else if (node.t === 'array') {
      const rows = (node.rows || []).map((row) => row.map((x) => visit(x)));
      if (changed) next = { ...node, rows };
    }
    if (changed) return next;
    // 子节点都不可化简：求值自身
    changed = true;
    produced = evalOne(node);
    return { t: 'val', v: produced };
  };
  const start = visit(root);
  if (!changed) return null;
  return { node: start, value: produced };
}

// 逐步求值：返回 [{ expr, value, formula }]，formula 是替换后整个公式的文本。
// 最多 200 步，超出就停止。
export function buildEvalSteps(cells, rows, cols, opts, formula, r, c) {
  const raw = typeof formula === 'string' ? formula : '';
  const root = parseRaw(raw);
  if (!root) return [];
  const steps = [];
  let cur = root;
  for (let i = 0; i < 200; i++) {
    // 需要先拿到"被求值的节点文本"：在 reduceOnce 前找出第一个要算的节点
    let target = null;
    const locate = (node) => {
      if (!node || typeof node !== 'object' || isLiteral(node)) return false;
      if (node.t === 'bin') {
        if (locate(node.a)) return true;
        if (locate(node.b)) return true;
      } else if (node.t === 'un' || node.t === 'pct' || node.t === 'intersect') {
        if (locate(node.a)) return true;
      } else if (node.t === 'fn') {
        for (const x of node.args || []) if (locate(x)) return true;
      } else if (node.t === 'array') {
        for (const row of node.rows || []) for (const x of row) if (locate(x)) return true;
      }
      target = node;
      return true;
    };
    if (!locate(cur)) break;
    const expr = astText(target);
    const next = reduceOnce(cur, (node) => evaluateAst(cells, rows, cols, opts, node, r, c));
    if (!next) break;
    cur = next.node;
    steps.push({ expr, value: valueText(next.value), formula: astText(cur), done: isLiteral(cur) });
  }
  if (!steps.length) {
    // 整条公式就是字面量（如 =5）：直接给一步结果
    const v = evaluateAst(cells, rows, cols, opts, root, r, c);
    steps.push({ expr: astText(root), value: valueText(v), formula: valueText(v), done: true });
  }
  return steps;
}
