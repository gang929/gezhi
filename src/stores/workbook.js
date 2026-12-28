// 工作簿状态仓库：单元格数据、选区、撤销重做、剪贴板、本地持久化
// 纯逻辑（不依赖 DOM），可以在 Node 里配合 localStorage 垫片做单元测试。
import { reactive, computed } from 'vue';
import { keyOf, parseKey, clamp, displayOf, parseDelimited, toTSV } from '../core/utils.js';
import { evaluateWorkbook, translateFormula } from '../core/engine/index.js';

// ---------- 常量：网格尺寸。Grid.vue 的行列标题尺寸直接从 CSS 变量读取，改这里即可 ----------
export const ROWS = 2000;
export const COLS = 52;
export const ROW_H = 28;
export const COL_HEADER_H = 28;
export const ROW_HEADER_W = 48;
export const DEFAULT_COL_W = 96;
export const MIN_COL_W = 40;
export const MAX_COL_W = 480;
export const HISTORY_LIMIT = 100;
export const STORAGE_KEY = 'gezhi.workbook.v1';

// ---------- 状态 ----------
// state 是需要持久化的数据；ui 是界面状态（不进 localStorage）
export const state = reactive({
  title: '',
  cells: {}, // { A1: { raw, style? } }，raw 为用户输入的原文，'=' 开头是公式
  colWidths: {}, // { [列号]: 像素 }，只记录与默认值不同的列
  updatedAt: 0,
});

export const ui = reactive({
  anchor: { r: 0, c: 0 }, // 选区起点（活动单元格）
  focus: { r: 0, c: 0 }, // 选区终点
  editing: null, // { r, c, draft } 正在编辑的单元格
  savedAt: 0, // 最近一次成功保存的时间
  saving: false,
  saveError: false,
  toast: '', // 短暂提示文字
  clipboardActive: false, // 复制后让选区显示流动虚线
});

// 内部剪贴板是响应式的：复制后网格要在源区域画一圈流动虚线
// { r1, c1, r2, c2, cells: [[{ raw, style } | null]] }
// sysText 记录最近一次写进系统剪贴板的文本（写入成功才有值），粘贴时用来判断
// 系统剪贴板是否已被别的程序改写：一致才走内部粘贴（保留公式），否则按外部文本粘贴。
export const clip = reactive({ data: null, sysText: null });

// ---------- 计算结果（派生状态） ----------
export const results = computed(() => evaluateWorkbook(state.cells, ROWS, COLS));

export const selBounds = computed(() => {
  const a = ui.anchor;
  const f = ui.focus;
  return {
    r1: Math.min(a.r, f.r),
    r2: Math.max(a.r, f.r),
    c1: Math.min(a.c, f.c),
    c2: Math.max(a.c, f.c),
  };
});

export const activeKey = computed(() => keyOf(ui.anchor.r, ui.anchor.c));
export const activeCell = computed(() => state.cells[activeKey.value] || null);

// 选区统计：非空单元格数、数值个数、求和、平均值
export const selStats = computed(() => {
  const { r1, r2, c1, c2 } = selBounds.value;
  const res = results.value;
  let count = 0;
  let numeric = 0;
  let sum = 0;
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const key = keyOf(r, c);
      const cell = state.cells[key];
      if (!cell || cell.raw === '' || cell.raw === undefined || cell.raw === null) continue;
      count++;
      const out = res[key];
      if (out && !out.error && typeof out.value === 'number') {
        numeric++;
        sum += out.value;
      }
    }
  }
  return { count, numeric, sum, avg: numeric ? sum / numeric : null };
});

// ---------- 小工具 ----------
const clone = (o) => JSON.parse(JSON.stringify(o));
const inGrid = (r, c) => r >= 0 && r < ROWS && c >= 0 && c < COLS;

export function colWidthAt(c) {
  return state.colWidths[c] || DEFAULT_COL_W;
}

// 单元格里显示的文本（复制到剪贴板时用）
export function displayText(key) {
  const cell = state.cells[key];
  return displayOf(results.value[key], cell && cell.style && cell.style.fmt).text;
}

