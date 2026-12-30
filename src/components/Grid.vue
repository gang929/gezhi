<script setup>
// 表格网格：虚拟渲染（只画看得见的行列）、固定行列标题、选区、键盘操作、行内编辑、复制粘贴、拖拽调列宽、填充柄
import { ref, reactive, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import {
  state,
  ui,
  results,
  selBounds,
  activeCell,
  cfResults,
  moveRange,
  find,
  findHits,
  findAltHits,
  findIndex,
  mergeAt,
  mergeBounds,
  clip,
  ROWS,
  COLS,
  ROW_H,
  DEFAULT_COL_W,
  MIN_COL_W,
  MAX_COL_W,
  MIN_ROW_H,
  MAX_ROW_H,
  MAX_FILL_CELLS,
  colWidthAt,
  setColumnWidth,
  previewColumnWidth,
  rowHeightAt,
  setRowHeight,
  previewRowHeight,
  selectCell,
  moveSelection,
  selectAll,
  startEditing,
  setDraft,
  commitEditing,
  cancelEditing,
  copySelection,
  pasteInternal,
  pasteExternalText,
  applyFormatPainter,
  cancelFormatPainter,
  autoSum,
  clearSelectionContent,
  toggleStyleOnSelection,
  autoFillTo,
  fillBoundsTo,
  undo,
  redo,
  flushSave,
  toast,
  applyBorderToCells,
  clearSelectionFormatting,
  insertRows,
  deleteRows,
  insertCols,
  deleteCols,
  hideRows,
  unhideRows,
  hideCols,
  unhideCols,
  autoFitRows,
  autoFitColumns,
  resetColumnWidths,
  fillDirection,
  fillSelectionFromActive,
  openFormatDialog,
  setRaw,
  hiddenRowMap,
  toggleAutoFilter,
  sortAsc,
  sortDesc,
  openSortDialog,
  openAdvancedFilterDialog,
  openDataValidationDialog,
  openCellsDialog,
  flashFill,
  validationAt,
  listItemsFor,
  setValidatedValue,
  invalidMap,
} from '../stores/workbook.js';
import { colName, keyOf, clamp, displayOf, cycleRefAt } from '../core/utils.js';
import { attachEditor, updateAssist, assistKey, closeAssist } from '../core/assist.js';
import { gridBridge, dismissPanels } from '../core/bridge.js';
import ContextMenu from './ContextMenu.vue';
import FilterMenu from './FilterMenu.vue';

const scrollEl = ref(null);
const colHeadsInner = ref(null);
const rowHeadsInner = ref(null);
const editorEl = ref(null);

// 滚动容器当前的可视窗口（相对表格内容左上角）
const view = reactive({ top: 0, left: 0, width: 600, height: 400 });

// ---------- 几何：列宽前缀和（隐藏列宽度按 0 计） ----------
const offsets = computed(() => {
  const out = new Array(COLS + 1);
  out[0] = 0;
  const hidden = state.hiddenCols;
  for (let c = 0; c < COLS; c++) out[c + 1] = out[c] + (hidden[c] ? 0 : (state.colWidths[c] || DEFAULT_COL_W));
  return out;
});
const totalW = computed(() => offsets.value[COLS]);

// ---------- 几何：行高前缀和（隐藏行高度按 0 计） ----------
const rowOffsets = computed(() => {
  const out = new Array(ROWS + 1);
  out[0] = 0;
  const heights = state.rowHeights;
  const hidden = hiddenRowMap.value;
  for (let r = 0; r < ROWS; r++) out[r + 1] = out[r] + (hidden[r] ? 0 : (heights[r] || ROW_H));
  return out;
});
const totalH = computed(() => rowOffsets.value[ROWS]);

// ---------- 冻结窗格 ----------
// fr / fc：冻结的行数 / 列数；frozenH / frozenW：冻结区在视口里占的高度 / 宽度。
// 冻结格仍然渲染在同一个滚动容器里，只是位置补偿了当前滚动量（或标题条 / 叠加层同理），
// 所以不需要第二个滚动容器，选区、编辑器、填充柄也共用同一套几何。
const fr = computed(() => clamp(state.frozenRows || 0, 0, ROWS - 1));
const fc = computed(() => clamp(state.frozenCols || 0, 0, COLS - 1));
const frozenH = computed(() => rowOffsets.value[fr.value]);
const frozenW = computed(() => offsets.value[fc.value]);

// 冻结区内的元素（冻结格、选区叠加层、手柄、编辑器、分隔线等）用 CSS 粘性定位：
// 冻结轴把内容坐标同时写进 left/top（吸附位置）与 margin-left/top（未吸附时的内容坐标），
// 非冻结轴只用 margin 定位，让它随内容正常滚动。
// 这样浏览器在滚动（包括拖动滚动条）的同一帧就固定住冻结元素，不依赖 scroll 事件后的 view 补偿，不会闪动。
function freezeCss(left, top, x, y) {
  if (!x && !y) return { left: left + 'px', top: top + 'px' };
  const css = { marginLeft: left + 'px', marginTop: top + 'px' };
  if (x) css.left = left + 'px';
  if (y) css.top = top + 'px';
  return css;
}
// 冻结元素的 class：is-frozen 负责粘性定位；is-frozen-x / -y 标出冻结轴，
// 只冻结一个轴的叠加层层级较低（滚进左上角会被双冻结格盖住），双冻结的叠加层才提到最高层。
function freezeClass(x, y) {
  return { 'is-frozen': !!(x || y), 'is-frozen-x': !!x, 'is-frozen-y': !!y };
}

// ---------- 可见行列（多画两行一列，滚动时不露白；冻结行列单独列出） ----------
// 返回 { first, last, frozenLast }：冻结行 / 列为 0..frozenLast（-1 表示没有），
// 非冻结行列的可见范围为 first..last（不含冻结部分，且从冻结区下方 / 右侧开始）。
const visibleRows = computed(() => {
  const f = fr.value;
  const offs = rowOffsets.value;
  const top = view.top;
  const h = view.height;
  const fh = offs[f];
  let frozenLast = -1;
  for (let r = 0; r < f; r++) {
    if (offs[r] >= h) break;
    if (offs[r + 1] > offs[r]) frozenLast = r;
  }
  let first = f;
  while (first < ROWS - 1 && offs[first + 1] <= top + fh) first++;
  first = clamp(first - 2, f, ROWS - 1);
  let last = first;
  while (last < ROWS - 1 && offs[last] < top + h) last++;
  last = clamp(last + 2, first, ROWS - 1);
  return { first, last, frozenLast };
});

const visibleCols = computed(() => {
  const f = fc.value;
  const offs = offsets.value;
  const left = view.left;
  const fw = offs[f];
  const right = left + view.width;
  let frozenLast = -1;
  for (let c = 0; c < f; c++) {
    if (offs[c] >= view.width) break;
    if (offs[c + 1] > offs[c]) frozenLast = c;
  }
  let first = f;
  while (first < COLS - 1 && offs[first + 1] <= left + fw) first++;
  let last = first;
  while (last < COLS - 1 && offs[last] < right) last++;
  return { first: Math.max(f, first - 1), last: Math.min(COLS - 1, last + 1), frozenLast };
});

const colHeads = computed(() => {
  const offs = offsets.value;
  const b = selBounds.value;
  const vc = visibleCols.value;
  const hidden = state.hiddenCols;
  const list = [];
  for (let c = 0; c <= vc.frozenLast; c++) {
    if (hidden[c]) continue;
    list.push({ c, name: colName(c), left: offs[c] + view.left, width: offs[c + 1] - offs[c], active: c >= b.c1 && c <= b.c2, frozen: true });
  }
  for (let c = vc.first; c <= vc.last; c++) {
    if (hidden[c]) continue;
    list.push({ c, name: colName(c), left: offs[c], width: offs[c + 1] - offs[c], active: c >= b.c1 && c <= b.c2, frozen: false });
  }
  return list;
});

const rowHeads = computed(() => {
  const b = selBounds.value;
  const vr = visibleRows.value;
  const offs = rowOffsets.value;
  const hidden = hiddenRowMap.value;
  const list = [];
  for (let r = 0; r <= vr.frozenLast; r++) {
    if (hidden[r]) continue;
    list.push({ r, top: offs[r] + view.top, height: offs[r + 1] - offs[r], active: r >= b.r1 && r <= b.r2, frozen: true });
  }
  for (let r = vr.first; r <= vr.last; r++) {
    if (hidden[r]) continue;
    list.push({ r, top: offs[r], height: offs[r + 1] - offs[r], active: r >= b.r1 && r <= b.r2, frozen: false });
  }
  return list;
});

// 边框样式 → 内联 CSS（四边 + 斜线；斜线用线性渐变画）
const BORDER_CSS = {
  thin: [1, 'solid'],
  medium: [2, 'solid'],
  thick: [3, 'solid'],
  dashed: [1, 'dashed'],
  dotted: [1, 'dotted'],
  double: [3, 'double'],
};
function sideBorderCss(v) {
  if (!v || !BORDER_CSS[v.s]) return null;
  const [w, st] = BORDER_CSS[v.s];
  return `${w}px ${st} ${v.c || '#1b2a23'}`;
}
function borderCssOf(bd) {
  if (!bd) return null;
  const out = {};
  const map = [
    ['borderTop', bd.t],
    ['borderRight', bd.r],
    ['borderBottom', bd.b],
    ['borderLeft', bd.l],
  ];
  for (const [prop, v] of map) {
    const css = sideBorderCss(v);
    if (css) out[prop] = css;
  }
  if (bd.d) {
    const col = bd.d.c || '#1b2a23';
    const angle = bd.d.dir === 'up' ? 'to bottom right' : 'to top right';
    out.backgroundImage = `linear-gradient(${angle}, transparent calc(50% - 0.7px), ${col} calc(50% - 0.7px), ${col} calc(50% + 0.7px), transparent calc(50% + 0.7px))`;
  }
  return Object.keys(out).length ? out : null;
}

// ---------- 可见单元格 ----------
const cells = computed(() => {
  const res = results.value;
  const offs = offsets.value;
  const ro = rowOffsets.value;
  const vr = visibleRows.value;
  const vc = visibleCols.value;
  const ed = ui.editing;
  const merges = state.merges;
  const cfMap = cfResults.value;
  const hiddenRows = hiddenRowMap.value;
  const hiddenCols = state.hiddenCols;
  const showFormulas = ui.showFormulas;
  const errRule = !!(ui.errorRules && ui.errorRules.errors);
  const rows = [];
  for (let r = 0; r <= vr.frozenLast; r++) {
    if (hiddenRows[r]) continue;
    rows.push({ r, top: ro[r], height: ro[r + 1] - ro[r], frozen: true });
  }
  for (let r = vr.first; r <= vr.last; r++) {
    if (hiddenRows[r]) continue;
    rows.push({ r, top: ro[r], height: ro[r + 1] - ro[r], frozen: false });
  }
  const cols = [];
  for (let c = 0; c <= vc.frozenLast; c++) {
    if (hiddenCols[c]) continue;
    cols.push({ c, left: offs[c], width: offs[c + 1] - offs[c], frozen: true });
  }
  for (let c = vc.first; c <= vc.last; c++) {
    if (hiddenCols[c]) continue;
    cols.push({ c, left: offs[c], width: offs[c + 1] - offs[c], frozen: false });
  }
  // 合并区只渲染锚点格（按整块宽高），被覆盖的格跳过，点选由锚点格命中
  const hidden = new Set();
  const anchors = new Set();
  for (const m of merges) {
    anchors.add(m.r1 + ',' + m.c1);
    for (let r = m.r1; r <= m.r2; r++) {
      for (let c = m.c1; c <= m.c2; c++) if (r !== m.r1 || c !== m.c1) hidden.add(r + ',' + c);
    }
  }
  const list = [];
  // rowFrozen / colFrozen 分别标记单元格是否位于冻结行带 / 冻结列带。
  // 冻结格用粘性定位固定在视口，层级高于所有非冻结格（见 main.css 的冻结层级），
  // 所以只冻结行 / 只冻结列的格滚进另一条冻结带时会被自然盖住，不用再按滚动量裁剪。
  const push = (r, c, left, top, width, height, rowFrozen, colFrozen, merged) => {
    const key = keyOf(r, c);
    const cell = state.cells[key];
    const style = (cell && cell.style) || null;
    const rawText = cell && typeof cell.raw === 'string' ? cell.raw : '';
    const isFormula = /^\s*=/.test(rawText);
    // 显示公式时：公式格显示原文；没有原文的溢出格留空（不显示计算结果）
    let out;
    if (showFormulas && isFormula) out = { text: rawText, kind: 'text' };
    else if (showFormulas && !rawText && res[key]) out = { text: '', kind: 'empty' };
    else out = displayOf(res[key], style && style.fmt);
    const hasFill = !!(style && style.fill);
    const cf = cfMap[key] || null;
    const ink = (cf && cf.color) || (style && style.color);
    const family = (style && style.font) || state.defaultFont.font;
    const size = (style && style.size) || state.defaultFont.size;
    list.push({
      key,
      r,
      c,
      text: out.text,
      kind: out.kind,
      style,
      frozen: rowFrozen || colFrozen,
      frozenX: colFrozen,
      frozenY: rowFrozen,
      merged,
      left,
      top,
      width,
      height,
      cfBold: !!(cf && cf.bold),
      errCheck: errRule && isFormula && !!(res[key] && res[key].error),
      editing: !!(ed && ed.r === r && ed.c === c),
      css: {
        ...freezeCss(left, top, colFrozen, rowFrozen),
        width: width + 'px',
        height: height + 'px',
        ...(family ? { fontFamily: family } : null),
        ...(size && size !== 13 ? { fontSize: size + 'px' } : null),
        ...(ink ? { color: ink } : null),
        ...(cf && cf.fill ? { background: cf.fill } : hasFill ? { background: style.fill } : null),
        ...(borderCssOf(style && style.border) || null),
      },
    });
  };
  for (const row of rows) {
    for (const col of cols) {
      const tag = row.r + ',' + col.c;
      if (hidden.has(tag) || anchors.has(tag)) continue;
      push(row.r, col.c, col.left, row.top, col.width, row.height, row.frozen, col.frozen, false);
    }
  }
  const firstRow = rows.length ? rows[0].r : 0;
  const lastRow = rows.length ? rows[rows.length - 1].r : -1;
  const firstCol = cols.length ? cols[0].c : 0;
  const lastCol = cols.length ? cols[cols.length - 1].c : -1;
  for (const m of merges) {
    if (m.r2 < firstRow || m.r1 > lastRow || m.c2 < firstCol || m.c1 > lastCol) continue;
    const rf = m.r1 <= vr.frozenLast;
    const cf = m.c1 <= vc.frozenLast;
    push(m.r1, m.c1, offs[m.c1], ro[m.r1], offs[m.c2 + 1] - offs[m.c1], ro[m.r2 + 1] - ro[m.r1], rf, cf, true);
  }
  // 相邻两格在同一条公共边上画了完全相同的边框（如「所有框线」）时，只保留左格 / 上格那条，
  // 否则右边 / 下边格的内边框紧贴着再画一遍，中间线变成双倍宽
  const byKey = new Map();
  for (const it of list) byKey.set(it.key, it);
  const sameSide = (a, b) => !!(a && b && a.s === b.s && (a.c || '#1b2a23') === (b.c || '#1b2a23'));
  for (const it of list) {
    const bd = it.style && it.style.border;
    if (!bd) continue;
    const leftN = byKey.get(keyOf(it.r, it.c - 1));
    const topN = byKey.get(keyOf(it.r - 1, it.c));
    const nbdL = leftN && leftN.style && leftN.style.border;
    const nbdT = topN && topN.style && topN.style.border;
    const dropL = !!(nbdL && sameSide(bd.l, nbdL.r));
    const dropT = !!(nbdT && sameSide(bd.t, nbdT.b));
    if (!dropL && !dropT) continue;
    const next = { ...bd };
    if (dropL) {
      delete next.l;
      delete it.css.borderLeft;
    }
    if (dropT) {
      delete next.t;
      delete it.css.borderTop;
    }
    Object.assign(it.css, borderCssOf(next) || {});
  }
  return list;
});

// 自动筛选表头上的漏斗按钮：只在可见的筛选列上渲染，位置跟单元格一致（含冻结补偿）
const filterButtons = computed(() => {
  const f = state.filter;
  if (!f || f.kind !== 'auto') return [];
  const offs = offsets.value;
  const ro = rowOffsets.value;
  const vc = visibleCols.value;
  const vr = visibleRows.value;
  const hiddenCols = state.hiddenCols;
  const hidden = hiddenRowMap.value;
  if (hidden[f.r1]) return [];
  const frozenRow = f.r1 <= vr.frozenLast;
  const rowVisible = frozenRow || (f.r1 >= vr.first && f.r1 <= vr.last);
  if (!rowVisible) return [];
  const top = ro[f.r1];
  const h = ro[f.r1 + 1] - ro[f.r1];
  const list = [];
  for (let c = f.c1; c <= f.c2; c++) {
    if (hiddenCols[c]) continue;
    const frozenCol = c <= vc.frozenLast;
    const colVisible = frozenCol || (c >= vc.first && c <= vc.last);
    if (!colVisible) continue;
    const left = offs[c];
    const w = offs[c + 1] - offs[c];
    if (w < 24) continue;
    const btnLeft = left + w - 21;
    const btnTop = top + Math.max(2, (h - 18) / 2);
    list.push({
      c,
      left: btnLeft,
      top: btnTop,
      frozenX: frozenCol,
      frozenY: frozenRow,
      css: freezeCss(btnLeft, btnTop, frozenCol, frozenRow),
      active: !!(f.criteria && f.criteria[c]),
    });
  }
  return list;
});

const filterMenu = ref(null);
let filterSeq = 0;
const filterMenuOpenCol = computed(() => (filterMenu.value ? filterMenu.value.col : -1));
function onFilterBtn(e, c) {
  const el = e && e.currentTarget;
  const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 100, bottom: 100 };
  if (filterMenu.value && filterMenu.value.col === c) {
    filterMenu.value = null;
    return;
  }
  filterSeq += 1;
  filterMenu.value = { key: filterSeq, col: c, x: rect.left, y: rect.bottom + 2 };
}
function closeFilterMenu() {
  filterMenu.value = null;
}

