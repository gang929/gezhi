// 公式编辑辅助的纯分析逻辑（不依赖 Vue / store，便于单测）：
// 1) 参数提示：光标所在的最内层函数调用，以及是第几个参数；
// 2) 括号匹配：光标紧挨着的括号与它配对的位置；
// 3) 自动补全：正在输入的函数名 / 定义名称前缀，返回候选列表。
import { ALL_FUNCTIONS, canonicalFunction, metaOf } from './functionMeta.js';

export const COMMON_FUNCTIONS = [
  'SUM', 'AVERAGE', 'COUNT', 'MAX', 'MIN', 'IF', 'IFS', 'IFERROR', 'ROUND', 'ABS',
  'VLOOKUP', 'XLOOKUP', 'INDEX', 'MATCH', 'SUMIF', 'SUMIFS', 'COUNTIF', 'COUNTIFS',
  'LEFT', 'RIGHT', 'MID', 'LEN', 'TEXT', 'TODAY', 'DATE', 'FILTER', 'SORT', 'UNIQUE',
];

// 补全候选的排列顺序：常用函数在前（如输入 SU 时 SUM 排在 SUBTOTAL 前面），其余按分类与字母序
const COMPLETE_ORDER = [
  ...COMMON_FUNCTIONS.map((n) => metaOf(n)).filter(Boolean),
  ...ALL_FUNCTIONS.filter((f) => !COMMON_FUNCTIONS.includes(f.name)),
];

const isIdStart = (ch) => /[A-Za-z_\u0080-\uFFFF]/.test(ch);
const isIdChar = (ch) => /[A-Za-z0-9_.\u0080-\uFFFF]/.test(ch);
// 函数名 / 名称前缀：字母、数字、下划线、汉字和点（如 STDEV.S、ERROR.TYPE）
const isNameChar = (ch) => /[A-Za-z0-9_.\u0080-\uFFFF]/.test(ch);
// 在 src 中从 end（不含）向前读一个标识符，返回 { start, word }
function readWordBack(src, end) {
  let i = end;
  while (i > 0 && isNameChar(src[i - 1])) i--;
  return { start: i, word: src.slice(i, end) };
}