let toastTimer = null;
export function toast(message, ms = 1800) {
  ui.toast = message;
  if (toastTimer) clearTimeout(toastTimer);
  if (typeof setTimeout === 'function') {
    toastTimer = setTimeout(() => {
      ui.toast = '';
      toastTimer = null;
    }, ms);
  }
}

// ---------- 历史记录（撤销 / 重做） ----------
const undoStack = [];
const redoStack = [];
export const history = reactive({ canUndo: false, canRedo: false });

function syncHistory() {
  history.canUndo = undoStack.length > 0;
  history.canRedo = redoStack.length > 0;
}

function snapshot() {
  return JSON.stringify({ title: state.title, cells: state.cells, colWidths: state.colWidths });
}

function restore(json) {
  const snap = JSON.parse(json);
  state.title = snap.title;
  state.cells = snap.cells;
  state.colWidths = snap.colWidths;
}

// 所有会改动 state 的动作都包在 transact 里：先拍快照，结束后与快照比较，
// 确实有变化才记入历史、标脏并安排保存。
export function transact(fn) {
  const before = snapshot();
  const result = fn();
  const after = snapshot();
  if (after === before) return false;
  undoStack.push(before);
  if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
  redoStack.length = 0;
  syncHistory();
  state.updatedAt = Date.now();
  scheduleSave();
  return result === undefined ? true : result;
}

export function undo() {
  if (!undoStack.length) return false;
  if (ui.editing) ui.editing = null;
  redoStack.push(snapshot());
  restore(undoStack.pop());
  syncHistory();
  state.updatedAt = Date.now();
  scheduleSave();
  return true;
}

export function redo() {
  if (!redoStack.length) return false;
  if (ui.editing) ui.editing = null;
  undoStack.push(snapshot());
  restore(redoStack.pop());
  syncHistory();
  state.updatedAt = Date.now();
  scheduleSave();
  return true;
}

// ---------- 本地持久化（localStorage，500ms 防抖） ----------
function getStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

const FMT_KEYS = ['general', 'number', 'integer', 'percent', 'currency'];
const HEX = /^#[0-9a-fA-F]{6}$/;

// 清洗样式对象：只保留认识且合法的字段
export function sanitizeStyle(s) {
  if (!s || typeof s !== 'object') return null;
  const out = {};
  if (s.bold === true) out.bold = true;
  if (s.italic === true) out.italic = true;
  if (s.underline === true) out.underline = true;
  if (typeof s.color === 'string' && HEX.test(s.color)) out.color = s.color;
  if (typeof s.fill === 'string' && HEX.test(s.fill)) out.fill = s.fill;
  if (s.align === 'left' || s.align === 'center' || s.align === 'right') out.align = s.align;
  if (FMT_KEYS.includes(s.fmt)) out.fmt = s.fmt;
  return Object.keys(out).length ? out : null;
}

export function sanitizeCells(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const key of Object.keys(input)) {
    const pos = parseKey(key);
    if (!pos || !inGrid(pos.r, pos.c)) continue;
    const cell = input[key];
    if (!cell || typeof cell !== 'object') continue;
    const raw = cell.raw === undefined || cell.raw === null ? '' : String(cell.raw);
    const style = sanitizeStyle(cell.style);
    if (raw === '' && !style) continue;
    const next = { raw };
    if (style) next.style = style;
    out[key] = next;
  }
  return out;
}

export function sanitizeWidths(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const k of Object.keys(input)) {
    const c = Number(k);
    const w = Number(input[k]);
    if (!Number.isInteger(c) || c < 0 || c >= COLS || !Number.isFinite(w)) continue;
    const cw = clamp(Math.round(w), MIN_COL_W, MAX_COL_W);
    if (cw !== DEFAULT_COL_W) out[c] = cw;
  }
  return out;
}

let saveTimer = null;

export function scheduleSave() {
  ui.saving = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 500);
}

