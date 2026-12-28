<script setup>
// 表格网格：虚拟渲染（只画看得见的行列）、固定行列标题、选区、键盘操作、行内编辑、复制粘贴、拖拽调列宽、填充柄
import { ref, reactive, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import {
  state,
  ui,
  results,
  selBounds,
  clip,
  ROWS,
  COLS,
  ROW_H,
  DEFAULT_COL_W,
  MIN_COL_W,
  MAX_COL_W,
  MAX_FILL_CELLS,
  colWidthAt,
  setColumnWidth,
  previewColumnWidth,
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
  clearSelectionContent,
  toggleStyleOnSelection,
  autoFillTo,
  fillBoundsTo,
  undo,
  redo,
  flushSave,
  toast,
} from '../stores/workbook.js';
import { colName, keyOf, clamp, displayOf } from '../core/utils.js';
import { gridBridge } from '../core/bridge.js';

const scrollEl = ref(null);
const editorEl = ref(null);

// 滚动容器当前的可视窗口（相对表格内容左上角）
const view = reactive({ top: 0, left: 0, width: 600, height: 400 });

// ---------- 几何：列宽前缀和 ----------
const offsets = computed(() => {
  const out = new Array(COLS + 1);
  out[0] = 0;
  for (let c = 0; c < COLS; c++) out[c + 1] = out[c] + (state.colWidths[c] || DEFAULT_COL_W);
  return out;
});
const totalW = computed(() => offsets.value[COLS]);
const totalH = ROWS * ROW_H;

// ---------- 可见行列（多画两行一列，滚动时不露白） ----------
const visibleRows = computed(() => {
  const first = clamp(Math.floor(view.top / ROW_H) - 2, 0, ROWS - 1);
  const last = clamp(Math.ceil((view.top + view.height) / ROW_H) + 2, 0, ROWS - 1);
  return { first, last };
});

const visibleCols = computed(() => {
  const offs = offsets.value;
  const left = view.left;
  const right = view.left + view.width;
  let first = 0;
  while (first < COLS - 1 && offs[first + 1] <= left) first++;
  let last = first;
  while (last < COLS - 1 && offs[last] < right) last++;
  return { first: Math.max(0, first - 1), last: Math.min(COLS - 1, last + 1) };
});

const colHeads = computed(() => {
  const offs = offsets.value;
  const b = selBounds.value;
  const list = [];
  for (let c = visibleCols.value.first; c <= visibleCols.value.last; c++) {
    list.push({ c, name: colName(c), left: offs[c], width: offs[c + 1] - offs[c], active: c >= b.c1 && c <= b.c2 });
  }
  return list;
});

const rowHeads = computed(() => {
  const b = selBounds.value;
  const list = [];
  for (let r = visibleRows.value.first; r <= visibleRows.value.last; r++) {
    list.push({ r, top: r * ROW_H, active: r >= b.r1 && r <= b.r2 });
  }
  return list;
});

// ---------- 可见单元格 ----------
const cells = computed(() => {
  const res = results.value;
  const offs = offsets.value;
  const { first: r0, last: r1 } = visibleRows.value;
  const { first: c0, last: c1 } = visibleCols.value;
  const ed = ui.editing;
  const list = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const key = keyOf(r, c);
      const cell = state.cells[key];
      const style = (cell && cell.style) || null;
      const out = displayOf(res[key], style && style.fmt);
      const hasFill = !!(style && style.fill);
      // 空单元格也要渲染（只限可见区域 + 缓冲）：单元格的网格线画在 .cell 上，
      // 点选、拖选、双击编辑也靠 .cell 元素命中；跳过空单元格会导致空白处选不中。
      list.push({
        key,
        r,
        c,
        text: out.text,
        kind: out.kind,
        style,
        editing: !!(ed && ed.r === r && ed.c === c),
        css: {
          left: offs[c] + 'px',
          top: r * ROW_H + 'px',
          width: offs[c + 1] - offs[c] + 'px',
          height: ROW_H + 'px',
          ...(style && style.color ? { color: style.color } : null),
          ...(hasFill ? { background: style.fill } : null),
        },
      });
    }
  }
  return list;
});

function cellClass(cell) {
  const st = cell.style || {};
  const al = st.align || (cell.kind === 'number' ? 'right' : cell.kind === 'bool' || cell.kind === 'error' ? 'center' : 'left');
  return [
    'cell',
    'cell-' + cell.kind,
    'al-' + al,
    {
      'is-bold': st.bold,
      'is-italic': st.italic,
      'is-underline': st.underline,
      'is-editing': cell.editing,
    },
  ];
}