// ---------- 数据验证：序列下拉、输入提示、无效数据红圈 ----------
const activeRect = computed(() => {
  const r = ui.anchor.r;
  const c = ui.anchor.c;
  if (hiddenRowMap.value[r] || state.hiddenCols[c]) return null;
  const vr = visibleRows.value;
  const vc = visibleCols.value;
  const rowFrozen = r <= vr.frozenLast;
  const rowVisible = rowFrozen || (r >= vr.first && r <= vr.last);
  const colFrozen = c <= vc.frozenLast;
  const colVisible = colFrozen || (c >= vc.first && c <= vc.last);
  if (!rowVisible || !colVisible) return null;
  const offs = offsets.value;
  const ro = rowOffsets.value;
  return {
    left: offs[c],
    top: ro[r],
    width: offs[c + 1] - offs[c],
    height: ro[r + 1] - ro[r],
    frozenX: colFrozen,
    frozenY: rowFrozen,
  };
});

const activeDvRule = computed(() => validationAt(ui.anchor.r, ui.anchor.c));
const dvListItems = computed(() => {
  const rule = activeDvRule.value;
  return rule && rule.type === 'list' ? listItemsFor(rule) : [];
});
const dvListBtn = computed(() => {
  const rc = activeRect.value;
  const rule = activeDvRule.value;
  if (!rc || !rule || rule.type !== 'list' || ui.editing || !dvListItems.value.length) return null;
  if (rc.width < 34 || rc.height < 16) return null;
  const left = rc.left + rc.width - 18;
  const top = rc.top + Math.max(1, Math.round((rc.height - 16) / 2));
  return {
    frozenX: rc.frozenX,
    frozenY: rc.frozenY,
    style: freezeCss(left, top, rc.frozenX, rc.frozenY),
  };
});
const dvMenu = ref(null);
function onDvListBtn(e) {
  if (dvMenu.value) {
    dvMenu.value = null;
    return;
  }
  const el = e && e.currentTarget;
  const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 100, bottom: 100 };
  const width = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1024;
  dvMenu.value = { x: Math.max(8, Math.min(rect.left - 140, width - 180)), y: rect.bottom + 2 };
}
function pickDvItem(item) {
  const r = ui.anchor.r;
  const c = ui.anchor.c;
  dvMenu.value = null;
  setValidatedValue(r, c, item);
  focus();
}
function onDocPointerDown(e) {
  if (!dvMenu.value) return;
  const t = e.target;
  if (t && t.closest && (t.closest('.dv-list-menu') || t.closest('.dv-list-btn'))) return;
  dvMenu.value = null;
}
const dvPrompt = computed(() => {
  if (ui.editing) return null;
  const rule = activeDvRule.value;
  const rc = activeRect.value;
  if (!rule || !rc || rule.showInput === false) return null;
  if (!rule.title && !rule.message) return null;
  return {
    title: rule.title,
    message: rule.message,
    frozenX: rc.frozenX,
    frozenY: rc.frozenY,
    style: freezeCss(rc.left, rc.top + rc.height + 4, rc.frozenX, rc.frozenY),
  };
});
const invalidCircles = computed(() => {
  if (!ui.circleInvalid) return [];
  const map = invalidMap.value;
  if (!Object.keys(map).length) return [];
  return cells.value
    .filter((cell) => map[cell.key])
    .map((cell) => ({
      key: cell.key,
      frozenX: cell.frozenX,
      frozenY: cell.frozenY,
      style: { ...freezeCss(cell.left, cell.top, cell.frozenX, cell.frozenY), width: cell.width + 'px', height: cell.height + 'px' },
    }));
});
watch(
  () => ui.anchor.r + ',' + ui.anchor.c,
  () => {
    dvMenu.value = null;
  }
);