export function flushSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  ui.saving = false;
  const ls = getStorage();
  if (!ls) {
    ui.saveError = true;
    return false;
  }
  try {
    ls.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: 1,
        title: state.title,
        cells: state.cells,
        colWidths: state.colWidths,
        updatedAt: state.updatedAt || Date.now(),
      })
    );
    ui.savedAt = Date.now();
    ui.saveError = false;
    return true;
  } catch {
    ui.saveError = true;
    return false;
  }
}

// ---------- 示例工作簿 ----------
function seedDemo() {
  const header = { bold: true, fill: '#e3efe8', color: '#0e5c46', align: 'center' };
  const money = { fmt: 'currency' };
  const moneyBold = { fmt: 'currency', bold: true };
  const cells = {
    A1: { raw: '项目', style: header },
    B1: { raw: '预算 (¥)', style: header },
    C1: { raw: '实际 (¥)', style: header },
    D1: { raw: '差额 (¥)', style: header },

    A2: { raw: '房租' },
    B2: { raw: '3200', style: money },
    C2: { raw: '3200', style: money },
    D2: { raw: '=C2-B2', style: money },

    A3: { raw: '餐饮' },
    B3: { raw: '1800', style: money },
    C3: { raw: '1650', style: money },
    D3: { raw: '=C3-B3', style: money },

    A4: { raw: '交通' },
    B4: { raw: '300', style: money },
    C4: { raw: '260', style: money },
    D4: { raw: '=C4-B4', style: money },

    A5: { raw: '通讯' },
    B5: { raw: '128', style: money },
    C5: { raw: '128', style: money },
    D5: { raw: '=C5-B5', style: money },

    A6: { raw: '娱乐' },
    B6: { raw: '400', style: money },
    C6: { raw: '520', style: money },
    D6: { raw: '=C6-B6', style: money },

    A7: { raw: '合计', style: { bold: true } },
    B7: { raw: '=SUM(B2:B6)', style: moneyBold },
    C7: { raw: '=SUM(C2:C6)', style: moneyBold },
    D7: { raw: '=SUM(D2:D6)', style: moneyBold },

    A9: { raw: '使用提示', style: { bold: true, color: '#0e5c46' } },
    A10: { raw: '选中单元格直接输入，改一下 C 列的数字，合计和差额会自动重算。' },
    A11: { raw: '=IF(D7<0,"本月超支","本月有结余")', style: { bold: true, color: '#0e5c46' } },
    A12: { raw: '支持 SUM、AVERAGE、IF、VLOOKUP、SUMIF、COUNTIF、ROUND 等常用函数。' },

    F2: { raw: '预算使用率', style: { bold: true, color: '#0e5c46' } },
    F3: { raw: '=C7/B7', style: { fmt: 'percent' } },
    F4: { raw: '=COUNT(B2:B6)', style: { fmt: 'integer' } },
  };
  state.title = '家庭预算 · 示例';
  state.cells = cells;
  state.colWidths = { 0: 88, 1: 112, 2: 112, 3: 112, 4: 28, 5: 120 };
  state.updatedAt = Date.now();
}

function bindLifecycle() {
  if (typeof window === 'undefined' || window.__gezhiLifecycle) return;
  window.__gezhiLifecycle = true;
  // 关页或切到后台时立刻落盘，避免丢掉最后 500ms 内的改动
  const flush = () => {
    if (saveTimer) flushSave();
  };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}

// 启动时调用：有存档就读存档并清洗，没有就放示例数据。
// 返回 'restored' | 'seeded' | 'reset'（存档损坏时回到示例）
export function initWorkbook() {
  resetTransient();
  let raw = null;
  let broken = false;
  const ls = getStorage();
  if (ls) {
    try {
      raw = ls.getItem(STORAGE_KEY);
    } catch {
      raw = null;
    }
  }
  let saved = null;
  if (raw) {
    try {
      saved = JSON.parse(raw);
    } catch {
      broken = true;
    }
  }
  const ok = saved && typeof saved === 'object' && saved.cells && typeof saved.cells === 'object';
  if (ok) {
    state.title = typeof saved.title === 'string' && saved.title.trim() ? saved.title.trim().slice(0, 60) : '未命名表格';
    state.cells = sanitizeCells(saved.cells);
    state.colWidths = sanitizeWidths(saved.colWidths);
    state.updatedAt = Number(saved.updatedAt) || Date.now();
    ui.savedAt = state.updatedAt;
    bindLifecycle();
    return 'restored';
  }
  seedDemo();
  bindLifecycle();
  flushSave();
  return broken ? 'reset' : 'seeded';
}