// ---------- 选区与叠加层 ----------
function boxOf(r1, c1, r2, c2) {
  const offs = offsets.value;
  return {
    left: offs[c1] + 'px',
    top: r1 * ROW_H + 'px',
    width: offs[c2 + 1] - offs[c1] + 'px',
    height: (r2 - r1 + 1) * ROW_H + 'px',
  };
}

const isRange = computed(() => {
  const b = selBounds.value;
  return b.r1 !== b.r2 || b.c1 !== b.c2;
});
const selStyle = computed(() => {
  const b = selBounds.value;
  return isRange.value ? boxOf(b.r1, b.c1, b.r2, b.c2) : null;
});
const activeStyle = computed(() => boxOf(ui.anchor.r, ui.anchor.c, ui.anchor.r, ui.anchor.c));

// 复制 / 剪切后，源区域显示流动虚线（滚出视野时不渲染）
const antsStyle = computed(() => {
  const d = clip.data;
  if (!d) return null;
  const vr = visibleRows.value;
  const vc = visibleCols.value;
  if (d.r2 < vr.first - 2 || d.r1 > vr.last + 2 || d.c2 < vc.first - 1 || d.c1 > vc.last + 1) return null;
  return boxOf(d.r1, d.c1, d.r2, d.c2);
});

// ---------- 填充柄 ----------
// 选区右下角的小方块：拖到哪就把选区里的内容/序列填到哪，拖动中显示虚线预览框。
// 正编辑单元格、正在调列宽、选区过大或正在拖动时不显示手柄。
const fill = reactive({ on: false, r: 0, c: 0 });
const showFillHandle = computed(() => {
  if (ui.editing || resize.on || fill.on) return false;
  const b = selBounds.value;
  return (b.r2 - b.r1 + 1) * (b.c2 - b.c1 + 1) < MAX_FILL_CELLS;
});
const fillHandleStyle = computed(() => {
  const b = selBounds.value;
  return { left: offsets.value[b.c2 + 1] + 'px', top: (b.r2 + 1) * ROW_H + 'px' };
});
// 拖动中可落点的范围（目标在选区内/超上限时为 null，不画预览框）
const fillPreviewStyle = computed(() => {
  if (!fill.on) return null;
  const t = fillBoundsTo(fill.r, fill.c);
  return t ? boxOf(t.r1, t.c1, t.r2, t.c2) : null;
});

// 估算编辑框宽度：中文按 2 个字符宽算，至少和单元格一样宽
function textWidthOf(text) {
  let w = 0;
  for (const ch of String(text)) w += ch.codePointAt(0) > 0x2e7f ? 14.5 : 8.4;
  return w;
}
const editorStyle = computed(() => {
  const ed = ui.editing;
  if (!ed) return null;
  const offs = offsets.value;
  const w = Math.max(offs[ed.c + 1] - offs[ed.c], textWidthOf(ed.draft) + 34);
  return { left: offs[ed.c] + 'px', top: ed.r * ROW_H + 'px', width: w + 'px', height: ROW_H + 'px' };
});

// ---------- 滚动与尺寸 ----------
function syncView() {
  const el = scrollEl.value;
  if (!el) return;
  view.top = el.scrollTop;
  view.left = el.scrollLeft;
}

// 把单元格滚进视野（最小滚动）
function revealCell(r, c) {
  const el = scrollEl.value;
  if (!el || r < 0 || c < 0 || r >= ROWS || c >= COLS) return;
  const offs = offsets.value;
  const left = offs[c];
  const right = offs[c + 1];
  const top = r * ROW_H;
  const bottom = top + ROW_H;
  let sl = el.scrollLeft;
  let st = el.scrollTop;
  if (left < sl) sl = left;
  else if (right > sl + el.clientWidth) sl = right - el.clientWidth;
  if (top < st) st = top;
  else if (bottom > st + el.clientHeight) st = bottom - el.clientHeight;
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
  nextTick(() => revealCell(ui.anchor.r, ui.anchor.c));
});

onUnmounted(() => {
  if (ro) ro.disconnect();
  if (gridBridge.reveal === revealCell) gridBridge.reveal = null;
  if (gridBridge.focus === focus) gridBridge.focus = null;
  stopCellTracking();
  stopTouchTracking();
  stopResizeTracking();
  stopFillTracking();
  document.body.classList.remove('is-resizing');
});

// ---------- 行内编辑 ----------
function startEdit(r, c, draft) {
  if (r !== ui.anchor.r || c !== ui.anchor.c) selectCell(r, c);
  revealCell(r, c);
  startEditing(r, c, draft, true);
}

function onEditorInput(e) {
  setDraft(e.target.value);
}