// 查找命中高亮：只标当前工作表上的命中格；当前游标格单独一类。查找栏关闭后不显示。
const findHitKeys = computed(() => {
  const set = new Set();
  if (!find.open) return set;
  const sid = state.activeSheetId;
  for (const h of findHits.value) {
    if (!h.sheetId || h.sheetId === sid) set.add(h.key);
  }
  return set;
});
const findCurrentKey = computed(() => {
  if (!find.open) return '';
  const i = findIndex.value;
  if (i < 0) return '';
  const h = findHits.value[i];
  if (!h || (h.sheetId && h.sheetId !== state.activeSheetId)) return '';
  return h.key;
});
// 当前内容类型 0 命中、但其他内容类型里有匹配时，把这些格先画上虚框（查找栏提示出现时表格立即可见）
const findAltKeys = computed(() => {
  const set = new Set();
  if (!find.open || findHits.value.length > 0) return set;
  const sid = state.activeSheetId;
  for (const h of findAltHits.value) {
    if (!h.sheetId || h.sheetId === sid) set.add(h.key);
  }
  return set;
});

function cellClass(cell) {
  const st = cell.style || {};
  const al = st.align || (cell.kind === 'number' ? 'right' : cell.kind === 'bool' || cell.kind === 'error' ? 'center' : 'left');
  return [
    'cell',
    'cell-' + cell.kind,
    'al-' + al,
    {
      'is-bold': st.bold || cell.cfBold,
      'is-italic': st.italic,
      'is-underline': st.underline,
      'is-strike': st.strike,
      'is-super': st.script === 'super',
      'is-sub': st.script === 'sub',
      'is-wrap': !!(st.wrap || (cell.text && String(cell.text).includes('\n'))),
      'is-valign-top': st.valign === 'top',
      'is-valign-middle': st.valign === 'middle',
      'is-valign-bottom': st.valign === 'bottom',
      'is-editing': cell.editing,
      'is-frozen': cell.frozen,
      'is-frozen-x': cell.frozenX,
      'is-frozen-y': cell.frozenY,
      'is-merged': cell.merged,
      'is-find-hit': findHitKeys.value.has(cell.key),
      'is-find-current': findCurrentKey.value === cell.key,
      'is-find-alt-hit': findAltKeys.value.has(cell.key),
      'is-err-check': !!cell.errCheck,
    },
  ];
}

// 公式追踪高亮框：把当前表里被追踪到的单元格（引用 / 从属 / 错误来源）画成半透明矩形
const traceRects = computed(() => {
  const t = ui.trace;
  if (!t || !t.cells || !t.cells.length) return [];
  if (t.sheetId !== state.activeSheetId) return [];
  const offs = offsets.value;
  const ro = rowOffsets.value;
  const vr = visibleRows.value;
  const vc = visibleCols.value;
  const hiddenRows = hiddenRowMap.value;
  const hiddenCols = state.hiddenCols || {};
  const out = [];
  const seen = new Set();
  for (const cell of t.cells) {
    if (!cell || cell.sheetId !== state.activeSheetId) continue;
    const { r, c } = cell;
    if (r < 0 || c < 0 || r >= ROWS || c >= COLS) continue;
    if (hiddenRows[r] || hiddenCols[c]) continue;
    const rowVis = r <= vr.frozenLast || (r >= vr.first && r <= vr.last);
    const colVis = c <= vc.frozenLast || (c >= vc.first && c <= vc.last);
    if (!rowVis || !colVis) continue;
    const k = r + ',' + c;
    if (seen.has(k)) continue;
    seen.add(k);
    const frozenRow = r <= vr.frozenLast;
    const frozenCol = c <= vc.frozenLast;
    const left = offs[c];
    const top = ro[r];
    const width = offs[c + 1] - offs[c];
    const height = ro[r + 1] - ro[r];
    out.push({
      key: k + '-' + t.kind,
      frozenX: frozenCol,
      frozenY: frozenRow,
      css: { ...freezeCss(left, top, frozenCol, frozenRow), width: width + 'px', height: height + 'px' },
    });
  }
  return out;
});

// ---------- 选区与叠加层 ----------
// 把矩形区域按冻结边界切成最多 4 块：冻结行带 × 冻结列带，各块分别用粘性定位固定。
// 先输出非冻结块、再输出冻结块，同层级时冻结块画在上面；非冻结块滚进冻结区会被冻结格 / 冻结块盖住。
function bandBoxes(r1, c1, r2, c2) {
  const f = fr.value;
  const g = fc.value;
  const offs = offsets.value;
  const ro = rowOffsets.value;
  const rowBands = [];
  const nr1 = Math.max(r1, f);
  if (nr1 <= r2) rowBands.push([nr1, r2, false]);
  if (r1 < f) rowBands.push([r1, Math.min(r2, f - 1), true]);
  const colBands = [];
  const nc1 = Math.max(c1, g);
  if (nc1 <= c2) colBands.push([nc1, c2, false]);
  if (c1 < g) colBands.push([c1, Math.min(c2, g - 1), true]);
  const out = [];
  for (const [ra, rb, rf] of rowBands) {
    for (const [ca, cb, cf] of colBands) {
      const left = offs[ca];
      const top = ro[ra];
      const css = {
        ...freezeCss(left, top, cf, rf),
        width: offs[cb + 1] - offs[ca] + 'px',
        height: ro[rb + 1] - ro[ra] + 'px',
      };
      out.push({ key: `${ra}-${rb}-${ca}-${cb}`, frozenX: cf, frozenY: rf, css });
    }
  }
  return out;
}

const isRange = computed(() => {
  const b = selBounds.value;
  return b.r1 !== b.r2 || b.c1 !== b.c2;
});
const selBoxes = computed(() => {
  const b = mergeBounds(selBounds.value.r1, selBounds.value.c1, selBounds.value.r2, selBounds.value.c2);
  return bandBoxes(b.r1, b.c1, b.r2, b.c2);
});
const activeBoxes = computed(() => {
  const m = mergeAt(ui.anchor.r, ui.anchor.c);
  return m ? bandBoxes(m.r1, m.c1, m.r2, m.c2) : bandBoxes(ui.anchor.r, ui.anchor.c, ui.anchor.r, ui.anchor.c);
});

// 复制 / 剪切后，源区域显示流动虚线（滚出视野时不渲染）
const antsBoxes = computed(() => {
  const d = clip.data;
  if (!d) return [];
  const vr = visibleRows.value;
  const vc = visibleCols.value;
  const rowHit = d.r1 <= vr.frozenLast || (d.r1 <= vr.last + 2 && d.r2 >= vr.first - 2);
  const colHit = d.c1 <= vc.frozenLast || (d.c1 <= vc.last + 1 && d.c2 >= vc.first - 1);
  if (!rowHit || !colHit) return [];
  return bandBoxes(d.r1, d.c1, d.r2, d.c2);
});

// ---------- 填充柄 ----------
// 选区右下角的小方块：拖到哪就把选区里的内容/序列填到哪，拖动中显示虚线预览框。
// 正编辑单元格、正在调列宽、选区过大或正在拖动时不显示手柄。
const fill = reactive({ on: false, r: 0, c: 0 });
const showFillHandle = computed(() => {
  if (ui.editing || resize.on || rowResize.on || fill.on) return false;
  const b = selBounds.value;
  return (b.r2 - b.r1 + 1) * (b.c2 - b.c1 + 1) < MAX_FILL_CELLS;
});
const fillHandle = computed(() => {
  const b = mergeBounds(selBounds.value.r1, selBounds.value.c1, selBounds.value.r2, selBounds.value.c2);
  // 选区右下角在哪一行 / 列：落在冻结区里时手柄也要跟着冻结
  const frow = b.r2 < fr.value;
  const fcol = b.c2 < fc.value;
  return {
    frozenX: fcol,
    frozenY: frow,
    style: freezeCss(offsets.value[b.c2 + 1], rowOffsets.value[b.r2 + 1], fcol, frow),
  };
});
// ---------- 拖动移动选区 ----------
// 选区左上角的小圆点手柄：按住拖到目标位置后松手，整块内容（含公式与样式）平移过去。
const move = reactive({ on: false, dr: 0, dc: 0, r: 0, c: 0 });
const moveBounds = computed(() => mergeBounds(selBounds.value.r1, selBounds.value.c1, selBounds.value.r2, selBounds.value.c2));
const showMoveHandle = computed(() => !ui.editing && !resize.on && !rowResize.on && !fill.on && !move.on);
const moveHandle = computed(() => {
  const b = moveBounds.value;
  const frow = b.r1 < fr.value;
  const fcol = b.c1 < fc.value;
  return {
    frozenX: fcol,
    frozenY: frow,
    style: freezeCss(offsets.value[b.c1] - 9, rowOffsets.value[b.r1] - 9, fcol, frow),
  };
});
const movePreviewBoxes = computed(() => {
  if (!move.on) return [];
  const b = moveBounds.value;
  const r1 = b.r1 + move.dr;
  const c1 = b.c1 + move.dc;
  const r2 = b.r2 + move.dr;
  const c2 = b.c2 + move.dc;
  if (r1 < 0 || c1 < 0 || r2 >= ROWS || c2 >= COLS) return [];
  return bandBoxes(r1, c1, r2, c2);
});
let moveTracking = false;
function startMove(e) {
  if (e.button !== undefined && e.button !== 0) return;
  if (ui.editing) commitEditing(0);
  const b = moveBounds.value;
  move.on = true;
  move.r = b.r1;
  move.c = b.c1;
  move.dr = 0;
  move.dc = 0;
  focus();
  if (!moveTracking) {
    moveTracking = true;
    window.addEventListener('pointermove', onMoveMove);
    window.addEventListener('pointerup', onMoveUp);
    window.addEventListener('pointercancel', onMoveUp);
  }
}
function onMoveMove(e) {
  if (!move.on) return;
  const el = scrollEl.value;
  if (!el) return;
  const pos = pointerToCell(e);
  if (!pos) return;
  move.dr = pos.r - move.r;
  move.dc = pos.c - move.c;
  autoScrollWhileDragging(e, el.getBoundingClientRect());
}
function onMoveUp(e) {
  if (!move.on) return;
  move.on = false;
  if (moveTracking) {
    moveTracking = false;
    window.removeEventListener('pointermove', onMoveMove);
    window.removeEventListener('pointerup', onMoveUp);
    window.removeEventListener('pointercancel', onMoveUp);
  }
  const dr = move.dr;
  const dc = move.dc;
  move.dr = 0;
  move.dc = 0;
  if (e && e.type === 'pointercancel') return;
  suppressClick = Date.now();
  if (!dr && !dc) return;
  const b = moveBounds.value;
  moveRange(b.r1, b.c1, b.r2, b.c2, dr, dc);
  focus();
}