// 清空撤销栈与界面状态（启动、测试用）
export function resetTransient() {
  undoStack.length = 0;
  redoStack.length = 0;
  syncHistory();
  ui.editing = null;
  ui.toast = '';
  ui.clipboardActive = false;
  clip.data = null;
  clip.sysText = null;
  ui.anchor.r = 0;
  ui.anchor.c = 0;
  ui.focus.r = 0;
  ui.focus.c = 0;
}

// ---------- 选区 ----------
export function selectCell(r, c) {
  const rr = clamp(Math.round(r), 0, ROWS - 1);
  const cc = clamp(Math.round(c), 0, COLS - 1);
  ui.anchor.r = rr;
  ui.anchor.c = cc;
  ui.focus.r = rr;
  ui.focus.c = cc;
}

// 方向键移动：不按 Shift 时收拢为单格并相对活动单元格移动；按 Shift 时把选区终点向同一方向扩展
export function moveSelection(dr, dc, extend = false) {
  if (extend) {
    ui.focus.r = clamp(ui.focus.r + dr, 0, ROWS - 1);
    ui.focus.c = clamp(ui.focus.c + dc, 0, COLS - 1);
    return;
  }
  selectCell(ui.anchor.r + dr, ui.anchor.c + dc);
}

export function selectAll() {
  ui.anchor.r = 0;
  ui.anchor.c = 0;
  ui.focus.r = ROWS - 1;
  ui.focus.c = COLS - 1;
}

// ---------- 写入辅助 ----------
function putCell(cells, r, c, raw, style) {
  const key = keyOf(r, c);
  if (raw === '' || raw === null || raw === undefined) {
    if (style && Object.keys(style).length) cells[key] = { raw: '', style };
    else delete cells[key];
    return;
  }
  const next = { raw: String(raw) };
  if (style && Object.keys(style).length) next.style = clone(style);
  cells[key] = next;
}

// 格式只作用在已有内容（或已有样式）的单元格上，完全空白的单元格不创建样式，
// 这样“全选后加粗”之类的操作不会凭空造出十万个空单元格。
function styleCell(cells, r, c, style) {
  const key = keyOf(r, c);
  const cell = cells[key];
  if (!cell || (cell.raw === '' && !cell.style)) {
    if (cell) delete cells[key];
    return;
  }
  const clean = sanitizeStyle(style);
  if (clean) {
    cell.style = clean;
  } else {
    delete cell.style;
    if (cell.raw === '') delete cells[key];
  }
}

// ---------- 编辑 ----------
export function setRaw(r, c, value) {
  if (!inGrid(r, c)) return false;
  const raw = value === null || value === undefined ? '' : String(value);
  return transact(() => {
    const key = keyOf(r, c);
    const cur = state.cells[key];
    putCell(state.cells, r, c, raw, cur && cur.style);
  });
}

// 开始编辑。focus=true 表示由表格内的编辑器接手焦点（F2、双击、直接打字），
// 从公式栏输入时 focus=false，让焦点留在公式栏里。
export function startEditing(r = ui.anchor.r, c = ui.anchor.c, draft, focus = false) {
  if (!inGrid(r, c)) return;
  const cell = state.cells[keyOf(r, c)];
  ui.editing = { r, c, draft: draft === undefined ? (cell && cell.raw) || '' : String(draft), focus: !!focus };
}

export function setDraft(text) {
  if (ui.editing) ui.editing.draft = text;
}

// 提交编辑。move=true 时按 Enter 的方向（dm 为 1/-1）移动选区。
export function commitEditing(move = 0) {
  const ed = ui.editing;
  if (!ed) return false;
  ui.editing = null;
  setRaw(ed.r, ed.c, ed.draft);
  if (move) selectCell(ed.r + move, ed.c);
  return true;
}