function onEditorKey(e) {
  if (e.isComposing || e.keyCode === 229) return; // 输入法组词中，按键交给输入法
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
  if (ui.editing) commitEditing(0);
}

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
let dragMode = null; // 'cells' | null
let dragMoved = false;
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
  if (dragMode !== 'cells') return;
  // 拖选时指针可能跑到滚动容器外，用坐标反推最近的单元格
  const el = scrollEl.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const x = clamp(e.clientX, rect.left, rect.right - 1) - rect.left + el.scrollLeft;
  const y = clamp(e.clientY, rect.top, rect.bottom - 1) - rect.top + el.scrollTop;
  const offs = offsets.value;
  let c = 0;
  while (c < COLS - 1 && offs[c + 1] <= x) c++;
  const r = clamp(Math.floor(y / ROW_H), 0, ROWS - 1);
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
  if (dragMode !== 'cells' || !cellTracking) return;
  stopCellTracking();
  dragMode = null;
  if (dragMoved) suppressClick = Date.now();
  dragMoved = false;
}

function onTouchTap(t) {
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

function cellFromPointer(e) {
  const el = scrollEl.value;
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  const x = clamp(e.clientX, rect.left, rect.right - 1) - rect.left + el.scrollLeft;
  const y = clamp(e.clientY, rect.top, rect.bottom - 1) - rect.top + el.scrollTop;
  const offs = offsets.value;
  let c = 0;
  while (c < COLS - 1 && offs[c + 1] <= x) c++;
  const r = clamp(Math.floor(y / ROW_H), 0, ROWS - 1);
  return { r, c };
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

// ---------- 行列标题 ----------
function onRowHeadClick(r, e) {
  if (ui.editing) commitEditing(0);
  if (!e.shiftKey) ui.anchor.r = r;
  ui.anchor.c = 0;
  ui.focus.c = COLS - 1;
  ui.focus.r = r;
  focus();
}

function onColHeadClick(c, e) {
  if (ui.editing) commitEditing(0);
  if (!e.shiftKey) ui.anchor.c = c;
  ui.anchor.r = 0;
  ui.focus.r = ROWS - 1;
  ui.focus.c = c;
  focus();
}

function onCornerClick() {
  if (ui.editing) commitEditing(0);
  selectAll();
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

function moveSel(dr, dc, extend) {
  moveSelection(dr, dc, extend);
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
    case 'Delete':
    case 'Backspace':
      e.preventDefault();
      clearSelectionContent();
      return;
    case 'Escape':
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
      const page = Math.max(1, Math.floor(view.height / ROW_H) - 1);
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
      <div class="grid-col-heads-inner" :style="{ width: totalW + 'px', transform: `translate3d(${-view.left}px,0,0)` }">
        <div
          v-for="h in colHeads"
          :key="h.c"
          class="col-head"
          :class="{ 'is-active': h.active }"
          :style="{ left: h.left + 'px', width: h.width + 'px' }"
          @click="onColHeadClick(h.c, $event)"
        >
          {{ h.name }}
          <span class="col-resize" :class="{ 'is-on': resize.on && resize.c === h.c }" @pointerdown.stop.prevent="startResize($event, h.c)" @click.stop></span>
        </div>
      </div>
    </div>

    <!-- 行标题 -->
    <div class="grid-row-heads" aria-hidden="true">
      <div class="grid-row-heads-inner" :style="{ height: totalH + 'px', transform: `translate3d(0,${-view.top}px,0)` }">
        <div
          v-for="h in rowHeads"
          :key="h.r"
          class="row-head"
          :class="{ 'is-active': h.active }"
          :style="{ top: h.top + 'px' }"
          @click="onRowHeadClick(h.r, $event)"
        >
          {{ h.r + 1 }}
        </div>
      </div>
    </div>

    <!-- 单元格滚动区 -->
    <div
      ref="scrollEl"
      class="grid-scroll"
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
        >{{ cell.text }}</div>

        <div v-if="selStyle" class="sel-box" :style="selStyle" aria-hidden="true"></div>
        <div class="active-box" :style="activeStyle" aria-hidden="true"></div>
        <div v-if="antsStyle" class="ants-box" :style="antsStyle" aria-hidden="true"></div>
        <div v-if="fillPreviewStyle" class="fill-preview" :style="fillPreviewStyle" aria-hidden="true"></div>
        <button
          v-if="showFillHandle"
          type="button"
          class="fill-handle"
          tabindex="-1"
          :style="fillHandleStyle"
          title="拖动填充柄向上 / 下 / 左 / 右填充"
          aria-label="拖动填充"
          @pointerdown.stop.prevent="startFill($event)"
        ></button>

        <input
          v-if="ui.editing && editorStyle"
          ref="editorEl"
          class="cell-editor"
          :style="editorStyle"
          :value="ui.editing.draft"
          aria-label="编辑单元格"
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
          @input="onEditorInput"
          @keydown="onEditorKey"
          @blur="onEditorBlur"
        />
      </div>
    </div>
  </div>
</template>
