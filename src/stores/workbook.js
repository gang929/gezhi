// 工作簿状态仓库：单元格数据、选区、撤销重做、剪贴板、本地持久化
// 纯逻辑（不依赖 DOM），可以在 Node 里配合 localStorage 垫片做单元测试。
import { reactive, computed } from 'vue';
import { keyOf, parseKey, clamp, displayOf, parseDelimited, toTSV } from '../core/utils.js';
import { evaluateWorkbook, translateFormula, shiftFormulaRefs } from '../core/engine/index.js';
import { parseCSV, toCSV, withBOM, safeFileName, sheetNameFromFile } from '../core/csv.js';
import { buildXLSX, readXLSX } from '../core/xlsx.js';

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
export const STORAGE_KEY = 'gezhi.workbook.v2';
export const LEGACY_V1_KEY = 'gezhi.workbook.v1';
export const STORAGE_VERSION = 2;
export const MAX_SHEETS = 20;
export const SHEET_NAME_MAX = 31;

// ---------- 状态 ----------
// state 是需要持久化的数据；ui 是界面状态（不进 localStorage）。
// v2 起一个工作簿包含多张工作表：sheets = [{ id, name, cells, colWidths }]。
// state.cells / state.colWidths 是「当前工作表」的读写入口（getter / setter），
// 网格、工具栏、公式栏等继续读写 state.cells 即可，不必关心工作表层级。
const EMPTY_MAP = Object.freeze({});
export function activeSheet() {
  return state.sheets.find((s) => s.id === state.activeSheetId) || state.sheets[0] || null;
}
function curSheet() {
  return activeSheet() || { cells: EMPTY_MAP, colWidths: EMPTY_MAP };
}