export function cancelEditing() {
  ui.editing = null;
}

// ---------- 清除 ----------
// Delete / Backspace：清空选区内容，保留格式
export function clearSelectionContent() {
  const { r1, r2, c1, c2 } = selBounds.value;
  return transact(() => {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const key = keyOf(r, c);
        const cell = state.cells[key];
        if (!cell) continue;
        if (cell.style) state.cells[key] = { raw: '', style: cell.style };
        else delete state.cells[key];
      }
    }
  });
}

// 清除格式：去掉选区的样式，空内容单元格一并删掉
export function clearSelectionFormatting() {
  const { r1, r2, c1, c2 } = selBounds.value;
  return transact(() => {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const key = keyOf(r, c);
        const cell = state.cells[key];
        if (!cell || !cell.style) continue;
        delete cell.style;
        if (cell.raw === '') delete state.cells[key];
      }
    }
  });
}

// ---------- 样式 ----------
export function setStyle(r, c, patch) {
  if (!inGrid(r, c)) return false;
  return transact(() => {
    const key = keyOf(r, c);
    const cell = state.cells[key];
    const merged = { ...((cell && cell.style) || {}), ...patch };
    for (const k of Object.keys(merged)) if (merged[k] === null || merged[k] === undefined || merged[k] === false) delete merged[k];
    styleCell(state.cells, r, c, merged);
  });
}

export function applyStyleToSelection(patch) {
  const { r1, r2, c1, c2 } = selBounds.value;
  return transact(() => {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const key = keyOf(r, c);
        const cell = state.cells[key];
        if (!cell) continue;
        const merged = { ...(cell.style || {}), ...patch };
        for (const k of Object.keys(merged)) if (merged[k] === null || merged[k] === undefined || merged[k] === false) delete merged[k];
        styleCell(state.cells, r, c, merged);
      }
    }
  });
}

// 工具栏开关：选区里所有单元格都有该样式则整体取消，否则整体加上
export function toggleStyleOnSelection(prop) {
  const { r1, r2, c1, c2 } = selBounds.value;
  let all = true;
  let any = false;
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const cell = state.cells[keyOf(r, c)];
      if (!cell || (cell.raw === '' && !cell.style)) continue;
      any = true;
      if (!(cell.style && cell.style[prop])) all = false;
    }
  }
  const next = any && all ? null : true;
  return applyStyleToSelection({ [prop]: next });
}

// ---------- 列宽 / 标题 ----------
export function setColumnWidth(c, width) {
  if (!Number.isInteger(c) || c < 0 || c >= COLS) return false;
  const w = clamp(Math.round(width), MIN_COL_W, MAX_COL_W);
  return transact(() => {
    if (w === DEFAULT_COL_W) delete state.colWidths[c];
    else state.colWidths[c] = w;
  });
}

// 拖动列宽时的实时预览：只改宽度，不记撤销、不触发保存。
// 松手时调用方先用它还原起点宽度，再调用 setColumnWidth 提交最终宽度，整次拖动只留一条历史。
export function previewColumnWidth(c, width) {
  if (!Number.isInteger(c) || c < 0 || c >= COLS) return false;
  const w = clamp(Math.round(width), MIN_COL_W, MAX_COL_W);
  if (w === DEFAULT_COL_W) delete state.colWidths[c];
  else state.colWidths[c] = w;
  return true;
}

export function setTitle(title) {
  const next = String(title ?? '').trim().slice(0, 60) || '未命名表格';
  if (next === state.title) return false;
  return transact(() => {
    state.title = next;
  });
}

