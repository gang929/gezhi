// 查找与替换的纯逻辑：字面量匹配、出现次数、替换、扫描排序、步进索引。
// 不依赖 Vue / DOM / store，可在 Node 里直接测试。
//
// 口径（见 docs/iterations/find-replace/01-requirements.md 4.1）：
// - 只查找「可查找格」：raw 为非空字符串且首字符不是 '=' 的单元格（常量原文，不含公式及其结果）；
// - 查询词、替换词、原文都不 trim、不归一化；* ? ~ . 等一律按普通字符处理，不支持通配符 / 正则；
// - 默认忽略大小写；忽略大小写时「折叠后的文本」只用于判定匹配位置，输出永远从原文切片，
//   并通过「折叠串下标 → 原文下标」的映射处理 İ 这类折叠后长度会变化的字符；
// - 出现次数按从左到右、互不重叠计算；整格匹配时每个命中格算 1 处；
// - 替换一次完成、不递归；替换词原样拼接（不经过 String.prototype.replace，$& / $1 / 反斜杠没有特殊含义）。
import { parseKey } from './utils.js';

// 可查找格：cell.raw 为非空字符串且首字符不是 '='
export function isSearchable(cell) {
  if (!cell || typeof cell !== 'object') return false;
  const raw = cell.raw;
  return typeof raw === 'string' && raw !== '' && raw[0] !== '=';
}

// 折叠文本并记录「折叠串下标 → 原文下标」映射。
// 返回 { text, map }：map 为 null 表示折叠前后等长，下标一一对应（恒等映射）；
// 否则 map[i] 是折叠串第 i 个 UTF-16 单元对应原文的起点，map[text.length] = 原文长度。
function foldText(text, fold) {
  if (!fold) return { text, map: null };
  // 常规情况：逐码点小写后长度不变（每个码点仍是同样多的 UTF-16 单元），
  // 映射是恒等的，直接用整串 toLowerCase 的结果（遵循 JS 的常规小写规则，如希腊语词尾 σ/ς）。
  let changed = false;
  const map = [];
  let out = '';
  for (let i = 0; i < text.length; ) {
    const ch = String.fromCodePoint(text.codePointAt(i));
    const low = ch.toLowerCase();
    if (low.length !== ch.length) changed = true;
    for (let k = 0; k < low.length; k++) map.push(i);
    out += low;
    i += ch.length;
  }
  if (!changed) return { text: text.toLowerCase(), map: null };
  // 长度会变化（如 'İ'.toLowerCase() 是 2 个单元）：改用逐码点折叠串，并按映射把偏移换回原文下标
  if (out.length === text.length) return { text: out, map: null };
  map.push(text.length);
  return { text: out, map };
}

// 整格匹配时判断 raw 是否整体等于 query（按大小写选项）；用整串 toLowerCase，遵循 JS 常规小写规则
function wholeEquals(raw, query, caseSensitive) {
  if (caseSensitive) return raw === query;
  return raw.toLowerCase() === query.toLowerCase();
}

// 在 raw 中找出 query 的所有不重叠出现：返回 [{ start, end }]（原文下标，end 不含）。
// 调用方保证 raw 可查找且 query !== ''。整格匹配时最多一项、覆盖整个 raw。
function findMatches(raw, query, opts) {
  if (opts.wholeCell) {
    return wholeEquals(raw, query, opts.caseSensitive) ? [{ start: 0, end: raw.length }] : [];
  }
  const q = foldText(query, !opts.caseSensitive).text;
  if (q === '') return [];
  const f = foldText(raw, !opts.caseSensitive);
  const hay = f.text;
  const map = f.map;
  const qlen = q.length;
  const out = [];
  let from = 0;
  for (;;) {
    const idx = hay.indexOf(q, from);
    if (idx < 0) break;
    const start = map ? map[idx] : idx;
    const end = map ? map[idx + qlen] : idx + qlen;
    out.push({ start, end });
    from = idx + qlen; // 不重叠：从「匹配起点 + 折叠后查询词长度」继续
  }
  return out;
}

function optionsOf(opts) {
  return {
    caseSensitive: !!(opts && opts.caseSensitive),
    wholeCell: !!(opts && opts.wholeCell),
  };
}