// 拖动中可落点的范围（目标在选区内/超上限时为 null，不画预览框；跨冻结区时可能拆成多块）
const fillPreviewBoxes = computed(() => {
  if (!fill.on) return [];
  const t = fillBoundsTo(fill.r, fill.c);
  return t ? bandBoxes(t.r1, t.c1, t.r2, t.c2) : [];
});

// 估算编辑框宽度：中文按 2 个字符宽算，至少和单元格一样宽
function textWidthOf(text) {
  let w = 0;
  for (const ch of String(text)) w += ch.codePointAt(0) > 0x2e7f ? 14.5 : 8.4;
  return w;
}
const editorWrap = computed(() => {
  const ed = ui.editing;
  if (!ed) return false;
  const cell = state.cells[keyOf(ed.r, ed.c)];
  const st = (cell && cell.style) || {};
  return !!(st.wrap || String(ed.draft).includes('\n'));
});
const editorStyle = computed(() => {
  const ed = ui.editing;
  if (!ed) return null;
  const offs = offsets.value;
  const ro = rowOffsets.value;
  const m = mergeAt(ed.r, ed.c);
  const c2 = m ? m.c2 : ed.c;
  const r2 = m ? m.r2 : ed.r;
  const cellW = offs[c2 + 1] - offs[ed.c];
  const wrapOn = editorWrap.value;
  const w = wrapOn ? cellW : Math.max(cellW, textWidthOf(ed.draft) + 34);
  const left = offs[ed.c];
  const top = ro[ed.r];
  const cell = state.cells[keyOf(ed.r, ed.c)];
  const st = (cell && cell.style) || {};
  const family = st.font || state.defaultFont.font;
  const size = st.size || state.defaultFont.size;
  return {
    ...freezeCss(left, top, ed.c < fc.value, ed.r < fr.value),
    width: w + 'px',
    height: ro[r2 + 1] - ro[ed.r] + 'px',
    ...(family ? { fontFamily: family } : null),
    ...(size && size !== 13 ? { fontSize: size + 'px' } : null),
  };
});

const editorFreeze = computed(() => {
  const ed = ui.editing;
  return ed ? freezeClass(ed.c < fc.value, ed.r < fr.value) : {};
});

// ---------- 滚动与尺寸 ----------
function syncView() {
  const el = scrollEl.value;
  if (!el) return;
  view.top = el.scrollTop;
  view.left = el.scrollLeft;
}

// 把单元格滚进视野（最小滚动）。冻结的行 / 列始终可见，不需要滚动；
// 非冻结的行 / 列要避开被冻结区占住的视口边缘。
function revealCell(r, c) {
  const el = scrollEl.value;
  if (!el || r < 0 || c < 0 || r >= ROWS || c >= COLS) return;
  // 合并区按整块范围滚动，保证整块（至少其右下角）能露出来
  const mm = mergeAt(r, c);
  if (mm) { r = mm.r2; c = mm.c2; }
  const offs = offsets.value;
  const ro = rowOffsets.value;
  const f = fr.value;
  const g = fc.value;
  const fh = ro[f];
  const fw = offs[g];
  let sl = el.scrollLeft;
  let st = el.scrollTop;
  if (c >= g) {
    const left = offs[c];
    const right = offs[c + 1];
    if (left < sl + fw) sl = left - fw;
    else if (right > sl + el.clientWidth) sl = right - el.clientWidth;
  }
  if (r >= f) {
    const top = ro[r];
    const bottom = ro[r + 1];
    if (top < st + fh) st = top - fh;
    else if (bottom > st + el.clientHeight) st = bottom - el.clientHeight;
  }
  sl = clamp(sl, 0, Math.max(0, el.scrollWidth - el.clientWidth));
  st = clamp(st, 0, Math.max(0, el.scrollHeight - el.clientHeight));
  if (sl !== el.scrollLeft || st !== el.scrollTop) {
    el.scrollLeft = sl;
    el.scrollTop = st;
    syncView();
  }
}

let ro = null;
function measure() {
  const el = scrollEl.value;
  if (!el) return;
  view.width = el.clientWidth;
  view.height = el.clientHeight;
}

function focus() {
  const el = scrollEl.value;
  if (!el) return;
  if (ui.editing && ui.editing.focus) {
    if (editorEl.value) editorEl.value.focus({ preventScroll: true });
    return;
  }
  el.focus({ preventScroll: true });
}

onMounted(() => {
  measure();
  syncView();
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(measure);
    ro.observe(scrollEl.value);
  }
  gridBridge.reveal = revealCell;
  gridBridge.focus = focus;
  window.addEventListener('pointerdown', onDocPointerDown, true);
  nextTick(() => revealCell(ui.anchor.r, ui.anchor.c));
});

onUnmounted(() => {
  if (ro) ro.disconnect();
  if (gridBridge.reveal === revealCell) gridBridge.reveal = null;
  if (gridBridge.focus === focus) gridBridge.focus = null;
  window.removeEventListener('pointerdown', onDocPointerDown, true);
  dvMenu.value = null;
  stopCellTracking();
  stopTouchTracking();
  stopResizeTracking();
  stopRowResizeTracking();
  stopFillTracking();
  if (headDrag) onHeadDragEnd();
  document.body.classList.remove('is-resizing');
  document.body.classList.remove('is-resizing-row');
});

// ---------- 行内编辑 ----------
function startEdit(r, c, draft) {
  if (r !== ui.anchor.r || c !== ui.anchor.c) selectCell(r, c);
  revealCell(r, c);
  startEditing(r, c, draft, true);
}

function onEditorInput(e) {
  setDraft(e.target.value);
  syncEditorAssist(e.target);
}

// 行内编辑器的公式编辑辅助（补全 / 参数提示 / 括号配对）
function syncEditorAssist(el) {
  if (!el) return;
  const pos = typeof el.selectionStart === 'number' ? el.selectionStart : String(el.value).length;
  attachEditor('grid', el);
  updateAssist(String(el.value), pos, 'grid', el);
}
function onEditorKeyup(e) {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Escape') return;
  syncEditorAssist(e.target);
}

function onEditorKey(e) {
  if (e.isComposing || e.keyCode === 229) return; // 输入法组词中，按键交给输入法
  if (assistKey(e)) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (e.key === 'Enter' && e.altKey) {
    // Alt+Enter：在编辑框内换行（单元格内手动换行）
    e.preventDefault();
    e.stopPropagation();
    const el = e.target;
    const start = typeof el.selectionStart === 'number' ? el.selectionStart : String(el.value).length;
    const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : start;
    const next = String(el.value).slice(0, start) + '\n' + String(el.value).slice(end);
    setDraft(next);
    nextTick(() => {
      const ed = editorEl.value;
      if (ed) ed.setSelectionRange(start + 1, start + 1);
    });
    return;
  }
  if (e.key === 'F4' && !e.altKey && !e.ctrlKey && !e.metaKey) {
    // F4：切换光标附近引用的绝对 / 相对形式
    const el = e.target;
    const value = String(el.value);
    const pos = typeof el.selectionStart === 'number' ? el.selectionStart : value.length;
    const next = cycleRefAt(value, pos);
    if (next) {
      e.preventDefault();
      e.stopPropagation();
      setDraft(next.text);
      nextTick(() => {
        const ed = editorEl.value;
        if (ed) ed.setSelectionRange(next.end, next.end);
      });
    }
    return;
  }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    // Ctrl+Enter：提交当前草稿，再把活动单元格的内容填满整个选区
    e.preventDefault();
    e.stopPropagation();
    commitEditing(0);
    fillSelectionFromActive();
    revealCell(ui.anchor.r, ui.anchor.c);
    focusGridSoon();
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    commitEditing(e.shiftKey ? -1 : 1);
    revealCell(ui.anchor.r, ui.anchor.c);
    focusGridSoon();
  } else if (e.key === 'Tab') {
    e.preventDefault();
    e.stopPropagation();
    commitEditing(0);
    moveSelection(0, e.shiftKey ? -1 : 1);
    revealCell(ui.anchor.r, ui.anchor.c);
    focusGridSoon();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    cancelEditing();
    focusGridSoon();
  }
}

// 点别处（工具栏、顶栏、公式栏）让编辑器失焦时，提交内容；只有找不到新焦点时才把焦点还给网格
function onEditorBlur() {
  closeAssist();
  if (ui.editing) commitEditing(0);
}

// 退出编辑（不论从哪条路径）时收起公式编辑辅助面板
watch(
  () => !!ui.editing,
  (on) => {
    if (!on) closeAssist();
  }
);

function focusGridSoon() {
  nextTick(() => {
    if (scrollEl.value && !ui.editing) scrollEl.value.focus({ preventScroll: true });
  });
}

// 由表格内部发起的编辑（focus=true）自动聚焦编辑器并把光标放到末尾
watch(
  () => (ui.editing ? `${ui.editing.r},${ui.editing.c}` : null),
  () => {
    if (!ui.editing || !ui.editing.focus) return;
    nextTick(() => {
      const el = editorEl.value;
      if (!el) return;
      el.focus({ preventScroll: true });
      const n = el.value.length;
      el.setSelectionRange(n, n);
      el.scrollLeft = el.scrollWidth;
    });
  }
);

// ---------- 指针操作：点选、拖选、触屏点选 ----------
let dragMode = null; // 'cells' | 'borderPaint' | 'formatPainter' | null
let dragMoved = false;
let borderPaintKeys = new Set();
let painterStart = null; // 格式刷拖动起点 { r, c }
let painterEnd = null;
let cellTracking = false;
let touchTracking = false;
let touchStart = null; // { r, c, x, y }
let suppressClick = 0; // 刚拖完选或调完列宽，紧跟的 click 不再处理