export const state = reactive({
  title: '',
  sheets: [], // [{ id, name, cells: { A1: { raw, style? } }, colWidths: { [列号]: 像素 } }]
  activeSheetId: '',
  updatedAt: 0,
  get cells() {
    return curSheet().cells;
  },
  set cells(v) {
    const s = activeSheet();
    if (s) s.cells = v;
  },
  get colWidths() {
    return curSheet().colWidths;
  },
  set colWidths(v) {
    const s = activeSheet();
    if (s) s.colWidths = v;
  },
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

// 撤销快照包含整个工作簿（标题、全部工作表、当前工作表）。
// 这样在工作表 A 做的修改，切到 B 之后撤销会自动回到 A 还原，重做再回到 B。
function snapshot() {
  return JSON.stringify({
    title: state.title,
    sheets: state.sheets,
    activeSheetId: state.activeSheetId,
  });
}

function restore(json) {
  const snap = JSON.parse(json);
  state.title = snap.title;
  state.sheets = snap.sheets;
  state.activeSheetId = snap.sheets.some((s) => s.id === snap.activeSheetId) ? snap.activeSheetId : (snap.sheets[0] && snap.sheets[0].id) || '';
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

// 工作表名：去掉首尾空格与控制字符，最长 31 个字符（与常见表格软件一致）
export function sanitizeSheetName(name) {
  return String(name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, SHEET_NAME_MAX);
}

// 清洗存档里的工作表数组：丢弃非法项、补全缺失的 id / 名称、重名加后缀。
// 返回的数组可能为空（调用方据此回退到示例）。
export function sanitizeSheets(input) {
  const out = [];
  if (!Array.isArray(input)) return out;
  const usedIds = new Set();
  const usedNames = new Set();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    if (out.length >= MAX_SHEETS) break;
    let id = typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 40) : '';
    if (!id || usedIds.has(id)) id = newSheetId();
    usedIds.add(id);
    const base = sanitizeSheetName(raw.name) || `工作表${out.length + 1}`;
    const name = dedupeSheetName(base, usedNames);
    usedNames.add(name.toLowerCase());
    out.push({ id, name, cells: sanitizeCells(raw.cells), colWidths: sanitizeWidths(raw.colWidths) });
  }
  return out;
}

// 在已用名称集合里给 base 找一个不冲突的名字（不区分大小写）：重名时追加「 (2)」「 (3)」…
function dedupeSheetName(base, usedLower) {
  if (!usedLower.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const cut = base.slice(0, SHEET_NAME_MAX - suffix.length).trimEnd();
    const candidate = cut + suffix;
    if (!usedLower.has(candidate.toLowerCase())) return candidate;
  }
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
        version: STORAGE_VERSION,
        title: state.title,
        activeSheetId: state.activeSheetId,
        sheets: state.sheets,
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
  const id = newSheetId();
  state.title = '家庭预算 · 示例';
  state.sheets = [{ id, name: '工作表1', cells: {}, colWidths: {} }];
  state.activeSheetId = id;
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
// v2 存档在 STORAGE_KEY；没有 v2 时会尝试读取旧的 v1（单工作表）存档并迁移成 v2，
// v1 键原样保留作为备份，不再写入。
// 返回 'restored' | 'seeded' | 'reset'（存档损坏时回到示例）
export function initWorkbook() {
  resetTransient();
  let broken = false;
  const ls = getStorage();
  const readJson = (key) => {
    if (!ls) return null;
    let raw = null;
    try {
      raw = ls.getItem(key);
    } catch {
      return null;
    }
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      broken = true;
      return null;
    }
  };

  let saved = null;
  let migrated = false;
  const v2 = readJson(STORAGE_KEY);
  if (v2 && typeof v2 === 'object' && Array.isArray(v2.sheets)) {
    saved = v2;
  } else if (v2 !== null) {
    broken = true; // v2 键存在但结构不对
  } else if (!broken) {
    const v1 = readJson(LEGACY_V1_KEY);
    if (v1 && typeof v1 === 'object' && v1.cells && typeof v1.cells === 'object') {
      const id = newSheetId();
      saved = {
        title: v1.title,
        activeSheetId: id,
        sheets: [{ id, name: '工作表1', cells: v1.cells, colWidths: v1.colWidths }],
        updatedAt: v1.updatedAt,
      };
      migrated = true;
    } else if (v1 !== null) {
      broken = true;
    }
  }

  if (saved) {
    const sheets = sanitizeSheets(saved.sheets);
    if (sheets.length) {
      state.title = typeof saved.title === 'string' && saved.title.trim() ? saved.title.trim().slice(0, 60) : '未命名表格';
      state.sheets = sheets;
      state.activeSheetId = sheets.some((s) => s.id === saved.activeSheetId) ? saved.activeSheetId : sheets[0].id;
      state.updatedAt = Number(saved.updatedAt) || Date.now();
      ui.savedAt = state.updatedAt;
      bindLifecycle();
      if (migrated) flushSave(); // 迁移结果立刻写成 v2
      return 'restored';
    }
    broken = true;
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

// ---------- 插入 / 删除行列 ----------
// 整张表的公式引用随行列变动重写；op = { axis, mode, at, count }
function shiftAllFormulas(cells, op) {
  for (const key of Object.keys(cells)) {
    const cell = cells[key];
    if (!cell || typeof cell.raw !== 'string' || cell.raw[0] !== '=') continue;
    const next = shiftFormulaRefs(cell.raw, op);
    if (next !== cell.raw) cells[key] = { ...cell, raw: next };
  }
  return cells;
}

// 按行列增删重排单元格：插入时插入点及之后的行/列后移，删除时被删范围清掉、之后的上前
function shiftCells(cells, op) {
  const out = {};
  const end = op.at + op.count;
  for (const key of Object.keys(cells)) {
    const pos = parseKey(key);
    if (!pos) continue;
    let { r, c } = pos;
    if (op.axis === 'row') {
      if (op.mode === 'insert') {
        if (r >= op.at) r += op.count;
      } else {
        if (r >= op.at && r < end) continue;
        if (r >= end) r -= op.count;
      }
    } else if (op.mode === 'insert') {
      if (c >= op.at) c += op.count;
    } else {
      if (c >= op.at && c < end) continue;
      if (c >= end) c -= op.count;
    }
    if (!inGrid(r, c)) continue;
    out[keyOf(r, c)] = clone(cells[key]);
  }
  return out;
}

// 列宽跟着列一起搬：插入时后移，删除时被删列丢弃、之后的左移
function shiftWidths(widths, op) {
  const out = {};
  const end = op.at + op.count;
  for (const k of Object.keys(widths)) {
    let c = Number(k);
    if (!Number.isInteger(c)) continue;
    if (op.mode === 'insert') {
      if (c >= op.at) c += op.count;
    } else {
      if (c >= op.at && c < end) continue;
      if (c >= end) c -= op.count;
    }
    if (c < 0 || c >= COLS) continue;
    out[c] = widths[k];
  }
  return out;
}

// 表格末尾若干行/列里是否还有数据（插入会把它们挤出去）
function hasCellsAtOrBeyond(cells, axis, from) {
  for (const key of Object.keys(cells)) {
    const pos = parseKey(key);
    if (!pos) continue;
    if ((axis === 'row' ? pos.r : pos.c) >= from) return true;
  }
  return false;
}

// 插入 / 删除行列的公共实现。整次操作只记一条撤销历史，公式引用同步调整。
function structuralEdit(axis, mode, at, count) {
  const total = axis === 'row' ? ROWS : COLS;
  const n = Math.trunc(Number(count));
  if (!Number.isInteger(at) || at < 0 || at >= total) return false;
  if (!Number.isFinite(n) || n < 1) return false;

  if (mode === 'insert') {
    const edge = total - n;
    if (at > edge || hasCellsAtOrBeyond(state.cells, axis, edge)) {
      toast(axis === 'row' ? `插入后会超出表格范围（最多 ${ROWS} 行），请先清理底部数据` : `插入后会超出表格范围（最多 ${COLS} 列），请先清理右侧数据`);
      return false;
    }
  }

  // 正在编辑的草稿先提交到原位置，再跟着行列一起移动
  if (ui.editing) commitEditing(0);

  const op = { axis, mode, at, count: n };
  const b = selBounds.value;
  const ok = transact(() => {
    const sheet = activeSheet();
    if (!sheet) return;
    sheet.cells = shiftAllFormulas(shiftCells(sheet.cells, op), op);
    if (axis === 'col') sheet.colWidths = shiftWidths(sheet.colWidths || {}, op);
  });
  if (!ok) return false;

  // 选区：插入时跟着原单元格下移/右移；删除时收拢到接替位置的单格
  if (mode === 'insert') {
    let a = axis === 'row' ? ui.anchor.r : ui.anchor.c;
    let f = axis === 'row' ? ui.focus.r : ui.focus.c;
    if (a >= at) a = Math.min(a + n, total - 1);
    if (f >= at) f = Math.min(f + n, total - 1);
    if (axis === 'row') {
      ui.anchor.r = a;
      ui.focus.r = f;
    } else {
      ui.anchor.c = a;
      ui.focus.c = f;
    }
  } else if (axis === 'row') {
    selectCell(Math.min(at, ROWS - 1), b.c1);
  } else {
    selectCell(b.r1, Math.min(at, COLS - 1));
  }
  return true;
}

export function insertRows(at, count = 1) {
  return structuralEdit('row', 'insert', at, count);
}

export function deleteRows(at, count = 1) {
  return structuralEdit('row', 'delete', at, count);
}

export function insertCols(at, count = 1) {
  return structuralEdit('col', 'insert', at, count);
}

export function deleteCols(at, count = 1) {
  return structuralEdit('col', 'delete', at, count);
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

// ---------- 工作表 ----------
let sheetSeq = 0;
function newSheetId() {
  sheetSeq++;
  return 's' + Date.now().toString(36) + sheetSeq.toString(36) + Math.random().toString(36).slice(2, 6);
}

function nextDefaultSheetName() {
  const used = new Set(state.sheets.map((s) => s.name.toLowerCase()));
  for (let n = 1; ; n++) {
    const name = `工作表${n}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

// 切换当前工作表：界面操作，不进撤销历史；切换前提交当前草稿，选区回到 A1。
// 撤销历史跨工作表共享（快照里带 activeSheetId），撤销别的表上的修改会自动切回去。
export function setActiveSheet(id) {
  if (id === state.activeSheetId) return false;
  if (!state.sheets.some((s) => s.id === id)) return false;
  if (ui.editing) commitEditing(0);
  state.activeSheetId = id;
  selectCell(0, 0);
  return true;
}

// 新增工作表并切换过去。name 省略时自动取「工作表N」；重名（不区分大小写）自动加后缀。
export function addSheet(name) {
  if (state.sheets.length >= MAX_SHEETS) {
    toast(`最多 ${MAX_SHEETS} 张工作表`);
    return null;
  }
  if (ui.editing) commitEditing(0);
  const used = new Set(state.sheets.map((s) => s.name.toLowerCase()));
  const base = sanitizeSheetName(name) || nextDefaultSheetName();
  const sheet = { id: newSheetId(), name: dedupeSheetName(base, used), cells: {}, colWidths: {} };
  transact(() => {
    state.sheets.push(sheet);
    state.activeSheetId = sheet.id;
  });
  selectCell(0, 0);
  return activeSheet();
}

// 重命名：去空格、最长 31 个字符；空名或与其他工作表重名时拒绝（返回 false，由界面还原输入框）。
export function renameSheet(id, name) {
  const sheet = state.sheets.find((s) => s.id === id);
  if (!sheet) return false;
  const next = sanitizeSheetName(name);
  if (!next || next === sheet.name) return false;
  const used = new Set(state.sheets.filter((s) => s.id !== id).map((s) => s.name.toLowerCase()));
  if (used.has(next.toLowerCase())) return false;
  return transact(() => {
    sheet.name = next;
  });
}

// 删除工作表：至少保留一张；删除的是当前表时切换到相邻的一侧。可撤销。
export function deleteSheet(id) {
  if (state.sheets.length <= 1) {
    toast('至少保留一张工作表');
    return false;
  }
  const idx = state.sheets.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  const wasActive = state.activeSheetId === id;
  if (wasActive && ui.editing) ui.editing = null;
  const ok = transact(() => {
    state.sheets.splice(idx, 1);
    if (wasActive) state.activeSheetId = state.sheets[Math.min(idx, state.sheets.length - 1)].id;
  });
  if (wasActive) selectCell(0, 0);
  return ok;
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

// ---------- 填充柄 ----------
// 填充范围上限：超过这个格数不允许一次填充，也不显示填充柄（避免整表选区卡顿）
export const MAX_FILL_CELLS = 20000;

// 纯数字文本（不含公式、百分比、千分位等）才参与等差序列，其余一律按复制平铺
function pureNumberOf(cell) {
  if (!cell || typeof cell.raw !== 'string') return null;
  const text = cell.raw.trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

// 等差数列生成的新值写回文本时消掉浮点噪声（0.1、0.2 → 0.3 而不是 0.30000000000000004）
const formatSeriesNumber = (n) => String(Number(n.toPrecision(12)));

const mod = (a, n) => ((a % n) + n) % n;

// 拖填充柄到 (r, c) 时的目标范围：只在行或列一个方向上扩展（以超出选区更多的方向为准），
// 返回 { r1, r2, c1, c2, vertical, down/right }；目标落在选区内、越界或超过上限时返回 null。
export function fillBoundsTo(r, c) {
  const b = selBounds.value;
  if (!Number.isInteger(r) || !Number.isInteger(c) || !inGrid(r, c)) return null;
  const rowOver = Math.max(b.r1 - r, r - b.r2);
  const colOver = Math.max(b.c1 - c, c - b.c2);
  if (rowOver <= 0 && colOver <= 0) return null;
  const vertical = rowOver >= colOver;
  const out = vertical
    ? { r1: Math.min(b.r1, r), r2: Math.max(b.r2, r), c1: b.c1, c2: b.c2, vertical: true, down: r > b.r2 }
    : { r1: b.r1, r2: b.r2, c1: Math.min(b.c1, c), c2: Math.max(b.c2, c), vertical: false, right: c > b.c2 };
  if ((out.r2 - out.r1 + 1) * (out.c2 - out.c1 + 1) > MAX_FILL_CELLS) return null;
  return out;
}

// 拖填充柄从当前选区填充到 (r, c)。整次只记一条撤销历史，完成后选区扩为填充后的整个范围：
// - 复制：按源区域平铺，公式随「源格 → 目标格」的偏移平移，样式一起复制；
// - 等差序列：纵向（或横向）且源列（或源行）里至少有 2 个纯数字时，按最后两个数的差继续外推；
// - 只有一个数字时按复制处理；源格是空格时会把目标格清空。
export function autoFillTo(r, c) {
  const f = fillBoundsTo(r, c);
  if (!f) return false;
  if (ui.editing) commitEditing(0);
  const b = selBounds.value;
  const src = [];
  for (let rr = b.r1; rr <= b.r2; rr++) {
    const row = [];
    for (let cc = b.c1; cc <= b.c2; cc++) {
      const cell = state.cells[keyOf(rr, cc)];
      row.push(cell ? clone(cell) : null);
    }
    src.push(row);
  }
  const h = src.length;
  const w = src[0].length;

  const ok = transact(() => {
    if (f.vertical) {
      for (let cc = f.c1; cc <= f.c2; cc++) {
        const colIdx = cc - b.c1;
        const vals = src.map((row) => pureNumberOf(row[colIdx]));
        const series = h >= 2 && vals.every((v) => v !== null);
        const step = series ? vals[h - 1] - vals[h - 2] : 0;
        for (let rr = f.r1; rr <= f.r2; rr++) {
          if (rr >= b.r1 && rr <= b.r2) continue;
          if (series) {
            const k = f.down ? rr - b.r2 : rr - b.r1;
            const base = f.down ? vals[h - 1] : vals[0];
            const baseCell = src[f.down ? h - 1 : 0][colIdx];
            putCell(state.cells, rr, cc, formatSeriesNumber(base + step * k), baseCell && baseCell.style);
          } else {
            const si = mod(rr - b.r1, h);
            const scell = src[si][colIdx];
            if (!scell || (scell.raw === '' && !scell.style)) {
              delete state.cells[keyOf(rr, cc)];
              continue;
            }
            putCell(state.cells, rr, cc, translateFormula(scell.raw, rr - (b.r1 + si), 0), scell.style);
          }
        }
      }
    } else {
      for (let rr = f.r1; rr <= f.r2; rr++) {
        const rowIdx = rr - b.r1;
        const vals = src[rowIdx].map((cell) => pureNumberOf(cell));
        const series = w >= 2 && vals.every((v) => v !== null);
        const step = series ? vals[w - 1] - vals[w - 2] : 0;
        for (let cc = f.c1; cc <= f.c2; cc++) {
          if (cc >= b.c1 && cc <= b.c2) continue;
          if (series) {
            const k = f.right ? cc - b.c2 : cc - b.c1;
            const base = f.right ? vals[w - 1] : vals[0];
            const baseCell = src[rowIdx][f.right ? w - 1 : 0];
            putCell(state.cells, rr, cc, formatSeriesNumber(base + step * k), baseCell && baseCell.style);
          } else {
            const sj = mod(cc - b.c1, w);
            const scell = src[rowIdx][sj];
            if (!scell || (scell.raw === '' && !scell.style)) {
              delete state.cells[keyOf(rr, cc)];
              continue;
            }
            putCell(state.cells, rr, cc, translateFormula(scell.raw, 0, cc - (b.c1 + sj)), scell.style);
          }
        }
      }
    }
  });
  if (!ok) return false;
  ui.anchor.r = f.r1;
  ui.anchor.c = f.c1;
  ui.focus.r = f.r2;
  ui.focus.c = f.c2;
  return true;
}

// ---------- 导入导出（CSV / .xlsx） ----------
// 存储层只负责把数据变成文本 / 字节或解析回来，不触发浏览器下载（下载由界面层用 Blob 完成）。

// 一张工作表从左上角到「最右下有内容的格子」之间的显示值矩阵（CSV 导出用显示文本，如 ¥5,828.00、98.8%）。
function sheetDisplayMatrix(sheet) {
  const cells = sheet.cells || {};
  const res = sheet.id === state.activeSheetId ? results.value : evaluateWorkbook(cells, ROWS, COLS);
  let maxR = -1;
  let maxC = -1;
  for (const key of Object.keys(cells)) {
    const pos = parseKey(key);
    if (!pos) continue;
    const cell = cells[key];
    if (!cell || cell.raw === '' || cell.raw === undefined || cell.raw === null) continue;
    if (pos.r > maxR) maxR = pos.r;
    if (pos.c > maxC) maxC = pos.c;
  }
  if (maxR < 0) return [];
  const out = [];
  for (let r = 0; r <= maxR; r++) {
    const row = [];
    for (let c = 0; c <= maxC; c++) {
      const cell = cells[keyOf(r, c)];
      row.push(displayOf(res[keyOf(r, c)], cell && cell.style && cell.style.fmt).text);
    }
    out.push(row);
  }
  return out;
}

// 导出当前工作表（或指定的表）为 CSV：{ filename, content }，content 带 BOM（方便 Excel 识别 UTF-8 中文）。
// 表里没有任何内容时返回空内容的 CSV。
export function exportCSV(sheetId) {
  const sheet = sheetId ? state.sheets.find((s) => s.id === sheetId) : activeSheet();
  if (!sheet) return null;
  const text = toCSV(sheetDisplayMatrix(sheet));
  const filename = `${safeFileName(state.title, '格纸工作簿')}-${safeFileName(sheet.name, '工作表')}.csv`;
  return { filename, content: withBOM(text) };
}

// 导出整个工作簿为 .xlsx：{ filename, bytes }。公式带上当前计算结果的缓存值。
export function exportXLSX() {
  const sheets = state.sheets.map((s) => ({
    name: s.name,
    cells: s.cells,
    colWidths: s.colWidths,
    results: s.id === state.activeSheetId ? results.value : evaluateWorkbook(s.cells, ROWS, COLS),
  }));
  const bytes = buildXLSX(sheets);
  return { filename: `${safeFileName(state.title, '格纸工作簿')}.xlsx`, bytes };
}

// 把导入得到的工作表追加到工作簿末尾并切换到第一张导入的表；整次导入只记一条撤销历史。
// 超过 MAX_SHEETS 时只取能放下的部分，一张也放不下时提示并返回空数组。
function appendImportedSheets(items) {
  if (!items.length) return [];
  if (ui.editing) commitEditing(0);
  const room = MAX_SHEETS - state.sheets.length;
  if (room <= 0) {
    toast(`最多 ${MAX_SHEETS} 张工作表，请先删除一些工作表再导入`, 2600);
    return [];
  }
  const picked = items.slice(0, room);
  const used = new Set(state.sheets.map((s) => s.name.toLowerCase()));
  const added = picked.map((it, i) => {
    const base = sanitizeSheetName(it.name) || `导入的工作表${i + 1}`;
    const name = dedupeSheetName(base, used);
    used.add(name.toLowerCase());
    return { id: newSheetId(), name, cells: it.cells || {}, colWidths: it.colWidths || {} };
  });
  transact(() => {
    state.sheets.push(...added);
    state.activeSheetId = added[0].id;
  });
  selectCell(0, 0);
  if (items.length > room) toast(`最多 ${MAX_SHEETS} 张工作表，只导入了前 ${room} 张`, 3200);
  return added;
}

// 导入 CSV 文本：不覆盖现有数据，新建一张以文件名命名的工作表并切换过去。
// 字段内容保持文本原样（数字仍是数字文本，由公式引擎按数字计算）；以 = 开头的字段按公式写入。
// 超出 2000 行 / 52 列的部分截掉并提示；没有可导入内容时返回 null。
export function importCSV(text, fileName = '导入.csv') {
  const matrix = parseCSV(text);
  let truncated = false;
  const rows = matrix.slice(0, ROWS);
  if (matrix.length > ROWS) truncated = true;
  const cells = {};
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] || [];
    if (row.length > COLS) truncated = true;
    const lim = Math.min(row.length, COLS);
    for (let c = 0; c < lim; c++) {
      const raw = row[c];
      if (raw === '' || raw === null || raw === undefined) continue;
      putCell(cells, r, c, raw, null);
    }
  }
  if (Object.keys(cells).length === 0) {
    toast('CSV 文件里没有可导入的内容');
    return null;
  }
  const added = appendImportedSheets([{ name: sheetNameFromFile(fileName), cells, colWidths: {} }]);
  if (!added.length) return null;
  if (truncated) toast(`已导入到「${added[0].name}」，超出表格范围（${ROWS} 行 / ${COLS} 列）的内容已截掉`, 3600);
  else toast(`已导入 CSV，新增工作表「${added[0].name}」`);
  return added[0];
}

// 导入 .xlsx（Uint8Array / ArrayBuffer）：把工作簿里的工作表全部追加为新工作表（重名自动加后缀），
// 整次导入只记一条撤销历史。文件不是有效的 .xlsx 或没有工作表时提示并返回 null。
export function importXLSX(bytes, fileName = '导入.xlsx') {
  let book;
  try {
    book = readXLSX(bytes);
  } catch (e) {
    toast((e && e.message) || '读取 .xlsx 失败', 3200);
    return null;
  }
  if (!book.sheets.length) {
    toast('这个 .xlsx 里没有可导入的工作表');
    return null;
  }
  const items = book.sheets.map((s) => ({
    name: s.name,
    cells: sanitizeCells(s.cells),
    colWidths: sanitizeWidths(s.colWidths),
  }));
  const added = appendImportedSheets(items);
  if (!added.length) return null;
  const label = added.length === 1 ? `已导入工作表「${added[0].name}」` : `已导入 ${added.length} 张工作表（${added.map((s) => s.name).join('、')}）`;
  if (items.length <= added.length) toast(label, 2600);
  return added[0];
}

// 模块加载即初始化：读取本地存档，没有就写入示例工作簿
initWorkbook();