// 解析前缀 src[0..pos) 里的括号栈；同时判断光标是否在字符串字面量里
function scanPrefix(src, pos) {
  const stack = [];
  let inStr = false;
  for (let i = 0; i < pos; i++) {
    const ch = src[i];
    if (inStr) {
      if (ch === '"') {
        if (src[i + 1] === '"') i++;
        else inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === '(') {
      const { start, word } = readWordBack(src, i);
      // 左边是标识符才是函数调用（例如 SUM( 或 STDEV.S(；前面不能是 '!' 表前缀）
      const isCall = !!word && isIdStart(word[0]) && src[start - 1] !== '!';
      stack.push({ open: i, fn: isCall ? word : null, commas: 0, brace: 0 });
      continue;
    }
    if (ch === ')' || ch === ']') {
      if (stack.length) stack.pop();
      continue;
    }
    if (ch === '{' || ch === '[') {
      if (stack.length) stack[stack.length - 1].brace++;
      continue;
    }
    if (ch === '}' || ch === ']') {
      if (stack.length) stack[stack.length - 1].brace = Math.max(0, stack[stack.length - 1].brace - 1);
      continue;
    }
    if (ch === ',' && stack.length && !stack[stack.length - 1].brace) {
      stack[stack.length - 1].commas++;
    }
  }
  return { stack, inStr };
}

// 找与 index 处括号配对的位置：方向由 '('/'）' 决定；找不到返回 -1
function matchParen(src, index) {
  const ch = src[index];
  if (ch === '(') {
    let depth = 0;
    let inStr = false;
    for (let i = index; i < src.length; i++) {
      const c = src[i];
      if (inStr) {
        if (c === '"') {
          if (src[i + 1] === '"') i++;
          else inStr = false;
        }
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === '(') depth++;
      else if (c === ')') {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }
  if (ch === ')') {
    let depth = 0;
    let inStr = false;
    for (let i = index; i >= 0; i--) {
      const c = src[i];
      // 反向扫描时字符串边界判断不可靠，遇到引号就切换（近似处理，够用于提示）
      if (c === '"' && src[i - 1] !== '"') {
        inStr = !inStr;
        continue;
      }
      if (inStr) continue;
      if (c === ')') depth++;
      else if (c === '(') {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }
  return -1;
}

function bracketInfo(src, pos) {
  let idx = -1;
  if (pos > 0 && (src[pos - 1] === '(' || src[pos - 1] === ')')) idx = pos - 1;
  else if (src[pos] === '(' || src[pos] === ')') idx = pos;
  if (idx < 0) return null;
  const mate = matchParen(src, idx);
  if (mate < 0) return { unmatched: true, open: Math.min(idx, mate), close: Math.max(idx, mate) };
  const open = Math.min(idx, mate);
  const close = Math.max(idx, mate);
  const inner = src.slice(open + 1, close);
  return { open, close, inner: inner.length > 28 ? inner.slice(0, 27) + '…' : inner, truncated: inner.length > 28 };
}

// 分析公式文本与光标位置，返回 { hint, bracket, completion }
// names: [{ name, refersTo }]，用于补全定义名称
export function analyzeFormula(text, caret, names = []) {
  const src = String(text ?? '');
  const pos = Math.max(0, Math.min(typeof caret === 'number' ? caret : src.length, src.length));
  const isFormula = src.trimStart().startsWith('=');
  const { stack, inStr } = scanPrefix(src, pos);

  // 参数提示：最内层括号必须是函数调用
  let hint = null;
  for (let i = stack.length - 1; i >= 0; i--) {
    const top = stack[i];
    if (!top.fn) continue;
    const canon = canonicalFunction(top.fn);
    if (!canon) break;
    const meta = metaOf(canon);
    if (!meta) break;
    hint = { name: canon, index: top.commas, args: meta.args, desc: meta.desc, cat: meta.cat };
    break;
  }

  const bracket = isFormula ? bracketInfo(src, pos) : null;

  // 自动补全：只在公式内、不在字符串里、正在输入名称的一部分时给候选
  let completion = null;
  if (isFormula && !inStr) {
    let start = pos;
    while (start > 0 && isNameChar(src[start - 1])) start--;
    const prefix = src.slice(start, pos);
    const before = start > 0 ? src[start - 1] : '';
    const okStart = prefix && isIdStart(prefix[0]) && before !== '!' && before !== "'";
    // 前面是 '='、'('、','、运算符或空白才当作新标记开头（避免把引用的列字母当函数前缀）
    const prevOk = /[=(,;+\-*/^&<>%\s{:]/.test(before) || before === '';
    if (okStart && prevOk) {
      const up = prefix.toUpperCase();
      const low = prefix.toLowerCase();
      const items = [];
      // 完全匹配的函数不列出（用户可能正要输入 '(' 或继续输入）
      for (const fn of COMPLETE_ORDER) {
        if (!fn.name.startsWith(up)) continue;
        if (fn.name === up) continue;
        items.push({ label: fn.name, kind: 'fn', insert: fn.name + '(', args: fn.args, sig: `${fn.name}(${fn.args.join(', ')})`, desc: fn.desc, cat: fn.cat });
        if (items.length >= 20) break;
      }
      for (const n of Array.isArray(names) ? names : []) {
        if (!n || typeof n.name !== 'string') continue;
        if (!n.name.toLowerCase().startsWith(low)) continue;
        if (n.name.toLowerCase() === low) continue; // 已经写完整了，不再提示
        if (items.length >= 26) break;
        items.push({ label: n.name, kind: 'name', insert: n.name, sig: `名称：${n.refersTo}`, desc: '工作簿中定义的名称', cat: '名称' });
      }
      if (items.length) completion = { start, prefix, items };
    }
  }

  return { hint, bracket, completion, inString: inStr };
}