function cellPos(e) {
  const el = e.target && e.target.closest ? e.target.closest('.cell') : null;
  if (!el) return null;
  return { r: Number(el.dataset.r), c: Number(el.dataset.c) };
}

function startCellTracking() {
  if (cellTracking) return;
  cellTracking = true;
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
}
function stopCellTracking() {
  if (!cellTracking) return;
  cellTracking = false;
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);
  window.removeEventListener('pointercancel', onPointerUp);
}
function startTouchTracking() {
  if (touchTracking) return;
  touchTracking = true;
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
}
function stopTouchTracking() {
  if (!touchTracking) return;
  touchTracking = false;
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', onPointerUp);
  window.removeEventListener('pointercancel', onPointerUp);
}

function onPointerDown(e) {
  if (!e.target || !e.target.closest) return;
  const pos = cellPos(e);
  if (!pos) return;
  if (e.pointerType === 'touch') {
    // 触屏不拦截默认行为，页面可以正常滑动；抬手时再决定是点选还是滚动
    touchStart = { ...pos, x: e.clientX, y: e.clientY };
    startTouchTracking();
    return;
  }
  if (e.button !== 0) return;
  if (ui.editing) commitEditing(0);
  if (ui.formatPainter) {
    // 格式刷模式：按下开始，拖过多个单元格，抬手一次应用
    painterStart = { r: pos.r, c: pos.c };
    painterEnd = { r: pos.r, c: pos.c };
    dragMode = 'formatPainter';
    startCellTracking();
    return;
  }
  if (ui.borderPaint) {
    // 绘制边框模式：按下开始收集经过的单元格，抬手时一次提交
    borderPaintKeys = new Set([keyOf(pos.r, pos.c)]);
    dragMode = 'borderPaint';
    startCellTracking();
    return;
  }
  dragMode = 'cells';
  dragMoved = false;
  if (e.shiftKey) {
    ui.focus.r = pos.r;
    ui.focus.c = pos.c;
  } else {
    selectCell(pos.r, pos.c);
  }
  startCellTracking();
}

function onPointerMove(e) {
  if (touchStart) {
    // 手指移动超过阈值：当成滑动，不再算点击
    if (Math.abs(e.clientX - touchStart.x) > 8 || Math.abs(e.clientY - touchStart.y) > 8) {
      touchStart = null;
      stopTouchTracking();
    }
    return;
  }
  if (dragMode === 'borderPaint') {
    const pos = pointerToCell(e);
    if (pos) borderPaintKeys.add(keyOf(pos.r, pos.c));
    return;
  }
  if (dragMode === 'formatPainter') {
    const pos = pointerToCell(e);
    if (pos) painterEnd = { r: pos.r, c: pos.c };
    return;
  }
  if (dragMode !== 'cells') return;
  // 拖选时指针可能跑到滚动容器外，用坐标反推最近的单元格
  const el = scrollEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const pos = pointerToCell(e);
  if (!pos) return;
  const r = pos.r;
  const c = pos.c;
  if (ui.focus.r !== r || ui.focus.c !== c) {
    ui.focus.r = r;
    ui.focus.c = c;
    dragMoved = true;
  }
  autoScrollWhileDragging(e, rect);
}

// 拖到滚动区边缘附近时自动滚动，方便跨屏拖选
function autoScrollWhileDragging(e, rect) {
  const el = scrollEl.value;
  if (!el) return;
  const edge = 24;
  let dx = 0;
  let dy = 0;
  if (e.clientX > rect.right - edge) dx = 18;
  else if (e.clientX < rect.left + edge) dx = -18;
  if (e.clientY > rect.bottom - edge) dy = 18;
  else if (e.clientY < rect.top + edge) dy = -18;
  if (dx || dy) {
    el.scrollLeft += dx;
    el.scrollTop += dy;
    syncView();
  }
}

function onPointerUp(e) {
  if (touchStart && touchTracking) {
    const t = touchStart;
    touchStart = null;
    stopTouchTracking();
    if (e.type !== 'pointercancel') onTouchTap(t);
    return;
  }
  if (dragMode === 'borderPaint' && cellTracking) {
    stopCellTracking();
    dragMode = null;
    suppressClick = Date.now();
    const keys = [...borderPaintKeys];
    borderPaintKeys = new Set();
    if (ui.borderPaint && keys.length) applyBorderToCells(keys, { s: ui.borderPaint.s, c: ui.borderPaint.c });
    return;
  }
  if (dragMode === 'formatPainter' && cellTracking) {
    stopCellTracking();
    dragMode = null;
    suppressClick = Date.now();
    if (painterStart && painterEnd && ui.formatPainter) {
      applyFormatPainter(painterStart.r, painterStart.c, painterEnd.r, painterEnd.c);
    }
    painterStart = null;
    painterEnd = null;
    return;
  }
  if (dragMode !== 'cells' || !cellTracking) return;
  stopCellTracking();
  dragMode = null;
  if (dragMoved) suppressClick = Date.now();
  dragMoved = false;
}

function onTouchTap(t) {
  if (ui.formatPainter) {
    applyFormatPainter(t.r, t.c);
    focus();
    return;
  }
  // 点一下选中；再点一次已经选中的单元格进入编辑
  const wasEditing = !!ui.editing;
  const sameSingle = ui.anchor.r === t.r && ui.anchor.c === t.c && ui.focus.r === t.r && ui.focus.c === t.c;
  if (ui.editing) commitEditing(0);
  if (!wasEditing && sameSingle) {
    startEdit(t.r, t.c);
  } else {
    selectCell(t.r, t.c);
    focus();
  }
}

// ---------- 填充柄拖拽 ----------
let fillTracking = false;