// ---------- 剪贴板 ----------
// 内部剪贴板：保存原始内容和起点的绝对坐标，粘贴时按偏移量平移公式。
// 同时把显示文本写入系统剪贴板，方便粘到别的程序里。
export function copySelection(cut = false) {
  const { r1, r2, c1, c2 } = selBounds.value;
  const matrix = [];
  const text = [];
  for (let r = r1; r <= r2; r++) {
    const row = [];
    const line = [];
    for (let c = c1; c <= c2; c++) {
      const cell = state.cells[keyOf(r, c)];
      row.push(cell ? clone(cell) : null);
      line.push(displayText(keyOf(r, c)));
    }
    matrix.push(row);
    text.push(line);
  }
  const data = { r1, c1, r2, c2, cells: matrix };
  clip.data = data;
  clip.sysText = null;
  ui.clipboardActive = true;
  // 异步写系统剪贴板；不支持或被拒绝时静默忽略，内部粘贴仍然可用。
  // 写成功后记下写入的文本，粘贴时据此判断系统剪贴板有没有换成别处复制的内容。
  try {
    const cb = globalThis.navigator && globalThis.navigator.clipboard;
    if (cb && typeof cb.writeText === 'function') {
      const tsv = toTSV(text);
      Promise.resolve(cb.writeText(tsv)).then(
        () => {
          if (clip.data === data) clip.sysText = tsv;
        },
        () => {}
      );
    }
  } catch {
    /* 忽略 */
  }
  const w = c2 - c1 + 1;
  const h = r2 - r1 + 1;
  toast(cut ? `已剪切 ${w}×${h}` : `已复制 ${w}×${h}`);
  if (cut) clearSelectionContent();
  return true;
}

// 当前选区是否覆盖多格
function isMultiSelection() {
  const b = selBounds.value;
  return b.r1 !== b.r2 || b.c1 !== b.c2;
}

// 内部粘贴：把剪贴板内容写到 (r, c) 起始的位置。
// 单格复制且当前是多格选区时，填满整个选区（重复那一个格）；其余情况从 (r, c) 开始按原大小粘贴。
// 公式里的相对引用按“源单元格 → 目标单元格”的行列偏移平移。
export function pasteInternal(r, c) {
  const data = clip.data;
  if (!data || !inGrid(r, c)) return false;
  const rowsN = data.cells.length;
  const colsN = data.cells[0].length;
  const b = selBounds.value;
  const fill = rowsN === 1 && colsN === 1 && isMultiSelection();
  const r1 = fill ? b.r1 : r;
  const c1 = fill ? b.c1 : c;
  const r2 = fill ? b.r2 : r + rowsN - 1;
  const c2 = fill ? b.c2 : c + colsN - 1;
  return transact(() => {
    for (let rr = r1; rr <= Math.min(r2, ROWS - 1); rr++) {
      for (let cc = c1; cc <= Math.min(c2, COLS - 1); cc++) {
        const src = data.cells[(rr - r1) % rowsN][(cc - c1) % colsN];
        const key = keyOf(rr, cc);
        if (!src || (src.raw === '' && !src.style)) {
          delete state.cells[key];
          continue;
        }
        const raw = translateFormula(src.raw, rr - data.r1, cc - data.c1);
        const next = { raw };
        if (src.style) next.style = clone(src.style);
        state.cells[key] = next;
      }
    }
  });
}

// 外部文本粘贴（制表符 / 换行分隔，也支持 "带引号的分隔符"）。
// 单个值粘贴到多格选区时填满选区，否则从 (r, c) 开始按文本的行列展开。
export function pasteExternalText(r, c, text) {
  if (!inGrid(r, c)) return false;
  const rows = parseDelimited(text, '\t');
  if (!rows.length) return false;
  const rowsN = rows.length;
  const colsN = rows[0].length;
  const b = selBounds.value;
  const fill = rowsN === 1 && colsN === 1 && isMultiSelection();
  const r1 = fill ? b.r1 : r;
  const c1 = fill ? b.c1 : c;
  const r2 = fill ? b.r2 : r + rowsN - 1;
  const c2 = fill ? b.c2 : c + colsN - 1;
  return transact(() => {
    for (let rr = r1; rr <= Math.min(r2, ROWS - 1); rr++) {
      const src = rows[(rr - r1) % rowsN];
      for (let cc = c1; cc <= Math.min(c2, COLS - 1); cc++) {
        const raw = src[(cc - c1) % src.length];
        putCell(state.cells, rr, cc, raw, null);
      }
    }
  });
}

// 模块加载即初始化：读取本地存档，没有就写入示例工作簿
initWorkbook();