// 出现次数：从左到右、互不重叠；整格匹配时命中为 1，否则为 0。
export function countOccurrences(raw, query, opts) {
  if (typeof raw !== 'string' || raw === '' || raw[0] === '=') return 0;
  if (typeof query !== 'string' || query === '') return 0;
  return findMatches(raw, query, optionsOf(opts)).length;
}

// 替换：返回 { raw, count, changed }。
// count 是命中处数（即使替换后文字与原文相同也计入）；changed 表示结果原文是否真的变了。
export function replaceOccurrences(raw, query, replacement = '', opts) {
  const src = typeof raw === 'string' ? raw : '';
  const none = { raw: src, count: 0, changed: false };
  if (typeof raw !== 'string' || raw === '' || raw[0] === '=') return none;
  if (typeof query !== 'string' || query === '') return none;
  const o = optionsOf(opts);
  const rep = replacement === null || replacement === undefined ? '' : String(replacement);
  if (o.wholeCell) {
    if (!wholeEquals(raw, query, o.caseSensitive)) return none;
    return { raw: rep, count: 1, changed: rep !== raw };
  }
  const matches = findMatches(raw, query, o);
  if (!matches.length) return none;
  // 手工拼接原文切片 + 替换词：替换词里的 $&、$1、反斜杠等都是普通字符，只拼一次、不递归
  let out = '';
  let pos = 0;
  for (const m of matches) {
    out += raw.slice(pos, m.start) + rep;
    pos = m.end;
  }
  out += raw.slice(pos);
  return { raw: out, count: matches.length, changed: out !== raw };
}

// 扫描当前表的单元格，返回命中单元格列表（按行号、列号数值升序）：[{ key, r, c, count }]。
// 空查询、不可查找格（公式格 / 空串 / 仅样式格）都不会命中。
export function scanCells(cells, query, opts) {
  const hits = [];
  if (!cells || typeof cells !== 'object') return hits;
  if (typeof query !== 'string' || query === '') return hits;
  const o = optionsOf(opts);
  for (const key of Object.keys(cells)) {
    const cell = cells[key];
    if (!isSearchable(cell)) continue;
    const count = countOccurrences(cell.raw, query, o);
    if (count <= 0) continue;
    const pos = parseKey(key);
    if (!pos) continue;
    hits.push({ key, r: pos.r, c: pos.c, count });
  }
  // 按 (r, c) 数值排序：不能按地址字符串排（'AZ1' 字典序小于 'B1'，但列号 51 > 1）
  hits.sort((a, b) => a.r - b.r || a.c - b.c);
  return hits;
}

// 下一个 / 上一个命中下标（dir = 1 | -1），首尾循环。
// - hits 为空返回 -1；
// - cursorIndex 有效（有游标）时从游标前进 / 后退一格并循环；
// - 否则以 anchor 所在坐标为参考：向后取第一个严格大于 anchor 的命中，没有则回到第一个；
//   向前取最后一个严格小于 anchor 的命中，没有则绕到最后一个；
// - 单命中且恰在 anchor 时两个方向都回到 0（原地）。
export function stepIndex(hits, { cursorIndex = -1, anchor = null } = {}, dir = 1) {
  const list = Array.isArray(hits) ? hits : [];
  const n = list.length;
  if (n === 0) return -1;
  const d = dir < 0 ? -1 : 1;
  if (Number.isInteger(cursorIndex) && cursorIndex >= 0 && cursorIndex < n) {
    return (cursorIndex + d + n) % n;
  }
  if (!anchor || typeof anchor.r !== 'number' || typeof anchor.c !== 'number') {
    return d > 0 ? 0 : n - 1;
  }
  const ar = anchor.r;
  const ac = anchor.c;
  if (d > 0) {
    for (let i = 0; i < n; i++) {
      const h = list[i];
      if (h.r > ar || (h.r === ar && h.c > ac)) return i;
    }
    return 0;
  }
  for (let i = n - 1; i >= 0; i--) {
    const h = list[i];
    if (h.r < ar || (h.r === ar && h.c < ac)) return i;
  }
  return n - 1;
}