// 指针坐标 → 单元格。落在冻结区里时直接按视口内坐标取（冻结格位置补偿了滚动量），
// 否则加上滚动量换算成内容坐标。
function pointerToCell(e) {
  const el = scrollEl.value;
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  const x0 = clamp(e.clientX, rect.left, rect.right - 1) - rect.left;
  const y0 = clamp(e.clientY, rect.top, rect.bottom - 1) - rect.top;
  const x = x0 < frozenW.value ? x0 : x0 + el.scrollLeft;
  const y = y0 < frozenH.value ? y0 : y0 + el.scrollTop;
  const offs = offsets.value;
  let c = 0;
  while (c < COLS - 1 && offs[c + 1] <= x) c++;
  const ro = rowOffsets.value;
  let lo = 0;
  let hi = ROWS - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ro[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  const r = clamp(lo, 0, ROWS - 1);
  return { r, c };
}

function cellFromPointer(e) {
  return pointerToCell(e);
}

function startFill(e) {
  if (e.button !== undefined && e.button !== 0) return;
  if (ui.editing) commitEditing(0);
  // 起点先放在选区右下角：没拖出去就松手不会填充
  const b = selBounds.value;
  fill.on = true;
  fill.r = b.r2;
  fill.c = b.c2;
  focus();
  if (!fillTracking) {
    fillTracking = true;
    window.addEventListener('pointermove', onFillMove);
    window.addEventListener('pointerup', onFillUp);
    window.addEventListener('pointercancel', onFillUp);
  }
}

function stopFillTracking() {
  if (!fillTracking) return;
  fillTracking = false;
  window.removeEventListener('pointermove', onFillMove);
  window.removeEventListener('pointerup', onFillUp);
  window.removeEventListener('pointercancel', onFillUp);
}

function onFillMove(e) {
  if (!fill.on) return;
  const el = scrollEl.value;
  if (!el) return;
  const pos = cellFromPointer(e);
  if (!pos) return;
  if (fill.r !== pos.r || fill.c !== pos.c) {
    fill.r = pos.r;
    fill.c = pos.c;
  }
  autoScrollWhileDragging(e, el.getBoundingClientRect());
}

function onFillUp(e) {
  stopFillTracking();
  if (!fill.on) return;
  fill.on = false;
  if (e && e.type === 'pointercancel') return;
  suppressClick = Date.now();
  autoFillTo(fill.r, fill.c);
  focus();
}

function onClick(e) {
  if (Date.now() - suppressClick < 350) return; // 拖选结束后的 click 忽略（触屏点选已在 onTouchTap 处理）
  if (ui.editing) return;
  const pos = cellPos(e);
  if (!pos) return;
  focus();
  if (e.detail >= 2) {
    // 双击进入编辑：保留原文，光标放到末尾
    startEdit(pos.r, pos.c);
  }
}

// ---------- 列宽拖拽 ----------
const resize = reactive({ on: false, c: 0, startX: 0, startW: 0, current: 0, moved: false });
let resizeTracking = false;

function startResize(e, c) {
  if (e.button !== undefined && e.button !== 0) return;
  resize.on = true;
  resize.c = c;
  resize.startX = e.clientX;
  resize.startW = colWidthAt(c);
  resize.current = resize.startW;
  resize.moved = false;
  document.body.classList.add('is-resizing');
  focus();
  if (!resizeTracking) {
    resizeTracking = true;
    window.addEventListener('pointermove', onResizeMove);
    window.addEventListener('pointerup', onResizeUp);
    window.addEventListener('pointercancel', onResizeUp);
  }
}

function stopResizeTracking() {
  if (!resizeTracking) return;
  resizeTracking = false;
  window.removeEventListener('pointermove', onResizeMove);
  window.removeEventListener('pointerup', onResizeUp);
  window.removeEventListener('pointercancel', onResizeUp);
}

function onResizeMove(e) {
  if (!resize.on) return;
  const w = clamp(Math.round(resize.startW + e.clientX - resize.startX), MIN_COL_W, MAX_COL_W);
  if (w !== resize.current) {
    resize.current = w;
    resize.moved = true;
    previewColumnWidth(resize.c, w);
  }
}

function onResizeUp() {
  stopResizeTracking();
  if (!resize.on) return;
  resize.on = false;
  document.body.classList.remove('is-resizing');
  suppressClick = Date.now();
  if (!resize.moved) return;
  // 拖动中只做预览（不进历史、不触发保存）；这里先还原起点宽度，再提交最终宽度，
  // 整次拖动只记一条撤销记录（拖回原宽时不会有任何记录）。
  const finalW = resize.current;
  previewColumnWidth(resize.c, resize.startW);
  setColumnWidth(resize.c, finalW);
}

// ---------- 行高拖拽 ----------
const rowResize = reactive({ on: false, r: 0, startY: 0, startH: 0, current: 0, moved: false });
let rowResizeTracking = false;

function startRowResize(e, r) {
  if (e.button !== undefined && e.button !== 0) return;
  rowResize.on = true;
  rowResize.r = r;
  rowResize.startY = e.clientY;
  rowResize.startH = rowHeightAt(r);
  rowResize.current = rowResize.startH;
  rowResize.moved = false;
  document.body.classList.add('is-resizing-row');
  focus();
  if (!rowResizeTracking) {
    rowResizeTracking = true;
    window.addEventListener('pointermove', onRowResizeMove);
    window.addEventListener('pointerup', onRowResizeUp);
    window.addEventListener('pointercancel', onRowResizeUp);
  }
}

function stopRowResizeTracking() {
  if (!rowResizeTracking) return;
  rowResizeTracking = false;
  window.removeEventListener('pointermove', onRowResizeMove);
  window.removeEventListener('pointerup', onRowResizeUp);
  window.removeEventListener('pointercancel', onRowResizeUp);
}

function onRowResizeMove(e) {
  if (!rowResize.on) return;
  const h = clamp(Math.round(rowResize.startH + e.clientY - rowResize.startY), MIN_ROW_H, MAX_ROW_H);
  if (h !== rowResize.current) {
    rowResize.current = h;
    rowResize.moved = true;
    previewRowHeight(rowResize.r, h);
  }
}

function onRowResizeUp() {
  stopRowResizeTracking();
  if (!rowResize.on) return;
  rowResize.on = false;
  document.body.classList.remove('is-resizing-row');
  suppressClick = Date.now();
  if (!rowResize.moved) return;
  const finalH = rowResize.current;
  previewRowHeight(rowResize.r, rowResize.startH);
  setRowHeight(rowResize.r, finalH);
}

// ---------- 行列标题 ----------
// 行 / 列标题：按下即选中整行 / 整列，按住拖动可连续多选；按住 Shift 点按可从当前锚点扩展。
let headDrag = null; // { axis: 'row' | 'col', startX, startY, moved }

// 按指针位置找所在的可见行 / 列序号（用标题条的几何位置计算，拖出标题条也按最近的一行 / 列处理）
function headIndexAt(axis, x, y) {
  if (axis === 'col') {
    const el = colHeadsInner.value;
    const list = colHeads.value;
    if (!el || !list.length) return null;
    const px = x - el.getBoundingClientRect().left;
    if (px < list[0].left) return list[0].c;
    for (const h of list) if (px >= h.left && px < h.left + h.width) return h.c;
    return list[list.length - 1].c;
  }
  const el = rowHeadsInner.value;
  const list = rowHeads.value;
  if (!el || !list.length) return null;
  const py = y - el.getBoundingClientRect().top;
  if (py < list[0].top) return list[0].r;
  for (const h of list) if (py >= h.top && py < h.top + h.height) return h.r;
  return list[list.length - 1].r;
}

function onHeadDragMove(e) {
  if (!headDrag) return;
  if (!headDrag.moved) {
    if (Math.abs(e.clientX - headDrag.startX) + Math.abs(e.clientY - headDrag.startY) < 3) return;
    headDrag.moved = true;
  }
  e.preventDefault();
  if (headDrag.axis === 'row') {
    const r = headIndexAt('row', e.clientX, e.clientY);
    if (r !== null && r !== ui.focus.r) ui.focus.r = r;
  } else {
    const c = headIndexAt('col', e.clientX, e.clientY);
    if (c !== null && c !== ui.focus.c) ui.focus.c = c;
  }
}

function onHeadDragEnd() {
  headDrag = null;
  window.removeEventListener('pointermove', onHeadDragMove);
}

function startHeadDrag(axis, e) {
  headDrag = { axis, startX: e.clientX, startY: e.clientY, moved: false };
  window.addEventListener('pointermove', onHeadDragMove);
  window.addEventListener('pointerup', onHeadDragEnd, { once: true });
  window.addEventListener('pointercancel', onHeadDragEnd, { once: true });
}

function onRowHeadDown(r, e) {
  if (e.button !== 0) return;
  e.preventDefault(); // 拖动时不要选中文字
  if (ui.editing) commitEditing(0);
  if (!e.shiftKey) ui.anchor.r = r;
  ui.anchor.c = 0;
  ui.focus.c = COLS - 1;
  ui.focus.r = r;
  focus();
  startHeadDrag('row', e);
}

function onColHeadDown(c, e) {
  if (e.button !== 0) return;
  e.preventDefault();
  if (ui.editing) commitEditing(0);
  if (!e.shiftKey) ui.anchor.c = c;
  ui.anchor.r = 0;
  ui.focus.r = ROWS - 1;
  ui.focus.c = c;
  focus();
  startHeadDrag('col', e);
}

function onCornerClick() {
  if (ui.editing) commitEditing(0);
  selectAll();
  focus();
}

// ---------- 右键上下文菜单 ----------
const ctxMenu = ref(null);
let ctxSeq = 0;

function sep() {
  return { separator: true };
}
// 多列菜单的换列标记（ContextMenu 会把后续项排到下一列）
function colBreak() {
  return { column: true };
}

function openCtx(kind, x, y, items) {
  ctxSeq += 1;
  ctxMenu.value = { key: ctxSeq, kind, x, y, items };
}
function closeCtx() {
  ctxMenu.value = null;
}
function eventPoint(e) {
  const x = e && Number.isFinite(e.clientX) ? e.clientX : 120;
  const y = e && Number.isFinite(e.clientY) ? e.clientY : 120;
  return { x, y };
}

// 右键 / Shift+F10 前的准备：提交编辑、退出格式刷与绘制边框、收起其他浮层面板
function prepareContext() {
  if (ui.editing) commitEditing(0);
  if (ui.formatPainter) cancelFormatPainter();
  if (ui.borderPaint) ui.borderPaint = null;
  dismissPanels();
}

function activeStyleProp(prop) {
  const st = (activeCell.value && activeCell.value.style) || {};
  return !!st[prop];
}

function cellMenuItems() {
  // 两列并排：左列剪贴板 / 行列与单元格增删 / 清除，右列字形 / 单元格格式 / 排序筛选 / 数据验证 / 快速填充
  return [
    { id: 'cut', label: '剪切', icon: 'cut', shortcut: 'Ctrl+X' },
    { id: 'copy', label: '复制', icon: 'copy', shortcut: 'Ctrl+C' },
    { id: 'paste', label: '粘贴', icon: 'paste', shortcut: 'Ctrl+V', disabled: !clip.data },
    sep(),
    { id: 'rowsAbove', label: '在上方插入行', icon: 'rowAbove' },
    { id: 'rowsBelow', label: '在下方插入行', icon: 'rowBelow' },
    { id: 'colsLeft', label: '在左侧插入列', icon: 'colLeft' },
    { id: 'colsRight', label: '在右侧插入列', icon: 'colRight' },
    { id: 'rowsDelete', label: '删除行', icon: 'rowDelete', danger: true },
    { id: 'colsDelete', label: '删除列', icon: 'colDelete', danger: true },
    { id: 'insCells', label: '插入单元格…', icon: 'cellsInsert' },
    { id: 'delCells', label: '删除单元格…', icon: 'cellsDelete' },
    sep(),
    { id: 'clear', label: '清除内容', icon: 'clearContent', shortcut: 'Delete' },
    { id: 'clearFmt', label: '清除格式', icon: 'eraser' },
    colBreak(),
    { id: 'bold', label: '加粗', icon: 'bold', shortcut: 'Ctrl+B', checked: activeStyleProp('bold') },
    { id: 'italic', label: '斜体', icon: 'italic', shortcut: 'Ctrl+I', checked: activeStyleProp('italic') },
    { id: 'underline', label: '下划线', icon: 'underline', shortcut: 'Ctrl+U', checked: activeStyleProp('underline') },
    sep(),
    { id: 'format', label: '设置单元格格式…', icon: 'formatCells', shortcut: 'Ctrl+1' },
    sep(),
    { id: 'sortAsc', label: '升序排序', icon: 'sortAsc' },
    { id: 'sortDesc', label: '降序排序', icon: 'sortDesc' },
    { id: 'sortDialog', label: '自定义排序…', icon: 'sortDialog' },
    { id: 'autoFilter', label: state.filter ? '清除筛选' : '开启自动筛选', icon: state.filter ? 'filterOff' : 'filter', shortcut: 'Ctrl+Shift+L' },
    { id: 'advFilter', label: '高级筛选…', icon: 'advFilter' },
    sep(),
    { id: 'validation', label: '数据验证…', icon: 'validation' },
    sep(),
    { id: 'flashFill', label: '快速填充', icon: 'flash', shortcut: 'Ctrl+E' },
  ];
}

function onCellContext(e) {
  const pos = cellPos(e);
  if (!pos) return;
  prepareContext();
  const b = selBounds.value;
  if (pos.r < b.r1 || pos.r > b.r2 || pos.c < b.c1 || pos.c > b.c2) selectCell(pos.r, pos.c);
  const pt = eventPoint(e);
  openCtx('cell', pt.x, pt.y, cellMenuItems());
}

// Shift+F10 / 菜单键：在活动单元格附近打开单元格菜单
function openCellMenuAtActive() {
  prepareContext();
  const el = scrollEl.value;
  const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: 400, height: 300 };
  const offs = offsets.value;
  const ro = rowOffsets.value;
  const vc = visibleCols.value;
  const vr = visibleRows.value;
  const r = ui.anchor.r;
  const c = ui.anchor.c;
  const left = (c <= vc.frozenLast ? offs[c] + view.left : offs[c] - view.left) + 24;
  const top = (r <= vr.frozenLast ? ro[r] + view.top : ro[r] - view.top) + 14;
  const x = Math.max(rect.left + 8, Math.min(rect.left + left, rect.left + rect.width - 120));
  const y = Math.max(rect.top + 8, Math.min(rect.top + top, rect.top + rect.height - 80));
  openCtx('cell', x, y, cellMenuItems());
}

function onRowHeadContext(r, e) {
  prepareContext();
  const b0 = selBounds.value;
  if (r < b0.r1 || r > b0.r2) {
    ui.anchor.r = r;
    ui.anchor.c = 0;
    ui.focus.r = r;
    ui.focus.c = COLS - 1;
  }
  const pt = eventPoint(e);
  openCtx('row', pt.x, pt.y, [
    { id: 'rowsAbove', label: '在上方插入行', icon: 'rowAbove' },
    { id: 'rowsBelow', label: '在下方插入行', icon: 'rowBelow' },
    { id: 'rowsDelete', label: '删除行', icon: 'rowDelete', danger: true },
    sep(),
    { id: 'hideRows', label: '隐藏行', icon: 'rowHide' },
    { id: 'unhideRows', label: '取消隐藏行', icon: 'rowUnhide' },
    { id: 'autoFitRows', label: '自动调整行高', icon: 'rowAutofit' },
  ]);
}

function onColHeadContext(c, e) {
  prepareContext();
  const b0 = selBounds.value;
  if (c < b0.c1 || c > b0.c2) {
    ui.anchor.r = 0;
    ui.anchor.c = c;
    ui.focus.r = ROWS - 1;
    ui.focus.c = c;
  }
  const pt = eventPoint(e);
  openCtx('col', pt.x, pt.y, [
    { id: 'colsLeft', label: '在左侧插入列', icon: 'colLeft' },
    { id: 'colsRight', label: '在右侧插入列', icon: 'colRight' },
    { id: 'colsDelete', label: '删除列', icon: 'colDelete', danger: true },
    sep(),
    { id: 'hideCols', label: '隐藏列', icon: 'colHide' },
    { id: 'unhideCols', label: '取消隐藏列', icon: 'colUnhide' },
    { id: 'autoFitCols', label: '自动调整列宽', icon: 'colAutofit' },
    { id: 'resetColW', label: '标准列宽', icon: 'ruler' },
  ]);
}

function onCtxSelect(id) {
  const kind = ctxMenu.value && ctxMenu.value.kind;
  ctxMenu.value = null;
  const b = selBounds.value;
  const rowCount = b.r2 - b.r1 + 1;
  const colCount = b.c2 - b.c1 + 1;
  if (kind === 'cell') {
    if (id === 'cut') copySelection(true);
    else if (id === 'copy') copySelection(false);
    else if (id === 'paste') pasteInternal(ui.anchor.r, ui.anchor.c);
    else if (id === 'rowsAbove') insertRows(b.r1, rowCount);
    else if (id === 'rowsBelow') insertRows(b.r2 + 1, rowCount);
    else if (id === 'colsLeft') insertCols(b.c1, colCount);
    else if (id === 'colsRight') insertCols(b.c2 + 1, colCount);
    else if (id === 'rowsDelete') deleteRows(b.r1, rowCount);
    else if (id === 'colsDelete') deleteCols(b.c1, colCount);
    else if (id === 'clear') clearSelectionContent();
    else if (id === 'clearFmt') clearSelectionFormatting();
    else if (id === 'bold' || id === 'italic' || id === 'underline') toggleStyleOnSelection(id);
    else if (id === 'format') {
      openFormatDialog();
      return;
    } else if (id === 'sortAsc') sortAsc();
    else if (id === 'sortDesc') sortDesc();
    else if (id === 'sortDialog') {
      openSortDialog();
      return;
    } else if (id === 'autoFilter') toggleAutoFilter();
    else if (id === 'advFilter') {
      openAdvancedFilterDialog();
      return;
    } else if (id === 'validation') {
      openDataValidationDialog();
      return;
    } else if (id === 'insCells') {
      openCellsDialog('insert');
      return;
    } else if (id === 'delCells') {
      openCellsDialog('delete');
      return;
    } else if (id === 'flashFill') flashFill();
  } else if (kind === 'row') {
    if (id === 'rowsAbove') insertRows(b.r1, rowCount);
    else if (id === 'rowsBelow') insertRows(b.r2 + 1, rowCount);
    else if (id === 'rowsDelete') deleteRows(b.r1, rowCount);
    else if (id === 'hideRows') hideRows(b.r1, b.r2);
    else if (id === 'unhideRows') unhideRows(Math.max(0, b.r1 - 1), Math.min(ROWS - 1, b.r2 + 1));
    else if (id === 'autoFitRows') autoFitRows();
  } else if (kind === 'col') {
    if (id === 'colsLeft') insertCols(b.c1, colCount);
    else if (id === 'colsRight') insertCols(b.c2 + 1, colCount);
    else if (id === 'colsDelete') deleteCols(b.c1, colCount);
    else if (id === 'hideCols') hideCols(b.c1, b.c2);
    else if (id === 'unhideCols') unhideCols(Math.max(0, b.c1 - 1), Math.min(COLS - 1, b.c2 + 1));
    else if (id === 'autoFitCols') autoFitColumns();
    else if (id === 'resetColW') resetColumnWidths();
  }
  focus();
}

// ---------- 键盘 ----------
function lastUsedCell() {
  let r = 0;
  let c = 0;
  for (const key of Object.keys(state.cells)) {
    const m = /^([A-Z]+)(\d+)$/.exec(key);
    if (!m) continue;
    const rr = Number(m[2]) - 1;
    let cc = 0;
    for (const ch of m[1]) cc = cc * 26 + (ch.charCodeAt(0) - 64);
    cc -= 1;
    if (rr > r) r = rr;
    if (cc > c) c = cc;
  }
  return { r, c };
}

function stepVisible(start, delta, hidden, total) {
  if (!delta) return start;
  const dir = Math.sign(delta);
  let t = start;
  let remaining = Math.abs(delta);
  while (remaining > 0) {
    t += dir;
    if (t < 0 || t >= total) return clamp(t, 0, total - 1);
    if (!hidden[t]) remaining--;
  }
  return t;
}

function moveSel(dr, dc, extend) {
  let adr = dr;
  let adc = dc;
  if (dr) {
    const base = extend ? ui.focus.r : ui.anchor.r;
    adr = stepVisible(base, dr, hiddenRowMap.value, ROWS) - base;
  }
  if (dc) {
    const base = extend ? ui.focus.c : ui.anchor.c;
    adc = stepVisible(base, dc, state.hiddenCols, COLS) - base;
  }
  moveSelection(adr, adc, extend);
  revealCell(extend ? ui.focus.r : ui.anchor.r, extend ? ui.focus.c : ui.anchor.c);
}

function doUndo() {
  undo();
  revealCell(ui.anchor.r, ui.anchor.c);
}
function doRedo() {
  redo();
  revealCell(ui.anchor.r, ui.anchor.c);
}

function onKeydown(e) {
  if (ui.editing) return; // 正在编辑时按键由单元格编辑器处理
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key;

  // Alt+= ：自动求和（选中多格或上方有连续数字时求和并写到下方 / 当前格）
  if (e.altKey && !mod && (key === '=' || key === '+' || e.code === 'Equal')) {
    e.preventDefault();
    autoSum('sum');
    return;
  }

  // Shift+F10 / 菜单键：打开单元格右键菜单（键盘可达）
  if ((e.shiftKey && key === 'F10') || key === 'ContextMenu') {
    e.preventDefault();
    openCellMenuAtActive();
    return;
  }

  if (mod && !e.altKey) {
    const lower = key.length === 1 ? key.toLowerCase() : key;
    if (lower === 'z') {
      e.preventDefault();
      if (e.shiftKey) doRedo();
      else doUndo();
      return;
    }
    if (lower === 'y') {
      e.preventDefault();
      doRedo();
      return;
    }
    if (lower === 'a') {
      e.preventDefault();
      selectAll();
      return;
    }
    if (lower === 'b' || lower === 'i' || lower === 'u') {
      e.preventDefault();
      toggleStyleOnSelection(lower === 'b' ? 'bold' : lower === 'i' ? 'italic' : 'underline');
      return;
    }
    if (lower === 's') {
      e.preventDefault();
      flushSave();
      toast(ui.saveError ? '保存失败：浏览器存储不可用或已满' : '已保存到本机');
      return;
    }
    if (lower === 'd') {
      // Ctrl+D：向下填充（以选区首行为源）
      e.preventDefault();
      fillDirection('down');
      return;
    }
    if (lower === 'r') {
      // Ctrl+R：向右填充（以选区首列为源）
      e.preventDefault();
      fillDirection('right');
      return;
    }
    if (key === 'Enter') {
      // Ctrl+Enter：把活动单元格内容填入整个选区
      e.preventDefault();
      fillSelectionFromActive();
      return;
    }
    if (key === ';' || e.code === 'Semicolon') {
      // Ctrl+;：插入当前日期（静态文本）
      e.preventDefault();
      const d = new Date();
      setRaw(ui.anchor.r, ui.anchor.c, `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`);
      return;
    }
    if (key === 'Home') {
      e.preventDefault();
      selectCell(0, 0);
      revealCell(0, 0);
      return;
    }
    if (key === 'End') {
      e.preventDefault();
      const last = lastUsedCell();
      selectCell(last.r, last.c);
      revealCell(last.r, last.c);
      return;
    }
    // c / x / v 交给浏览器的 copy / cut / paste 事件处理
    return;
  }

  switch (key) {
    case 'ArrowUp':
      e.preventDefault();
      moveSel(-1, 0, e.shiftKey);
      return;
    case 'ArrowDown':
      e.preventDefault();
      moveSel(1, 0, e.shiftKey);
      return;
    case 'ArrowLeft':
      e.preventDefault();
      moveSel(0, -1, e.shiftKey);
      return;
    case 'ArrowRight':
      e.preventDefault();
      moveSel(0, 1, e.shiftKey);
      return;
    case 'Tab':
      e.preventDefault();
      // Tab 向右、Shift+Tab 向左移动一格（区域选区会先收拢为单格）
      moveSel(0, e.shiftKey ? -1 : 1, false);
      return;
    case 'Enter':
      e.preventDefault();
      moveSel(e.shiftKey ? -1 : 1, 0, false);
      return;
    case 'F2':
      e.preventDefault();
      startEdit(ui.anchor.r, ui.anchor.c);
      return;
    case 'F4': {
      // F4：活动单元格是公式时切换第一个引用的绝对 / 相对形式
      e.preventDefault();
      const cell = activeCell.value;
      const raw = cell ? cell.raw || '' : '';
      if (raw[0] === '=') {
        const next = cycleRefAt(raw, 1);
        if (next) setRaw(ui.anchor.r, ui.anchor.c, next.text);
      }
      return;
    }
    case 'Delete':
    case 'Backspace':
      e.preventDefault();
      clearSelectionContent();
      return;
    case 'Escape':
      if (ui.formatPainter) {
        cancelFormatPainter();
        return;
      }
      if (clip.data) {
        clip.data = null;
        clip.sysText = null;
        ui.clipboardActive = false;
      }
      return;
    case 'Home':
      e.preventDefault();
      selectCell(ui.anchor.r, 0);
      revealCell(ui.anchor.r, 0);
      return;
    case 'End':
      e.preventDefault();
      selectCell(ui.anchor.r, COLS - 1);
      revealCell(ui.anchor.r, COLS - 1);
      return;
    case 'PageUp':
    case 'PageDown': {
      e.preventDefault();
      const page = Math.max(1, Math.floor((view.height - frozenH.value) / ROW_H) - 1);
      moveSel(key === 'PageUp' ? -page : page, 0, e.shiftKey);
      return;
    }
    default:
      break;
  }

  // 直接打字：以当前按键作为初值开始编辑；输入法组词（Process / isComposing）从空草稿开始
  if (!e.ctrlKey && !e.metaKey && !e.altKey && (key.length === 1 || key === 'Process' || e.isComposing)) {
    e.preventDefault();
    startEdit(ui.anchor.r, ui.anchor.c, key === 'Process' || e.isComposing ? '' : key);
  }
}

// ---------- 复制 / 剪切 / 粘贴 ----------
function onCopy(e) {
  if (ui.editing) return;
  e.preventDefault();
  copySelection(false);
}

function onCut(e) {
  if (ui.editing) return;
  e.preventDefault();
  copySelection(true);
}

function onPaste(e) {
  if (ui.editing) return;
  e.preventDefault();
  const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
  const norm = (s) => String(s).replace(/\r\n?/g, '\n'); // 有的系统会把换行存成 CRLF
  // 系统剪贴板和上次在表内复制的内容一致（或读不到/不可写）时走内部粘贴，公式照常平移；
  // 如果系统剪贴板已经换成别的程序复制的内容，就按外部文本粘贴。
  if (clip.data && (text === '' || clip.sysText === null || norm(text) === norm(clip.sysText))) {
    pasteInternal(ui.anchor.r, ui.anchor.c);
    return;
  }
  if (text) pasteExternalText(ui.anchor.r, ui.anchor.c, text);
}
</script>

<template>
  <div class="grid-wrap">
    <!-- 左上角：全选 -->
    <button type="button" class="grid-corner" title="全选" aria-label="全选整张表格" @click="onCornerClick">
      <span class="grid-corner-mark" aria-hidden="true"></span>
    </button>

    <!-- 列标题 -->
    <div class="grid-col-heads" aria-hidden="true">
      <div ref="colHeadsInner" class="grid-col-heads-inner" :style="{ width: totalW + 'px', transform: `translate3d(${-view.left}px,0,0)` }">
        <div
          v-for="h in colHeads"
          :key="h.c"
          class="col-head"
          :class="{ 'is-active': h.active, 'is-frozen': h.frozen }"
          :style="{ left: h.left + 'px', width: h.width + 'px' }"
          @pointerdown="onColHeadDown(h.c, $event)"
          @contextmenu.prevent.stop="onColHeadContext(h.c, $event)"
        >
          {{ h.name }}
          <span class="col-resize" :class="{ 'is-on': resize.on && resize.c === h.c }" @pointerdown.stop.prevent="startResize($event, h.c)" @click.stop></span>
        </div>
      </div>
    </div>

    <!-- 行标题 -->
    <div class="grid-row-heads" aria-hidden="true">
      <div ref="rowHeadsInner" class="grid-row-heads-inner" :style="{ height: totalH + 'px', transform: `translate3d(0,${-view.top}px,0)` }">
        <div
          v-for="h in rowHeads"
          :key="h.r"
          class="row-head"
          :class="{ 'is-active': h.active, 'is-frozen': h.frozen }"
          :style="{ top: h.top + 'px', height: h.height + 'px' }"
          @pointerdown="onRowHeadDown(h.r, $event)"
          @contextmenu.prevent.stop="onRowHeadContext(h.r, $event)"
        >
          {{ h.r + 1 }}
          <span class="row-resize" :class="{ 'is-on': rowResize.on && rowResize.r === h.r }" @pointerdown.stop.prevent="startRowResize($event, h.r)" @click.stop></span>
        </div>
      </div>
    </div>

    <!-- 单元格滚动区 -->
    <div
      ref="scrollEl"
      class="grid-scroll"
      :class="{ 'is-border-paint': !!ui.borderPaint, 'is-format-painter': !!ui.formatPainter }"
      tabindex="0"
      role="grid"
      aria-label="表格"
      aria-multiselectable="true"
      @scroll.passive="syncView"
      @keydown="onKeydown"
      @pointerdown="onPointerDown"
      @click="onClick"
      @dblclick.prevent
      @copy="onCopy"
      @cut="onCut"
      @paste="onPaste"
      @contextmenu.prevent="onCellContext"
    >
      <div class="grid-spacer" :style="{ width: totalW + 'px', height: totalH + 'px' }">
        <div
          v-for="cell in cells"
          :key="cell.key"
          :class="cellClass(cell)"
          :style="cell.css"
          :data-r="cell.r"
          :data-c="cell.c"
          role="gridcell"
        ><span class="cell-content">{{ cell.text }}</span></div>

        <button
          v-for="fb in filterButtons"
          :key="'filter-' + fb.c"
          type="button"
          class="filter-btn"
          :class="[{ 'is-active': fb.active, 'is-open': filterMenuOpenCol === fb.c }, freezeClass(fb.frozenX, fb.frozenY)]"
          :style="fb.css"
          :data-c="fb.c"
          :title="'筛选 ' + colName(fb.c) + ' 列'"
          :aria-label="'筛选 ' + colName(fb.c) + ' 列'"
          :aria-expanded="filterMenuOpenCol === fb.c"
          @pointerdown.stop.prevent
          @click.stop="onFilterBtn($event, fb.c)"
        >
          <span class="filter-funnel" aria-hidden="true"></span>
        </button>
        <span v-for="c in invalidCircles" :key="'dvc-' + c.key" class="dv-circle" :class="freezeClass(c.frozenX, c.frozenY)" :style="c.style" aria-hidden="true"></span>
        <button
          v-if="dvListBtn"
          type="button"
          class="dv-list-btn"
          :class="freezeClass(dvListBtn.frozenX, dvListBtn.frozenY)"
          tabindex="-1"
          :style="dvListBtn.style"
          title="从序列中选择"
          aria-label="从序列中选择"
          @pointerdown.stop.prevent
          @click.stop="onDvListBtn"
        ><span class="dv-list-arrow" aria-hidden="true"></span></button>
        <div v-if="dvPrompt" class="dv-prompt" :class="freezeClass(dvPrompt.frozenX, dvPrompt.frozenY)" :style="dvPrompt.style" role="tooltip">
          <div v-if="dvPrompt.title" class="dv-prompt-title">{{ dvPrompt.title }}</div>
          <div v-if="dvPrompt.message" class="dv-prompt-msg">{{ dvPrompt.message }}</div>
        </div>
        <div v-for="b in selBoxes" :key="'sel-' + b.key" class="sel-box" :class="freezeClass(b.frozenX, b.frozenY)" :style="b.css" aria-hidden="true"></div>
        <div v-for="b in activeBoxes" :key="'act-' + b.key" class="active-box" :class="freezeClass(b.frozenX, b.frozenY)" :style="b.css" aria-hidden="true"></div>
        <div v-for="b in antsBoxes" :key="'ants-' + b.key" class="ants-box" :class="freezeClass(b.frozenX, b.frozenY)" :style="b.css" aria-hidden="true"></div>
        <div v-for="b in fillPreviewBoxes" :key="'fp-' + b.key" class="fill-preview" :class="freezeClass(b.frozenX, b.frozenY)" :style="b.css" aria-hidden="true"></div>
        <div v-for="b in movePreviewBoxes" :key="'mv-' + b.key" class="move-preview" :class="freezeClass(b.frozenX, b.frozenY)" :style="b.css" aria-hidden="true"></div>
        <div
          v-for="b in traceRects"
          :key="'tr-' + b.key"
          class="trace-rect"
          :class="[ui.trace ? 'trace-' + ui.trace.kind : '', freezeClass(b.frozenX, b.frozenY)]"
          :style="b.css"
          aria-hidden="true"
        ></div>
        <div
          v-if="frozenH > 0 && frozenH < view.height"
          class="freeze-line freeze-line-h is-frozen is-frozen-y"
          :style="[freezeCss(0, frozenH - 1, false, true), { width: totalW + 'px' }]"
          aria-hidden="true"
        ></div>
        <div
          v-if="frozenW > 0 && frozenW < view.width"
          class="freeze-line freeze-line-v is-frozen is-frozen-x"
          :style="[freezeCss(frozenW - 1, 0, true, false), { height: totalH + 'px' }]"
          aria-hidden="true"
        ></div>
        <button
          v-if="showMoveHandle"
          type="button"
          class="move-handle"
          :class="freezeClass(moveHandle.frozenX, moveHandle.frozenY)"
          tabindex="-1"
          :style="moveHandle.style"
          title="拖动移动选区（按住拖到目标位置）"
          aria-label="拖动移动选区"
          @pointerdown.stop.prevent="startMove($event)"
        ></button>
        <button
          v-if="showFillHandle"
          type="button"
          class="fill-handle"
          :class="freezeClass(fillHandle.frozenX, fillHandle.frozenY)"
          tabindex="-1"
          :style="fillHandle.style"
          title="拖动填充柄向上 / 下 / 左 / 右填充"
          aria-label="拖动填充"
          @pointerdown.stop.prevent="startFill($event)"
        ></button>

        <textarea
          v-if="ui.editing && editorStyle"
          ref="editorEl"
          class="cell-editor"
          :class="[{ 'is-wrap': editorWrap }, editorFreeze]"
          :style="editorStyle"
          :value="ui.editing.draft"
          rows="1"
          aria-label="编辑单元格"
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
          wrap="off"
          @input="onEditorInput"
          @keydown="onEditorKey"
          @keyup="onEditorKeyup"
          @click="syncEditorAssist($event.target)"
          @blur="onEditorBlur"
        ></textarea>
      </div>
    </div>

    <div
      v-if="dvMenu"
      class="dv-list-menu"
      :style="{ left: dvMenu.x + 'px', top: dvMenu.y + 'px' }"
      role="listbox"
      aria-label="数据验证序列"
    >
      <button
        v-for="(item, i) in dvListItems"
        :key="i"
        type="button"
        class="dv-list-item"
        role="option"
        @click.stop="pickDvItem(item)"
      >{{ item }}</button>
    </div>

    <FilterMenu
      v-if="filterMenu"
      :key="filterMenu.key"
      :col="filterMenu.col"
      :x="filterMenu.x"
      :y="filterMenu.y"
      @close="closeFilterMenu"
    />

    <ContextMenu
      v-if="ctxMenu"
      :key="ctxMenu.key"
      :x="ctxMenu.x"
      :y="ctxMenu.y"
      :label="ctxMenu.kind === 'row' ? '行操作' : ctxMenu.kind === 'col' ? '列操作' : '单元格操作'"
      :items="ctxMenu.items"
      @select="onCtxSelect"
      @close="closeCtx"
    />
  </div>
</template>
