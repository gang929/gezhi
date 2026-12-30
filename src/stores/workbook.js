// 工作簿状态仓库：单元格数据、选区、撤销重做、剪贴板、本地持久化
// 纯逻辑（不依赖 DOM），可以在 Node 里配合 localStorage 垫片做单元测试。
import { reactive, computed, watch, nextTick } from 'vue';
import { keyOf, parseKey, clamp, displayOf, parseDelimited, toTSV, colName, isValidFmtCode, stepFormatDecimals, numberToText } from '../core/utils.js';
import { evaluateWorkbook, translateFormula, shiftFormulaRefs, moveFormulaRefs, renameSheetRefs, breakSheetRefs } from '../core/engine/index.js';
import { parseCSV, toCSV, withBOM, safeFileName, sheetNameFromFile } from '../core/csv.js';
import { buildXLSX, readXLSX } from '../core/xlsx.js';
import { scanCells, stepIndex, replaceOccurrences } from '../core/find.js';
import { sanitizeCF, evaluateCF, CF_LIMIT } from '../core/cf.js';
import {
  DV_LIMIT,
  sanitizeValidation,
  sanitizeValidations,
  shiftValidations,
  describeDV,
  dvErrorText,
  dvListValues,
  checkDV,
  parseRawResult,
} from '../core/validation.js';
import { focusGrid, revealCell, dismissPanels } from '../core/bridge.js';
import { precedentsOf, dependentsOf, buildEvalSteps } from '../core/audit.js';
import { canonicalFunction } from '../core/functionMeta.js';
import {
  parseT2CConfig,
  splitLine,
  rowSignature,
  findDuplicateRows,
  inferFlashFill,
  sanitizeSeriesConfig,
  seriesValues,
  shiftCellBlock,
  SERIES_LIMIT,
} from '../core/dataclean.js';
import {
  CUSTOM_LISTS,
  sanitizeCustomLists,
  sanitizeCriterion,
  sanitizeFilter,
  parseRangeRef,
  evalCriterion,
  top10Threshold,
  matchTop10,
  matchAdvancedRow,
  compareSortCells,
  compareSortValues,
  sortValueOf,
  colorRankMap,
  sanitizeSortKey,
} from '../core/sort.js';

// ---------- 常量：网格尺寸。Grid.vue 的行列标题尺寸直接从 CSS 变量读取，改这里即可 ----------
export const ROWS = 2000;
export const COLS = 52;
export const ROW_H = 28;
export const COL_HEADER_H = 28;
export const ROW_HEADER_W = 48;
export const DEFAULT_COL_W = 96;
export const MIN_COL_W = 40;
export const MAX_COL_W = 480;
export const MIN_ROW_H = 16;
export const MAX_ROW_H = 400;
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
const EMPTY_MERGES = Object.freeze([]);
const EMPTY_CF = Object.freeze([]);
const EMPTY_VALIDATIONS = Object.freeze([]);
export function activeSheet() {
  return state.sheets.find((s) => s.id === state.activeSheetId) || state.sheets[0] || null;
}
function curSheet() {
  return activeSheet() || { cells: EMPTY_MAP, colWidths: EMPTY_MAP };
}

// 存档里的定义名称：只保留名称合法、引用非空、同名的第一条
function sanitizeNames(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const n of list) {
    if (!n || typeof n !== 'object') continue;
    const name = String(n.name ?? '').trim();
    const refersTo = String(n.refersTo ?? '').trim();
    if (!name || !refersTo) continue;
    const k = name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ name, refersTo });
  }
  return out;
}

// 存档 / 快照里的计算选项：只接受合法值，其余用默认
function sanitizeCalc(input) {
  const out = { mode: 'auto', iterate: false, maxIterations: 100, maxChange: 0.001 };
  if (!input || typeof input !== 'object') return out;
  if (input.mode === 'manual') out.mode = 'manual';
  if (input.iterate === true) out.iterate = true;
  const it = Number(input.maxIterations);
  if (Number.isFinite(it)) out.maxIterations = clamp(Math.trunc(it), 1, 1000);
  const mc = Number(input.maxChange);
  if (Number.isFinite(mc) && mc >= 0) out.maxChange = mc;
  return out;
}

export const DEFAULT_FONT = Object.freeze({ font: '', size: 13 });

export const state = reactive({
  title: '',
  sheets: [], // [{ id, name, cells: { A1: { raw, style? } }, colWidths: { [列号]: 像素 } }]
  activeSheetId: '',
  defaultFont: { ...DEFAULT_FONT }, // 工作簿默认字体：单元格未显式指定字体 / 字号时使用
  customLists: [], // 用户自定义排序序列：数组的数组（内置序列见 core/sort.js CUSTOM_LISTS）
  names: [], // 定义名称：[{ name, refersTo }]（refersTo 为引用文本，如 工作表1!$A$1:$A$10 或 =0.1）
  calc: { mode: 'auto', iterate: false, maxIterations: 100, maxChange: 0.001 }, // 计算选项：自动 / 手动计算、循环引用迭代计算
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
  get rowHeights() {
    return curSheet().rowHeights || EMPTY_MAP;
  },
  set rowHeights(v) {
    const s = activeSheet();
    if (!s) return;
    if (v && Object.keys(v).length) s.rowHeights = v;
    else delete s.rowHeights;
  },
  get hiddenRows() {
    return curSheet().hiddenRows || EMPTY_MAP;
  },
  set hiddenRows(v) {
    const s = activeSheet();
    if (!s) return;
    if (v && Object.keys(v).length) s.hiddenRows = v;
    else delete s.hiddenRows;
  },
  get hiddenCols() {
    return curSheet().hiddenCols || EMPTY_MAP;
  },
  set hiddenCols(v) {
    const s = activeSheet();
    if (!s) return;
    if (v && Object.keys(v).length) s.hiddenCols = v;
    else delete s.hiddenCols;
  },
  // 冻结窗格：冻结的行数 / 列数（0 表示不冻结），只读入口，修改走 freeze 系列动作
  get frozenRows() {
    return curSheet().frozenRows || 0;
  },
  get frozenCols() {
    return curSheet().frozenCols || 0;
  },
  // 合并单元格：当前表的合并区列表 [{ r1, c1, r2, c2 }]（只读入口，修改走 merge 系列动作）
  get merges() {
    return curSheet().merges || EMPTY_MERGES;
  },
  // 条件格式规则列表（数组顺序即优先级，只读入口，修改走 cf 系列动作）
  get cf() {
    return curSheet().cf || EMPTY_CF;
  },
  // 数据验证规则列表（数组顺序即优先级，只读入口，修改走数据验证动作）
  get validations() {
    return curSheet().validations || EMPTY_VALIDATIONS;
  },
  // 排序与筛选：当前表的筛选状态（自动筛选 / 高级筛选，只读入口，修改走筛选动作）
  get filter() {
    return curSheet().filter || null;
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
  borderPaint: null, // 绘制边框模式：{ s: 线型, c: 颜色 } | null
  formatPainter: null, // 格式刷：{ style: 样式对象 | null, locked: 是否双击锁定 } | null
  formatDialog: false, // 「设置单元格格式」对话框是否打开（Ctrl+1 / 右键菜单「设置单元格格式…」）
  sortDialog: false, // 「排序」对话框是否打开
  advFilterDialog: false, // 「高级筛选」对话框是否打开
  dvDialog: false, // 「数据验证」对话框是否打开
  circleInvalid: false, // 是否圈释无效数据（数据验证）
  dupDialog: false, // 「删除重复项」对话框是否打开
  t2cDialog: false, // 「分列」对话框是否打开
  seriesDialog: false, // 「序列」对话框是否打开
  namesDialog: false, // 「名称管理器」对话框是否打开
  cellsDialog: '', // 「插入 / 删除单元格」对话框：'' | 'insert' | 'delete'
  showFormulas: false, // 是否显示公式（公式格显示原文）
  fnDialog: false, // 「插入函数」对话框
  evalDialog: false, // 「逐步求值」对话框
  errCheckDialog: false, // 「错误检查」对话框
  watchDialog: false, // 「监视窗口」是否显示
  watches: [], // 监视窗口列表：[{ id, sheetId, r, c }]
  trace: null, // 追踪高亮：{ kind: 'prec' | 'dep' | 'err', sheetId, cells: [{ sheetId, r, c }] } | null
  errorRules: { errors: true }, // 错误检查规则（目前只有：公式结果为错误值）
  evalTarget: null, // 逐步求值目标：{ sheetId, r, c } | null
  wbConfirm: '', // 顶栏文件菜单的工作簿级确认：'' | 'new' 新建空白 | 'demo' 重置示例 | 'open' 打开 .xlsx 替换
  sheetMoveId: '', // 「移动或复制工作表」对话框：目标工作表 id（'' 表示关闭）
  sheetUnhide: false, // 「取消隐藏」对话框是否打开
});

// 内部剪贴板是响应式的：复制后网格要在源区域画一圈流动虚线
// { r1, c1, r2, c2, cells: [[{ raw, style } | null]] }
// sysText 记录最近一次写进系统剪贴板的文本（写入成功才有值），粘贴时用来判断
// 系统剪贴板是否已被别的程序改写：一致才走内部粘贴（保留公式），否则按外部文本粘贴。
export const clip = reactive({ data: null, sysText: null });

// ---------- 计算结果（派生状态） ----------
// 跨工作表求值需要传当前表名与全部工作表；book 里的 cells 直接引用各表的 cells 对象
function bookOf(override) {
  return state.sheets.map((s) => (override && override.id === s.id ? { name: s.name, cells: override.cells } : { name: s.name, cells: s.cells }));
}
function evalOpts(sheet) {
  return {
    sheet: sheet.name,
    book: bookOf(),
    hiddenRows: sheet.hiddenRows || {},
    names: state.names,
    iterate: state.calc.iterate,
    maxIterations: state.calc.maxIterations,
    maxChange: state.calc.maxChange,
  };
}
function evalSheet(sheet) {
  if (!sheet) return {};
  return evaluateWorkbook(sheet.cells, ROWS, COLS, evalOpts(sheet));
}

// 手动计算模式下的结果缓存：{ version, sheets: { [sheetId]: results } }。version 自增触发依赖刷新。
// 切到手动计算时先存入当前结果，之后只有按 F9 / 「开始计算」才更新；切回自动计算时清空。
const manualCalc = reactive({ version: 0, sheets: {} });

export const results = computed(() => {
  const s = activeSheet();
  if (!s) return {};
  if (state.calc.mode === 'manual') {
    void manualCalc.version;
    return manualCalc.sheets[s.id] || {};
  }
  return evalSheet(s);
});

// 当前表结果里的 #CIRC! 数量（状态栏提示循环引用）
export const circularInfo = computed(() => {
  const r = results.value;
  let n = 0;
  for (const k of Object.keys(r)) {
    const c = r[k];
    if (c && c.error === '#CIRC!') n++;
  }
  return n;
});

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

// 条件格式求值结果：{ [key]: { fill?, color?, bold? } }，随单元格数据 / 公式结果 / 规则变化实时重算
export const cfResults = computed(() => evaluateCF(state.cf, state.cells, results.value, ROWS, COLS));

// 数据验证：第一条覆盖该格的规则生效；空白单元格不在此列（只检查已有内容的格子）
export function validationAt(r, c) {
  for (const rule of state.validations) {
    if (r >= rule.r1 && r <= rule.r2 && c >= rule.c1 && c <= rule.c2) return rule;
  }
  return null;
}

// 校验 (r, c) 处写入 raw 是否通过该格的数据验证规则；返回 { ok, rule }
export function checkCellInput(rule, r, c, raw) {
  if (!rule) return { ok: true, rule: null };
  const text = raw === undefined || raw === null ? '' : String(raw);
  let value;
  let error = null;
  if (text.startsWith('=')) {
    if (text === '=') return { ok: true, rule }; // 只有 '=' 视为空公式
    const temp = { ...state.cells, [keyOf(r, c)]: { raw: text } };
    const cur = activeSheet();
    const book = cur ? bookOf({ id: cur.id, cells: temp }) : undefined;
    const out = evaluateWorkbook(temp, ROWS, COLS, cur ? { sheet: cur.name, book, names: state.names } : undefined)[keyOf(r, c)];
    if (out && out.error) error = out.error;
    else value = out ? out.value : undefined;
  } else {
    const parsed = parseRawResult(text);
    if (parsed && parsed.error) error = parsed.error;
    else value = parsed ? parsed.value : undefined;
  }
  const list = rule.type === 'list' ? dvListValues(rule, state.cells, results.value, ROWS, COLS) : null;
  const res = checkDV(rule, {
    raw: text,
    value,
    error,
    row: r,
    col: c,
    cells: state.cells,
    results: results.value,
    list,
    rows: ROWS,
    cols: COLS,
  });
  return { ok: res.ok, rule };
}

function dvFailToast(rule, prefix = '') {
  const title = rule.errorTitle || '输入值无效';
  toast(`${prefix}${title}：${dvErrorText(rule)}`, 2800);
}

// 无效数据映射：{ [key]: true }，供「圈释无效数据」在网格上描红圈
export const invalidMap = computed(() => {
  const out = {};
  const rules = state.validations;
  if (!rules.length) return out;
  const cells = state.cells;
  for (const key of Object.keys(cells)) {
    const cell = cells[key];
    if (!cell || cell.raw === '' || cell.raw === undefined || cell.raw === null) continue;
    const pos = parseKey(key);
    if (!pos) continue;
    let rule = null;
    for (const r of rules) {
      if (pos.r >= r.r1 && pos.r <= r.r2 && pos.c >= r.c1 && pos.c <= r.c2) {
        rule = r;
        break;
      }
    }
    if (!rule) continue;
    if (!checkCellInput(rule, pos.r, pos.c, cell.raw).ok) out[key] = true;
  }
  return out;
});

// 规则的下拉列表值（序列规则）
export function listItemsFor(rule) {
  if (!rule || rule.type !== 'list') return [];
  return dvListValues(rule, state.cells, results.value, ROWS, COLS);
}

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
    names: state.names,
    activeSheetId: state.activeSheetId,
    defaultFont: state.defaultFont,
    customLists: state.customLists,
    calc: state.calc,
  });
}

function restore(json) {
  const snap = JSON.parse(json);
  state.title = snap.title;
  state.sheets = snap.sheets;
  state.names = Array.isArray(snap.names) ? snap.names : [];
  const restoredActive = snap.sheets.find((s) => s.id === snap.activeSheetId && !s.hidden);
  state.activeSheetId = restoredActive ? restoredActive.id : ((snap.sheets.find((s) => !s.hidden) || snap.sheets[0])?.id || '');
  state.defaultFont = sanitizeDefaultFont(snap.defaultFont);
  state.customLists = sanitizeCustomLists(snap.customLists);
  state.calc = sanitizeCalc(snap.calc);
  manualCalc.sheets = {};
  manualCalc.version++;
  if (state.calc.mode === 'manual') recalcAll();
}

export function sanitizeDefaultFont(input) {
  const out = { ...DEFAULT_FONT };
  if (!input || typeof input !== 'object') return out;
  if (typeof input.font === 'string') {
    const f = input.font.trim();
    if (f && f.length <= 40 && !/[\u0000-\u001f<>]/.test(f)) out.font = f;
  }
  const size = Number(input.size);
  if (Number.isFinite(size) && size >= 6 && size <= 96) out.size = Math.trunc(size);
  return out;
}

// 设置工作簿默认字体（撤销一步生效；只影响没有显式字体 / 字号的单元格）
export function setDefaultFont(patch) {
  const next = sanitizeDefaultFont({ ...state.defaultFont, ...(patch || {}) });
  return transact(() => {
    state.defaultFont = next;
  });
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

const FMT_KEYS = ['general', 'number', 'integer', 'percent', 'currency', 'thousands', 'accounting', 'date', 'datetime', 'time', 'scientific', 'fraction', 'text'];
const HEX = /^#[0-9a-fA-F]{6}$/;
export const BORDER_STYLES = ['thin', 'medium', 'thick', 'dashed', 'dotted', 'double'];
export const BORDER_DEFAULT_COLOR = '#1b2a23';

// 清洗单元格边框：{ t/r/b/l: { s, c }, d: { s, c, dir: 'up'|'down' } }
export function sanitizeBorder(b) {
  if (!b || typeof b !== 'object') return null;
  const side = (v, diag) => {
    if (!v || typeof v !== 'object' || !BORDER_STYLES.includes(v.s)) return null;
    const out = { s: v.s, c: typeof v.c === 'string' && HEX.test(v.c) ? v.c : BORDER_DEFAULT_COLOR };
    if (diag) out.dir = v.dir === 'up' ? 'up' : 'down';
    return out;
  };
  const out = {};
  for (const k of ['t', 'r', 'b', 'l']) {
    const v = side(b[k], false);
    if (v) out[k] = v;
  }
  const d = side(b.d, true);
  if (d) out.d = d;
  return Object.keys(out).length ? out : null;
}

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
  if (typeof s.font === 'string') {
    const font = s.font.trim();
    if (font && font.length <= 40 && !/[\u0000-\u001f<>]/.test(font)) out.font = font;
  }
  if (typeof s.size === 'number' && Number.isFinite(s.size) && s.size >= 6 && s.size <= 96) out.size = Math.trunc(s.size);
  if (s.strike === true) out.strike = true;
  if (s.script === 'super' || s.script === 'sub') out.script = s.script;
  if (s.valign === 'top' || s.valign === 'middle' || s.valign === 'bottom') out.valign = s.valign;
  if (s.wrap === true) out.wrap = true;
  const border = sanitizeBorder(s.border);
  if (border) out.border = border;
  if (FMT_KEYS.includes(s.fmt)) out.fmt = s.fmt;
  else if (typeof s.fmt === 'string') {
    // 受控的自定义数字格式 / 日期格式代码（来自 xlsx 导入）：限长、去掉控制字符
    const fmt = s.fmt.trim();
    if (isValidFmtCode(fmt)) out.fmt = fmt;
  }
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

export function sanitizeRowHeights(input) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const k of Object.keys(input)) {
    const r = Number(k);
    const h = Number(input[k]);
    if (!Number.isInteger(r) || r < 0 || r >= ROWS || !Number.isFinite(h)) continue;
    const hh = clamp(Math.round(h), MIN_ROW_H, MAX_ROW_H);
    if (hh !== ROW_H) out[r] = hh;
  }
  return out;
}

export function sanitizeHidden(input, total) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const k of Object.keys(input)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || i >= total || !input[k]) continue;
    out[i] = true;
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

// 冻结行数 / 列数清洗：只接受 0 到 total-1 的整数，其余按 0 处理
export function sanitizeFrozen(n, total) {
  const v = Math.trunc(Number(n));
  if (!Number.isFinite(v) || v <= 0) return 0;
  return clamp(v, 0, total - 1);
}

// 两个矩形区域是否有重叠
function overlaps(a, b) {
  return a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;
}

// 清洗合并单元格列表：至少 2 格、在表格范围内、互不重叠；按行优先排序
export function sanitizeMerges(input) {
  const out = [];
  if (!Array.isArray(input)) return out;
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const r1 = Math.trunc(Number(raw.r1));
    const c1 = Math.trunc(Number(raw.c1));
    const r2 = Math.trunc(Number(raw.r2));
    const c2 = Math.trunc(Number(raw.c2));
    if (![r1, c1, r2, c2].every(Number.isInteger)) continue;
    const a = Math.min(r1, r2);
    const b = Math.max(r1, r2);
    const l = Math.min(c1, c2);
    const d = Math.max(c1, c2);
    if (a < 0 || l < 0 || b >= ROWS || d >= COLS) continue;
    if (a === b && l === d) continue;
    const m = { r1: a, c1: l, r2: b, c2: d };
    if (out.some((o) => overlaps(o, m))) continue;
    out.push(m);
  }
  out.sort((x, y) => x.r1 - y.r1 || x.c1 - y.c1);
  return out;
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
    const entry = { id, name, cells: sanitizeCells(raw.cells), colWidths: sanitizeWidths(raw.colWidths) };
    const rowHeights = sanitizeRowHeights(raw.rowHeights);
    if (Object.keys(rowHeights).length) entry.rowHeights = rowHeights;
    const hiddenRows = sanitizeHidden(raw.hiddenRows, ROWS);
    if (Object.keys(hiddenRows).length) entry.hiddenRows = hiddenRows;
    const hiddenCols = sanitizeHidden(raw.hiddenCols, COLS);
    if (Object.keys(hiddenCols).length) entry.hiddenCols = hiddenCols;
    const frozenRows = sanitizeFrozen(raw.frozenRows, ROWS);
    const frozenCols = sanitizeFrozen(raw.frozenCols, COLS);
    if (frozenRows) entry.frozenRows = frozenRows;
    if (frozenCols) entry.frozenCols = frozenCols;
    const merges = sanitizeMerges(raw.merges);
    if (merges.length) entry.merges = merges;
    const cf = sanitizeCF(raw.cf, ROWS, COLS);
    if (cf.length) entry.cf = cf;
    const validations = sanitizeValidations(raw.validations, ROWS, COLS);
    if (validations.length) entry.validations = validations;
    const filter = sanitizeFilter(raw.filter, ROWS, COLS);
    if (filter) entry.filter = filter;
    // 工作表标签颜色（#rrggbb，缺省 / 非法视为无颜色）与隐藏状态
    if (typeof raw.color === 'string' && HEX.test(raw.color)) entry.color = raw.color.toLowerCase();
    if (raw.hidden === true) entry.hidden = true;
    out.push(entry);
  }
  // 至少保留一张可见工作表：全部被标记隐藏时取消第一张的隐藏
  if (out.length && out.every((s) => s.hidden)) delete out[0].hidden;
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
        names: state.names,
        defaultFont: state.defaultFont,
        customLists: state.customLists,
        calc: state.calc,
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

// ---------- 工作簿级操作：新建空白 / 重置示例 / 打开整本 .xlsx 替换 ----------
// 三者都会重置工作簿内容并清空撤销历史（等同于打开新文件），立即写入本地存档。
function resetWorkbookMeta() {
  state.names = [];
  state.customLists = [];
  state.defaultFont = { ...DEFAULT_FONT };
  state.calc = sanitizeCalc(null);
  manualCalc.sheets = {};
  manualCalc.version++;
}

export function newWorkbook() {
  resetTransient();
  resetWorkbookMeta();
  const sheet = { id: newSheetId(), name: '工作表1', cells: {}, colWidths: {} };
  state.title = '未命名表格';
  state.sheets = [sheet];
  state.activeSheetId = sheet.id;
  state.updatedAt = Date.now();
  selectCell(0, 0);
  flushSave();
  return true;
}

export function resetDemoWorkbook() {
  resetTransient();
  resetWorkbookMeta();
  seedDemo();
  selectCell(0, 0);
  flushSave();
  return true;
}

// 打开整本 .xlsx 作为当前工作簿（替换全部现有内容）。文件无效时提示并保持原工作簿不变，返回 null。
export function openWorkbookXLSX(bytes, fileName = '工作簿.xlsx') {
  let book;
  try {
    book = readXLSX(bytes);
  } catch (e) {
    toast((e && e.message) || '读取 .xlsx 失败', 3200);
    return null;
  }
  const sheets = sanitizeSheets(book.sheets);
  if (!sheets.length) {
    toast('这个 .xlsx 里没有工作表', 2600);
    return null;
  }
  resetTransient();
  resetWorkbookMeta();
  const base = String(fileName || '').replace(/\.xlsx$/i, '').trim().slice(0, 60);
  state.title = base || '未命名表格';
  state.sheets = sheets;
  const first = sheets.find((s) => !s.hidden) || sheets[0];
  if (first && first.hidden) delete first.hidden;
  state.activeSheetId = first.id;
  state.names = sanitizeNames(book.names);
  state.updatedAt = Date.now();
  selectCell(0, 0);
  flushSave();
  return sheets.length;
}

// 顶栏文件菜单的工作簿级确认对话框：kind = 'new' | 'demo' | 'open'
export function requestWorkbookConfirm(kind) {
  if (kind !== 'new' && kind !== 'demo' && kind !== 'open') return false;
  ui.wbConfirm = kind;
  return true;
}

export function cancelWorkbookConfirm() {
  ui.wbConfirm = '';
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
  state.calc = sanitizeCalc(null);
  manualCalc.sheets = {};
  manualCalc.version++;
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
      const savedActive = sheets.find((s) => s.id === saved.activeSheetId && !s.hidden);
      state.activeSheetId = savedActive ? savedActive.id : (sheets.find((s) => !s.hidden) || sheets[0]).id;
      state.defaultFont = sanitizeDefaultFont(saved.defaultFont);
      state.customLists = sanitizeCustomLists(saved.customLists);
      state.updatedAt = Number(saved.updatedAt) || Date.now();
      state.names = sanitizeNames(saved.names);
      state.calc = sanitizeCalc(saved.calc);
      if (state.calc.mode === 'manual') recalcAll(); // 手动模式：载入后先算出一次结果作为基准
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
  ui.formatPainter = null;
  ui.borderPaint = null;
  ui.formatDialog = false;
  ui.sortDialog = false;
  ui.advFilterDialog = false;
  ui.dvDialog = false;
  ui.circleInvalid = false;
  ui.dupDialog = false;
  ui.t2cDialog = false;
  ui.seriesDialog = false;
  ui.namesDialog = false;
  ui.cellsDialog = '';
  ui.showFormulas = false;
  ui.fnDialog = false;
  ui.evalDialog = false;
  ui.errCheckDialog = false;
  ui.watchDialog = false;
  ui.watches = [];
  ui.trace = null;
  ui.evalTarget = null;
  ui.wbConfirm = '';
  ui.sheetMoveId = '';
  ui.sheetUnhide = false;
  clip.data = null;
  clip.sysText = null;
  ui.anchor.r = 0;
  ui.anchor.c = 0;
  ui.focus.r = 0;
  ui.focus.c = 0;
  resetFind();
}

// ---------- 选区 ----------
export function selectCell(r, c) {
  let rr = clamp(Math.round(r), 0, ROWS - 1);
  let cc = clamp(Math.round(c), 0, COLS - 1);
  // 点在合并区里的任意格都选中合并区左上角（锚点）
  const m = mergeAt(rr, cc);
  if (m) {
    rr = m.r1;
    cc = m.c1;
  }
  ui.anchor.r = rr;
  ui.anchor.c = cc;
  ui.focus.r = rr;
  ui.focus.c = cc;
  // 查找栏打开时，手工选中命中格（包括再次点选当前活动格，此时 activeKey 不变、
  // 上面的 watcher 不会触发）应让该格成为游标并清掉动作反馈；切换工作表的内部收拢选区不算。
  if (find.open && !findSheetJustChanged) {
    find.unlocated = false;
    find.feedback = null;
  }
}

// 方向键移动：不按 Shift 时收拢为单格并相对活动单元格移动；按 Shift 时把选区终点向同一方向扩展
export function moveSelection(dr, dc, extend = false) {
  if (extend) {
    let fr = clamp(ui.focus.r + dr, 0, ROWS - 1);
    let fc = clamp(ui.focus.c + dc, 0, COLS - 1);
    const fm = mergeAt(fr, fc);
    if (fm && (fm.r1 !== fr || fm.c1 !== fc)) {
      // 扩展选区时落进合并区：落到合并区靠移动方向的一侧
      if (dr > 0) fr = fm.r2;
      else if (dr < 0) fr = fm.r1;
      if (dc > 0) fc = fm.c2;
      else if (dc < 0) fc = fm.c1;
    }
    ui.focus.r = fr;
    ui.focus.c = fc;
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

// 与 styleCell 相同，但允许给空白格建立「只有样式」的单元格（边框 / 绘制边框用，Excel 里空白格也能加边框）
function styleCellForce(cells, r, c, style) {
  const key = keyOf(r, c);
  const cell = cells[key] || { raw: '' };
  const clean = sanitizeStyle(style);
  if (clean) {
    cell.style = clean;
    cells[key] = cell;
  } else if (cells[key]) {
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
  const rule = validationAt(ed.r, ed.c);
  if (rule) {
    const res = checkCellInput(rule, ed.r, ed.c, ed.draft);
    if (!res.ok && rule.style === 'stop') {
      // 停止样式：拒绝输入，丢弃草稿并保留原值，提示原因
      ui.editing = null;
      dvFailToast(rule);
      return false;
    }
    if (!res.ok) {
      // 警告 / 信息样式：允许写入，但给出提示（需要用户留意）
      setRaw(ed.r, ed.c, ed.draft);
      ui.editing = null;
      dvFailToast(rule, rule.style === 'warning' ? '警告：' : '提示：');
      if (move) selectCell(ed.r + move, ed.c);
      return true;
    }
  }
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
function shiftAllFormulas(cells, op, selfName) {
  for (const key of Object.keys(cells)) {
    const cell = cells[key];
    if (!cell || typeof cell.raw !== 'string' || cell.raw[0] !== '=') continue;
    const next = shiftFormulaRefs(cell.raw, op, selfName);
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
function shiftIndexed(map, op, total) {
  const out = {};
  const end = op.at + op.count;
  for (const k of Object.keys(map || {})) {
    let i = Number(k);
    if (!Number.isInteger(i)) continue;
    if (op.mode === 'insert') {
      if (i >= op.at) i += op.count;
    } else {
      if (i >= op.at && i < end) continue;
      if (i >= end) i -= op.count;
    }
    if (i < 0 || i >= total) continue;
    out[i] = map[k];
  }
  return out;
}
function shiftWidths(widths, op) {
  return shiftIndexed(widths, op, COLS);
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
    sheet.cells = shiftAllFormulas(shiftCells(sheet.cells, op), op, sheet.name);
    if (axis === 'col') {
      sheet.colWidths = shiftWidths(sheet.colWidths || {}, op);
      const hc = shiftIndexed(sheet.hiddenCols || {}, op, COLS);
      if (Object.keys(hc).length) sheet.hiddenCols = hc;
      else delete sheet.hiddenCols;
    } else {
      const rh = shiftIndexed(sheet.rowHeights || {}, op, ROWS);
      if (Object.keys(rh).length) sheet.rowHeights = rh;
      else delete sheet.rowHeights;
      const hr = shiftIndexed(sheet.hiddenRows || {}, op, ROWS);
      if (Object.keys(hr).length) sheet.hiddenRows = hr;
      else delete sheet.hiddenRows;
    }
    // 冻结边界随行列增删移动：在冻结区内插入时边界下移 / 右移，删除时收缩（不越过表格范围）
    const fk = axis === 'row' ? 'frozenRows' : 'frozenCols';
    const maxF = (axis === 'row' ? ROWS : COLS) - 1;
    let fv = sheet[fk] || 0;
    if (mode === 'insert' && at < fv) fv = Math.min(fv + n, maxF);
    else if (mode === 'delete' && at < fv) fv = fv - Math.min(n, fv - at);
    if (fv) sheet[fk] = fv;
    else delete sheet[fk];
    // 合并区跟着行列增删移动 / 收缩 / 丢弃
    const nextMerges = shiftMerges(sheet.merges, op);
    if (nextMerges.length) sheet.merges = nextMerges;
    else delete sheet.merges;
    // 条件格式规则的作用范围跟着行列增删移动 / 收缩 / 丢弃
    const nextCF = shiftCF(sheet.cf, op);
    if (nextCF.length) sheet.cf = nextCF;
    else delete sheet.cf;
    // 数据验证规则的作用范围跟着行列增删移动 / 收缩 / 丢弃
    const nextDV = shiftValidations(sheet.validations, op, ROWS, COLS);
    if (nextDV.length) sheet.validations = nextDV;
    else delete sheet.validations;
    // 筛选范围（含高级筛选的条件区域）跟着行列增删移动 / 收缩 / 丢弃
    const nextFilter = shiftFilter(sheet.filter, op);
    if (nextFilter) sheet.filter = nextFilter;
    else delete sheet.filter;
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

// ---------- 拖拽移动单元格区域 ----------
// 把源矩形整体平移 (dr, dc)：内容与样式一起移动（覆盖目标区），源区清空；
// 被移动格里的公式按偏移平移（绝对引用不动），其他公式里指向源区的引用跟着移动；合并区跟着走，
// 与目标重叠的合并区清除。一步撤销，成功后选区跟到新位置。
export function moveRange(r1, c1, r2, c2, dr, dc) {
  const h = r2 - r1 + 1;
  const w = c2 - c1 + 1;
  if (h <= 0 || w <= 0 || (!dr && !dc)) return false;
  const tr1 = r1 + dr;
  const tc1 = c1 + dc;
  const tr2 = r2 + dr;
  const tc2 = c2 + dc;
  if (tr1 < 0 || tc1 < 0 || tr2 >= ROWS || tc2 >= COLS) {
    toast('不能移出表格范围');
    return false;
  }
  if (ui.editing) commitEditing(0);
  const src = { r1, c1, r2, c2 };
  const dst = { r1: tr1, c1: tc1, r2: tr2, c2: tc2 };
  const ok = transact(() => {
    const sheet = activeSheet();
    if (!sheet) return;
    // 合并区：完全在源区域里的跟着平移，其余与源区或目标区相交的清除
    const inside = (m) => m.r1 >= r1 && m.r2 <= r2 && m.c1 >= c1 && m.c2 <= c2;
    const movedMerges = (sheet.merges || []).filter(inside).map((m) => ({ r1: m.r1 + dr, c1: m.c1 + dc, r2: m.r2 + dr, c2: m.c2 + dc }));
    if (sheet.merges && sheet.merges.length) {
      const rest = sheet.merges.filter((m) => !inside(m) && !overlaps(m, src) && !overlaps(m, dst));
      const merged = sanitizeMerges([...rest, ...movedMerges]);
      if (merged.length) sheet.merges = merged;
      else delete sheet.merges;
    }
    // 取源区内容并清空源区与目标区
    const payload = [];
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const key = keyOf(r, c);
        const cell = sheet.cells[key];
        if (cell) {
          payload.push([r, c, clone(cell)]);
          delete sheet.cells[key];
        }
      }
    }
    for (let r = tr1; r <= tr2; r++) for (let c = tc1; c <= tc2; c++) delete sheet.cells[keyOf(r, c)];
    // 写到目标位置：被移动格里的公式按偏移平移
    const movedKeys = new Set();
    for (const [r, c, cell] of payload) {
      const key = keyOf(r + dr, c + dc);
      const next = { raw: translateFormula(cell.raw, dr, dc) };
      if (cell.style) next.style = cell.style;
      sheet.cells[key] = next;
      movedKeys.add(key);
    }
    // 其他公式里指向源区域的引用跟随移动
    for (const key of Object.keys(sheet.cells)) {
      if (movedKeys.has(key)) continue;
      const pos = parseKey(key);
      if (!pos || (pos.r >= r1 && pos.r <= r2 && pos.c >= c1 && pos.c <= c2)) continue;
      const cell = sheet.cells[key];
      if (!cell || typeof cell.raw !== 'string' || cell.raw[0] !== '=') continue;
      const next = moveFormulaRefs(cell.raw, src, dr, dc, sheet.name);
      if (next !== cell.raw) cell.raw = next;
    }
  });
  if (ok) {
    selectCell(tr1, tc1);
    ui.focus.r = tr2;
    ui.focus.c = tc2;
    toast(`已移动 ${w}×${h}`);
  }
  return ok;
}

// ---------- 排序与筛选 ----------
// 单元格求值结果 + 原文 / 样式，供筛选与排序读取；空单元格也返回统一结构
function cellInfoAt(cells, res, r, c) {
  const key = keyOf(r, c);
  const cell = cells[key];
  const out = res ? res[key] : null;
  const fmt = cell && cell.style ? cell.style.fmt : undefined;
  return {
    raw: cell && cell.raw !== undefined && cell.raw !== null ? String(cell.raw) : '',
    value: out && !out.error ? out.value : null,
    error: out && out.error ? out.error : null,
    display: displayOf(out, fmt).text,
    fmt: fmt || '',
    style: (cell && cell.style) || null,
  };
}

// 自动筛选 / 高级筛选隐藏的行（当前工作表，不包含手动隐藏行）
function computeFilterHidden(sheet, res) {
  const out = {};
  const f = sheet && sheet.filter;
  if (!f || !sheet.cells) return out;
  if (f.kind === 'auto') {
    const cols = Object.keys(f.criteria || {})
      .map(Number)
      .filter((c) => Number.isInteger(c) && c >= f.c1 && c <= f.c2);
    if (!cols.length) return out;
    const thresholds = {};
    for (const c of cols) {
      const cr = f.criteria[c];
      if (cr && cr.type === 'top10') {
        const vals = [];
        for (let r = f.r1 + 1; r <= f.r2; r++) {
          const info = cellInfoAt(sheet.cells, res, r, c);
          if (typeof info.value === 'number' && !info.error) vals.push(info.value);
        }
        thresholds[c] = top10Threshold(vals, cr);
      }
    }
    for (let r = f.r1 + 1; r <= f.r2; r++) {
      let hide = false;
      for (const c of cols) {
        const cr = f.criteria[c];
        const info = cellInfoAt(sheet.cells, res, r, c);
        if (cr.type === 'top10') {
          if (!matchTop10(info.value, thresholds[c], cr)) {
            hide = true;
            break;
          }
        } else if (!evalCriterion(info, cr)) {
          hide = true;
          break;
        }
      }
      if (hide) out[r] = true;
    }
    return out;
  }
  // 高级筛选：表头 = 筛选范围首行，条件区域首行是字段名、下面每行是一组 AND 条件（行间 OR）
  const headers = [];
  for (let c = f.c1; c <= f.c2; c++) headers.push(cellInfoAt(sheet.cells, res, f.r1, c).display);
  const critHeaders = [];
  for (let c = f.cc1; c <= f.cc2; c++) critHeaders.push(cellInfoAt(sheet.cells, res, f.cr1, c).raw);
  const critRows = [];
  for (let r = f.cr1 + 1; r <= f.cr2; r++) {
    const row = [];
    for (let c = f.cc1; c <= f.cc2; c++) row.push(cellInfoAt(sheet.cells, res, r, c).raw);
    critRows.push(row);
  }
  for (let r = f.r1 + 1; r <= f.r2; r++) {
    const row = [];
    for (let c = f.c1; c <= f.c2; c++) row.push(cellInfoAt(sheet.cells, res, r, c));
    if (!matchAdvancedRow(row, headers, critHeaders, critRows)) out[r] = true;
  }
  return out;
}

export const filterHiddenRows = computed(() => computeFilterHidden(activeSheet(), results.value));
// 网格渲染用：手动隐藏行 + 筛选隐藏行（只读）
export const hiddenRowMap = computed(() => {
  const manual = state.hiddenRows;
  const filtered = filterHiddenRows.value;
  if (!filtered || !Object.keys(filtered).length) return manual;
  return { ...manual, ...filtered };
});

// 筛选范围 / 条件区域随行列增删调整
function shiftFilter(f, op) {
  if (!f) return null;
  const nums = f.kind === 'advanced' ? ['cr1', 'cc1', 'cr2', 'cc2'] : null;
  const shiftOne = (r1, c1, r2, c2, requireTwoRows) => {
    if (op.axis === 'row') [r1, r2] = shiftSeg(r1, r2, op);
    else [c1, c2] = shiftSeg(c1, c2, op);
    if (r1 < 0 || c1 < 0 || r2 >= ROWS || c2 >= COLS || r1 > r2 || c1 > c2) return null;
    if (requireTwoRows && r2 <= r1) return null;
    return { r1, c1, r2, c2 };
  };
  const base = shiftOne(f.r1, f.c1, f.r2, f.c2, true);
  if (!base) return null;
  const out = { kind: f.kind, ...base };
  if (f.kind === 'auto') {
    const criteria = {};
    for (const k of Object.keys(f.criteria || {})) {
      let col = Number(k);
      if (op.axis === 'col') {
        if (op.mode === 'insert') {
          if (col >= op.at) col += op.count;
        } else {
          if (col >= op.at && col < op.at + op.count) continue;
          if (col >= op.at + op.count) col -= op.count;
        }
      }
      if (col < base.c1 || col > base.c2) continue;
      criteria[col] = f.criteria[k];
    }
    out.criteria = criteria;
    return out;
  }
  if (nums) {
    const cr = shiftOne(f.cr1, f.cc1, f.cr2, f.cc2, false);
    if (!cr) return null;
    Object.assign(out, { cr1: cr.r1, cc1: cr.c1, cr2: cr.r2, cc2: cr.c2 });
  }
  return out;
}

// 当前选区：单个单元格时按连续数据块（当前区域）扩张；空格返回 null
export function currentRegionBounds(r, c) {
  const cells = state.cells;
  const has = (rr, cc) => {
    const cell = cells[keyOf(rr, cc)];
    return !!(cell && cell.raw !== undefined && cell.raw !== null && cell.raw !== '');
  };
  if (!inGrid(r, c) || !has(r, c)) return null;
  let r1 = r, r2 = r, c1 = c, c2 = c;
  let grew = true;
  while (grew) {
    grew = false;
    for (let cc = c1; cc <= c2 && !grew; cc++) {
      if (r1 > 0 && has(r1 - 1, cc)) {
        r1--;
        grew = true;
      } else if (r2 < ROWS - 1 && has(r2 + 1, cc)) {
        r2++;
        grew = true;
      }
    }
    for (let rr = r1; rr <= r2 && !grew; rr++) {
      if (c1 > 0 && has(rr, c1 - 1)) {
        c1--;
        grew = true;
      } else if (c2 < COLS - 1 && has(rr, c2 + 1)) {
        c2++;
        grew = true;
      }
    }
  }
  return { r1, c1, r2, c2 };
}

// 排序 / 筛选 / 条件求和等动作的作用范围：多格选区直接用选区，单格时用当前区域
function actionRange() {
  const b = selBounds.value;
  if (b.r1 === b.r2 && b.c1 === b.c2) {
    const reg = currentRegionBounds(b.r1, b.c1);
    if (reg) return reg;
  }
  return { r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2 };
}

export function currentActionRange() {
  return actionRange();
}

// 第一行 / 第一列是不是标题：全部非空且是文本，同时数据区里至少有一个数值
export function detectHeader(range, byRow) {
  if (!range) return false;
  const res = results.value;
  if (!byRow) {
    if (range.r2 <= range.r1) return false;
    let allText = true;
    for (let c = range.c1; c <= range.c2; c++) {
      const info = cellInfoAt(state.cells, res, range.r1, c);
      if (!info.display.trim()) continue;
      const sv = sortValueOf(res[keyOf(range.r1, c)]);
      if (sv.rank !== 1) allText = false;
    }
    if (!allText) return false;
    let hasNumber = false;
    for (let r = range.r1 + 1; r <= range.r2 && !hasNumber; r++) {
      for (let c = range.c1; c <= range.c2; c++) {
        if (sortValueOf(res[keyOf(r, c)]).rank === 0) {
          hasNumber = true;
          break;
        }
      }
    }
    return hasNumber;
  }
  if (range.c2 <= range.c1) return false;
  let allText = true;
  for (let r = range.r1; r <= range.r2; r++) {
    if (!cellInfoAt(state.cells, res, r, range.c1).display.trim()) continue;
    if (sortValueOf(res[keyOf(r, range.c1)]).rank !== 1) allText = false;
  }
  if (!allText) return false;
  let hasNumber = false;
  for (let c = range.c1 + 1; c <= range.c2 && !hasNumber; c++) {
    for (let r = range.r1; r <= range.r2; r++) {
      if (sortValueOf(res[keyOf(r, c)]).rank === 0) {
        hasNumber = true;
        break;
      }
    }
  }
  return hasNumber;
}

// 排序范围里是否碰到合并单元格（碰到就拒绝排序，与常见表格软件一致）
function rangeHasMerge(range) {
  const merges = state.merges || [];
  return merges.some((m) => overlaps(m, range));
}

// 排序核心：opts = { keys: [{ col|row, on, order, listId, color }], byRow, hasHeader, range? }
// 按列排序时 keys[].col 是绝对列号；byRow 时 keys[].row 是绝对行号。
// 只排可见行（手动隐藏 / 筛选隐藏的行留在原地不参与），被移动格里的公式随移动平移相对引用，样式随内容一起移动。一步撤销。
export function applySort(opts = {}) {
  const byRow = !!opts.byRow;
  const range = opts.range ? { ...opts.range } : actionRange();
  if (!range) return false;
  const hasHeader = opts.hasHeader !== undefined ? !!opts.hasHeader : detectHeader(range, byRow);
  const rawKeys = Array.isArray(opts.keys) ? opts.keys : [];
  const keys = [];
  for (const k of rawKeys) {
    const clean = sanitizeSortKey(k);
    if (!clean) continue;
    if (byRow) {
      if (clean.index < range.r1 || clean.index > range.r2) continue;
    } else if (clean.index < range.c1 || clean.index > range.c2) continue;
    keys.push(clean);
  }
  if (!keys.length) {
    toast('没有可用的排序条件');
    return false;
  }
  if (rangeHasMerge(range)) {
    toast('排序区域包含合并单元格，无法排序');
    return false;
  }
  const sheet = activeSheet();
  if (!sheet) return false;
  const hidden = hiddenRowMap.value;
  const res = results.value;
  const limits = {
    rowStart: range.r1 + (hasHeader && !byRow ? 1 : 0),
    rowEnd: range.r2,
    colStart: range.c1 + (hasHeader && byRow ? 1 : 0),
    colEnd: range.c2,
  };
  const lines = [];
  if (!byRow) {
    for (let r = limits.rowStart; r <= limits.rowEnd; r++) if (!hidden[r]) lines.push(r);
  } else {
    for (let c = limits.colStart; c <= limits.colEnd; c++) if (!sheet.hiddenCols || !sheet.hiddenCols[c]) lines.push(c);
  }
  if (lines.length <= 1) {
    toast('排序区域没有可排序的数据行');
    return false;
  }
  // 预计算每个排序键上各行的比较值
  const colorRanks = keys.map((k) => {
    if (k.on !== 'fill' && k.on !== 'font') return null;
    const prop = k.on === 'font' ? 'color' : 'fill';
    const colors = [];
    for (const line of lines) {
      const r = byRow ? k.index : line;
      const c = byRow ? line : k.index;
      const cell = sheet.cells[keyOf(r, c)];
      if (cell && cell.style && cell.style[prop]) colors.push(cell.style[prop]);
    }
    return colorRankMap(colors);
  });
  const lineInfo = new Map();
  for (const line of lines) {
    const metas = keys.map((k, i) => {
      const r = byRow ? k.index : line;
      const c = byRow ? line : k.index;
      const info = cellInfoAt(sheet.cells, res, r, c);
      return { sv: sortValueOf(res[keyOf(r, c)]), style: info.style };
    });
    lineInfo.set(line, metas);
  }
  const order = lines
    .map((line, idx) => ({ line, idx }))
    .sort((a, b) => {
      const ma = lineInfo.get(a.line);
      const mb = lineInfo.get(b.line);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const d = compareSortCells(ma[i], mb[i], k, state.customLists, colorRanks[i]);
        if (d !== 0) {
          // 空白单元格（按值 / 自定义序列）始终排在最后，不随升序降序翻转
          if (k.on === 'value' || k.on === 'custom') {
            const ba = ma[i].sv.rank === 4;
            const bb = mb[i].sv.rank === 4;
            if (ba !== bb) return ba ? 1 : -1;
          }
          return k.order === 'desc' ? -d : d;
        }
      }
      return a.idx - b.idx; // 稳定排序
    })
    .map((o) => o.line);
  // 顺序没有变化时不必记一步撤销，但仍给出「已排序」反馈
  if (order.every((line, i) => line === lines[i])) {
    toast('已排序');
    return true;
  }
  const ok = transact(() => {
    if (!byRow) {
      const payload = [];
      for (let i = 0; i < lines.length; i++) {
        const src = order[i];
        const dst = lines[i];
        for (let c = range.c1; c <= range.c2; c++) {
          const cell = sheet.cells[keyOf(src, c)];
          if (cell) payload.push({ dst, c, cell: clone(cell), dr: dst - src, dc: 0 });
        }
      }
      for (const dst of lines) for (let c = range.c1; c <= range.c2; c++) delete sheet.cells[keyOf(dst, c)];
      for (const item of payload) {
        const next = { raw: translateFormula(item.cell.raw, item.dr, item.dc) };
        if (item.cell.style) next.style = item.cell.style;
        sheet.cells[keyOf(item.dst, item.c)] = next;
      }
    } else {
      const payload = [];
      for (let i = 0; i < lines.length; i++) {
        const src = order[i];
        const dst = lines[i];
        for (let r = range.r1; r <= range.r2; r++) {
          const cell = sheet.cells[keyOf(r, src)];
          if (cell) payload.push({ dst, r, cell: clone(cell), dr: 0, dc: dst - src });
        }
      }
      for (const dst of lines) for (let r = range.r1; r <= range.r2; r++) delete sheet.cells[keyOf(r, dst)];
      for (const item of payload) {
        const next = { raw: translateFormula(item.cell.raw, item.dr, item.dc) };
        if (item.cell.style) next.style = item.cell.style;
        sheet.cells[keyOf(item.r, item.dst)] = next;
      }
    }
  });
  if (ok) toast('已排序');
  return ok;
}

// 快速排序：按活动单元格所在列（或选区首列）升序 / 降序
export function quickSort(order = 'asc') {
  const b = selBounds.value;
  const range = actionRange();
  if (!range) return false;
  const active = ui.anchor;
  const idx = active.c >= range.c1 && active.c <= range.c2 ? active.c : range.c1;
  return applySort({ keys: [{ col: idx, on: 'value', order }], byRow: false, range });
}

export function sortAsc() {
  return quickSort('asc');
}
export function sortDesc() {
  return quickSort('desc');
}

export function openSortDialog() {
  ui.editing = null;
  ui.sortDialog = true;
}
export function closeSortDialog() {
  ui.sortDialog = false;
}

// 自定义序列：新增（返回序号） / 删除
export function addCustomList(text) {
  const parts = String(text ?? '').split(/[,，、\n\r;；\t]+/).map((t) => t.trim()).filter(Boolean);
  // 借用 sanitizeCustomLists 的清洗规则
  const clean = sanitizeCustomLists([parts])[0];
  if (!clean) return -1;
  const key = clean.join('\u0001').toLowerCase();
  const dup = state.customLists.findIndex((l) => l.join('\u0001').toLowerCase() === key);
  if (dup >= 0) return dup;
  const next = sanitizeCustomLists([...state.customLists, clean]);
  if (next.length === state.customLists.length && state.customLists.length >= 20) {
    toast('自定义序列最多保存 20 组');
    return -1;
  }
  transact(() => {
    state.customLists = next;
  });
  return state.customLists.length - 1;
}
export function removeCustomList(index) {
  const i = Math.trunc(Number(index));
  if (!Number.isInteger(i) || i < 0 || i >= state.customLists.length) return false;
  transact(() => {
    state.customLists = state.customLists.filter((_, idx) => idx !== i);
  });
  return true;
}

// ---------- 自动筛选 / 高级筛选 ----------
// 开关自动筛选（Ctrl+Shift+L）：已有筛选则清除；否则以选区（单格用当前区域）为范围，要求至少两行
export function toggleAutoFilter() {
  if (typeof ui.editing !== 'undefined' && ui.editing) commitEditing(0);
  if (state.filter) {
    clearFilter();
    toast('已清除筛选');
    return true;
  }
  const range = actionRange();
  if (!range || range.r2 <= range.r1) {
    toast('请先选中包含标题行的数据区域');
    return false;
  }
  const sheet = activeSheet();
  if (!sheet) return false;
  sheet.filter = { kind: 'auto', r1: range.r1, c1: range.c1, r2: range.r2, c2: range.c2, criteria: {} };
  scheduleSave();
  return true;
}

// 设置某列的筛选条件（crit 为 null 表示清除该列条件）
export function setFilterCriterion(col, crit) {
  const f = state.filter;
  if (!f || f.kind !== 'auto') return false;
  const c = Math.trunc(Number(col));
  if (!Number.isInteger(c) || c < f.c1 || c > f.c2) return false;
  const clean = crit ? sanitizeCriterion(crit) : null;
  if (crit && !clean) return false;
  if (!f.criteria) f.criteria = {};
  if (clean) f.criteria[c] = clean;
  else delete f.criteria[c];
  scheduleSave();
  return true;
}

export function clearFilterColumn(col) {
  return setFilterCriterion(col, null);
}

export function clearFilter() {
  const sheet = activeSheet();
  if (!sheet || !sheet.filter) return false;
  delete sheet.filter;
  scheduleSave();
  return true;
}

// 某列可选的值（显示文本去重、按排序规则排序，空白排最后）：返回 [{ value, count }]
export function filterColumnValues(col) {
  const f = state.filter;
  if (!f || f.kind !== 'auto') return [];
  const c = Math.trunc(Number(col));
  if (!Number.isInteger(c) || c < f.c1 || c > f.c2) return [];
  const res = results.value;
  const map = new Map();
  for (let r = f.r1 + 1; r <= f.r2; r++) {
    const info = cellInfoAt(state.cells, res, r, c);
    const sv = sortValueOf(res[keyOf(r, c)]);
    const cur = map.get(info.display);
    if (cur) cur.count++;
    else map.set(info.display, { value: info.display, count: 1, sv });
  }
  return [...map.values()]
    .sort((a, b) => {
      const ea = a.sv.rank === 4 ? 1 : 0;
      const eb = b.sv.rank === 4 ? 1 : 0;
      if (ea !== eb) return ea - eb;
      const d = compareSortValues(a.sv, b.sv);
      return d !== 0 ? d : a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
    })
    .map(({ value, count }) => ({ value, count }));
}

export function openAdvancedFilterDialog() {
  ui.editing = null;
  ui.advFilterDialog = true;
}
export function closeAdvancedFilterDialog() {
  ui.advFilterDialog = false;
}

// 应用高级筛选：opts = { criteriaRange: 'A10:C11', copyTo: 'F1' | '' }
// 有 copyTo 时把表头与匹配行复制到目标位置（不隐藏原区域）；没有时在原区域隐藏不匹配的行。
export function applyAdvancedFilter(opts = {}) {
  const sheet = activeSheet();
  if (!sheet) return false;
  const crit = parseRangeRef(opts.criteriaRange, ROWS, COLS);
  if (!crit) {
    toast('条件区域地址无效，请输入如 A10:C11 的区域');
    return false;
  }
  const range = actionRange();
  if (!range || range.r2 <= range.r1) {
    toast('请先选中包含标题行的数据区域');
    return false;
  }
  if (overlaps(crit, range)) {
    toast('条件区域不能与数据区域重叠');
    return false;
  }
  const copyTo = String(opts.copyTo ?? '').trim();
  let target = null;
  if (copyTo) {
    const m = /^\$?([A-Za-z]{1,3})\$?([1-9]\d*)$/.exec(copyTo);
    const cell = m ? parseRangeRef(copyTo, ROWS, COLS) : null;
    if (!cell || cell.r1 !== cell.r2 || cell.c1 !== cell.c2) {
      toast('复制到地址无效，请输入单个单元格如 H1');
      return false;
    }
    target = { r: cell.r1, c: cell.c1 };
  }
  const newFilter = { kind: 'advanced', r1: range.r1, c1: range.c1, r2: range.r2, c2: range.c2, cr1: crit.r1, cc1: crit.c1, cr2: crit.r2, cc2: crit.c2 };
  if (!target) {
    sheet.filter = newFilter;
    toast('已应用高级筛选');
    scheduleSave();
    return true;
  }
  // 复制到：表头 + 匹配行（复制原文与样式）
  const res = results.value;
  const headers = [];
  for (let c = range.c1; c <= range.c2; c++) headers.push(cellInfoAt(sheet.cells, res, range.r1, c).display);
  const critHeaders = [];
  for (let c = crit.c1; c <= crit.c2; c++) critHeaders.push(cellInfoAt(sheet.cells, res, crit.r1, c).raw);
  const critRows = [];
  for (let r = crit.r1 + 1; r <= crit.r2; r++) {
    const row = [];
    for (let c = crit.c1; c <= crit.c2; c++) row.push(cellInfoAt(sheet.cells, res, r, c).raw);
    critRows.push(row);
  }
  const matched = [];
  for (let r = range.r1 + 1; r <= range.r2; r++) {
    const row = [];
    for (let c = range.c1; c <= range.c2; c++) row.push(cellInfoAt(sheet.cells, res, r, c));
    if (matchAdvancedRow(row, headers, critHeaders, critRows)) matched.push(r);
  }
  const width = range.c2 - range.c1 + 1;
  const height = matched.length + 1;
  if (target.r + height > ROWS || target.c + width > COLS) {
    toast('目标区域超出表格范围');
    return false;
  }
  const dest = { r1: target.r, c1: target.c, r2: target.r + height - 1, c2: target.c + width - 1 };
  if (overlaps(dest, range) || overlaps(dest, crit)) {
    toast('目标区域不能与数据区域或条件区域重叠');
    return false;
  }
  const ok = transact(() => {
    // 清空目标区，再写表头与匹配行
    for (let r = target.r; r < target.r + height; r++) {
      for (let c = target.c; c < target.c + width; c++) delete sheet.cells[keyOf(r, c)];
    }
    for (let i = 0; i < width; i++) {
      const cell = sheet.cells[keyOf(range.r1, range.c1 + i)];
      if (cell) sheet.cells[keyOf(target.r, target.c + i)] = clone(cell);
    }
    matched.forEach((srcRow, k) => {
      for (let i = 0; i < width; i++) {
        const cell = sheet.cells[keyOf(srcRow, range.c1 + i)];
        if (!cell) continue;
        const dr = target.r + 1 + k - srcRow;
        const dc = target.c - range.c1;
        const next = { raw: translateFormula(cell.raw, dr, dc) };
        if (cell.style) next.style = cell.style;
        sheet.cells[keyOf(target.r + 1 + k, target.c + i)] = next;
      }
    });
  });
  if (ok) {
    toast(`已复制 ${matched.length} 条匹配记录到 ${keyOf(target.r, target.c)}`);
  }
  return ok;
}

// ---------- 条件格式 ----------
// 作用范围随行列增删调整：插入时整体后移 / 被插入点切开时扩大，删除时收缩，删空时丢弃
function shiftSeg(s, e, op) {
  const at = op.at;
  const end = op.at + op.count;
  const n = op.count;
  if (op.mode === 'insert') {
    if (at <= s) return [s + n, e + n];
    if (at <= e) return [s, e + n];
    return [s, e];
  }
  const delBefore = Math.max(0, Math.min(s, end) - at);
  const removedInside = Math.max(0, Math.min(e + 1, end) - Math.max(at, s));
  return [s - delBefore, e - removedInside - delBefore];
}

function shiftCF(cf, op) {
  const out = [];
  for (const rule of cf || []) {
    let [r1, r2] = [rule.r1, rule.r2];
    let [c1, c2] = [rule.c1, rule.c2];
    if (op.axis === 'row') [r1, r2] = shiftSeg(r1, r2, op);
    else [c1, c2] = shiftSeg(c1, c2, op);
    if (r1 < 0 || c1 < 0 || r1 > r2 || c1 > c2 || r2 >= ROWS || c2 >= COLS) continue;
    out.push({ ...rule, r1, c1, r2, c2 });
  }
  return out;
}

// 新增规则：未指定范围时用当前选区；条件不完整 / 无数值时拒绝并提示。一步撤销。
export function addCFRule(input) {
  const b = selBounds.value;
  const raw = {
    ...input,
    r1: input && input.r1 !== undefined ? input.r1 : b.r1,
    c1: input && input.c1 !== undefined ? input.c1 : b.c1,
    r2: input && input.r2 !== undefined ? input.r2 : b.r2,
    c2: input && input.c2 !== undefined ? input.c2 : b.c2,
    id: '',
  };
  const clean = sanitizeCF([raw], ROWS, COLS)[0];
  if (!clean) {
    toast('条件格式不完整：请填写条件并至少选择一种格式（数值比较需填数字）');
    return false;
  }
  if (ui.editing) commitEditing(0);
  return transact(() => {
    const s = activeSheet();
    if (!s) return;
    const next = [...(s.cf || []), clean];
    if (next.length > CF_LIMIT) next.shift();
    s.cf = next;
  });
}

export function removeCFRule(id) {
  if (!state.cf.some((r) => r.id === id)) return false;
  return transact(() => {
    const s = activeSheet();
    if (!s) return;
    const next = (s.cf || []).filter((r) => r.id !== id);
    if (next.length) s.cf = next;
    else delete s.cf;
  });
}

// 调整优先级：dir = -1 上移（更高优先级），1 下移
export function moveCFRule(id, dir) {
  const list = state.cf;
  const i = list.findIndex((r) => r.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return false;
  return transact(() => {
    const s = activeSheet();
    if (!s) return;
    const next = [...s.cf];
    const t = next[i];
    next[i] = next[j];
    next[j] = t;
    s.cf = next;
  });
}

export function toggleCFStop(id) {
  const rule = state.cf.find((r) => r.id === id);
  if (!rule) return false;
  return transact(() => {
    const s = activeSheet();
    if (!s) return;
    s.cf = (s.cf || []).map((r) => (r.id === id ? { ...r, stopIfTrue: !r.stopIfTrue } : r));
  });
}

export function clearCFRules() {
  if (!state.cf.length) return false;
  return transact(() => {
    const s = activeSheet();
    if (s) delete s.cf;
  });
}

// ---------- 数据验证 ----------
export function openDataValidationDialog() {
  if (ui.editing) commitEditing(0);
  ui.formatPainter = null;
  ui.borderPaint = null;
  ui.dvDialog = true;
  return true;
}

export function closeDataValidationDialog() {
  if (!ui.dvDialog) return false;
  ui.dvDialog = false;
  return true;
}

// 新增或更新一条数据验证规则（带 id 且已存在时替换，保持原顺序）；一步撤销。
export function saveValidation(input) {
  // 未显式给出范围时（如快捷键 / 外部调用）默认应用到当前选区
  let payload = input && typeof input === 'object' ? input : input;
  if (payload && typeof payload === 'object' && !['r1', 'c1', 'r2', 'c2'].every((k) => Number.isFinite(Number(payload[k])))) {
    const b = selBounds.value;
    payload = { ...payload, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2 };
  }
  const clean = sanitizeValidation(payload, ROWS, COLS);
  if (!clean) {
    toast('数据验证设置不完整：请填写合法的条件或数值');
    return false;
  }
  if (ui.editing) commitEditing(0);
  const s = activeSheet();
  if (!s) return false;
  const id = input && typeof input.id === 'string' ? input.id : '';
  const list = s.validations || [];
  const i = id ? list.findIndex((r) => r.id === id) : -1;
  if (i >= 0 && JSON.stringify({ ...clean, id }) === JSON.stringify(list[i])) return true; // 未改动：不产生撤销步骤
  return transact(() => {
    const next = [...list];
    if (i >= 0) {
      next[i] = { ...clean, id };
    } else {
      next.push(clean);
      if (next.length > DV_LIMIT) next.shift();
    }
    s.validations = next;
  });
}

export function removeValidation(id) {
  if (!state.validations.some((r) => r.id === id)) return false;
  return transact(() => {
    const s = activeSheet();
    if (!s) return;
    const next = (s.validations || []).filter((r) => r.id !== id);
    if (next.length) s.validations = next;
    else delete s.validations;
  });
}

export function clearValidations() {
  if (!state.validations.length) return false;
  return transact(() => {
    const s = activeSheet();
    if (s) delete s.validations;
  });
}

// 圈释无效数据：显示 / 隐藏无效格红圈；没有无效数据时给出提示
export function toggleCircleInvalid() {
  ui.circleInvalid = !ui.circleInvalid;
  if (ui.circleInvalid && !Object.keys(invalidMap.value).length) toast('没有发现无效数据');
  return ui.circleInvalid;
}

// 写入经过数据验证的单元格内容（序列下拉等界面入口用）：停止样式不通过时拒绝并提示
export function setValidatedValue(r, c, raw) {
  if (!inGrid(r, c)) return false;
  const text = raw === undefined || raw === null ? '' : String(raw);
  const rule = validationAt(r, c);
  if (rule && rule.style === 'stop') {
    const res = checkCellInput(rule, r, c, text);
    if (!res.ok) {
      dvFailToast(rule);
      return false;
    }
  }
  return setRaw(r, c, text);
}


// ---------- 数据整理（批次 2 第 15 项） ----------
// 删除重复项、分列、快速填充、序列对话框、插入 / 删除单元格（右移 / 下移）。
// 对话框开关统一先提交编辑、退出格式刷与绘制边框。
function prepareDataCleanDialog() {
  if (ui.editing) commitEditing(0);
  ui.formatPainter = null;
  ui.borderPaint = null;
}

export function openRemoveDuplicatesDialog() {
  prepareDataCleanDialog();
  ui.dupDialog = true;
  return true;
}
export function closeRemoveDuplicatesDialog() {
  if (!ui.dupDialog) return false;
  ui.dupDialog = false;
  return true;
}

export function openTextToColumnsDialog() {
  prepareDataCleanDialog();
  ui.t2cDialog = true;
  return true;
}
export function closeTextToColumnsDialog() {
  if (!ui.t2cDialog) return false;
  ui.t2cDialog = false;
  return true;
}

// 重算全部工作表并写入手动缓存；返回 { iterations, converged }（各表取最大迭代次数，全部收敛才算收敛）
function recalcAll() {
  const info = { iterations: 0, converged: true };
  for (const s of state.sheets) {
    const res = evalSheet(s);
    const meta = res && res.__calc;
    if (meta) {
      info.iterations = Math.max(info.iterations, meta.iterations);
      info.converged = info.converged && meta.converged;
    }
    manualCalc.sheets[s.id] = res;
  }
  manualCalc.version++;
  return info;
}

// 切换自动 / 手动计算（可撤销）。切到手动时保留当前结果；切回自动时清空手动缓存。
export function setCalcMode(mode) {
  const next = mode === 'manual' ? 'manual' : 'auto';
  if (state.calc.mode === next) return false;
  if (next === 'manual') {
    manualCalc.sheets = {};
    for (const s of state.sheets) manualCalc.sheets[s.id] = evalSheet(s);
    manualCalc.version++;
  }
  transact(() => {
    state.calc.mode = next;
  });
  if (next === 'auto') {
    manualCalc.sheets = {};
    manualCalc.version++;
  }
  return true;
}

// F9 /「开始计算」：手动模式下重算所有工作表并刷新结果；自动模式下结果本来实时更新，仅提示。
export function recalcNow() {
  if (state.calc.mode !== 'manual') {
    toast('已重新计算');
    return { iterations: 0, converged: true };
  }
  const info = recalcAll();
  if (info.iterations > 1) toast(info.converged ? `已重新计算（迭代 ${info.iterations} 次收敛）` : `已重新计算（已迭代 ${info.iterations} 次，尚未收敛）`);
  else toast('已重新计算');
  return info;
}

// 开启 / 关闭迭代计算（可撤销）：开启后循环引用用上一轮的值迭代，直到最大误差或最大迭代次数。
export function setIterativeCalc(enabled) {
  const next = enabled === true;
  if (state.calc.iterate === next) return false;
  transact(() => {
    state.calc.iterate = next;
  });
  if (state.calc.mode === 'manual') recalcAll();
  return true;
}

// 设置迭代次数 / 最大误差（可撤销）
export function setCalcLimit(field, value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return false;
  let v;
  if (field === 'maxIterations') v = clamp(Math.trunc(n), 1, 1000);
  else if (field === 'maxChange') v = Math.max(0, n);
  else return false;
  if (state.calc[field] === v) return false;
  transact(() => {
    state.calc[field] = v;
  });
  if (state.calc.mode === 'manual') recalcAll();
  return true;
}

// ---------- 公式编辑辅助与审核 ----------
// 某张表的结果（手动模式读缓存，自动模式现算）
function sheetResults(sheet) {
  if (!sheet) return {};
  if (state.calc.mode === 'manual') {
    void manualCalc.version;
    return manualCalc.sheets[sheet.id] || {};
  }
  return evalSheet(sheet);
}

function closeFormulaDialogs() {
  ui.fnDialog = false;
  ui.evalDialog = false;
  ui.errCheckDialog = false;
}

// 显示 / 隐藏公式：公式格直接显示公式原文（不改数据）
export function toggleShowFormulas(force) {
  const next = typeof force === 'boolean' ? force : !ui.showFormulas;
  if (ui.showFormulas === next) return false;
  ui.showFormulas = next;
  return true;
}

// 「插入函数」对话框
export function openFnDialog() {
  if (ui.editing) commitEditing(0);
  closeFormulaDialogs();
  ui.fnDialog = true;
  return true;
}
export function closeFnDialog() {
  if (!ui.fnDialog) return false;
  ui.fnDialog = false;
  return true;
}
// 在当前活动格写入 =函数名(参数…)，可撤销
export function insertFunctionFormula(name, argsText = '') {
  const fn = canonicalFunction(name);
  if (!fn) return false;
  const inner = Array.isArray(argsText) ? argsText.join(',') : String(argsText ?? '');
  if (ui.editing) ui.editing = null;
  ui.fnDialog = false;
  const r = ui.anchor.r;
  const c = ui.anchor.c;
  setRaw(r, c, '=' + fn + '(' + inner.replace(/^\s+|\s+$/g, '') + ')');
  return true;
}

// 「逐步求值」对话框：打开前先确认当前格是公式
export function openEvalDialog() {
  const sheet = activeSheet();
  const cell = sheet && sheet.cells[keyOf(ui.anchor.r, ui.anchor.c)];
  const raw = cell && typeof cell.raw === 'string' ? cell.raw.trim() : '';
  if (!raw.startsWith('=')) {
    toast('当前单元格不是公式');
    return false;
  }
  if (ui.editing) commitEditing(0);
  closeFormulaDialogs();
  ui.evalTarget = { sheetId: sheet.id, r: ui.anchor.r, c: ui.anchor.c };
  ui.evalDialog = true;
  return true;
}
export function closeEvalDialog() {
  if (!ui.evalDialog) return false;
  ui.evalDialog = false;
  return true;
}
// 按目标单元格的公式生成逐步求值步骤（只读）
export function getEvalSteps() {
  const t = ui.evalTarget;
  if (!t) return [];
  const sheet = state.sheets.find((s) => s.id === t.sheetId);
  if (!sheet) return [];
  const cell = sheet.cells[keyOf(t.r, t.c)];
  const raw = (cell && cell.raw) || '';
  if (typeof raw !== 'string' || !raw.trim().startsWith('=')) return [];
  return buildEvalSteps(sheet.cells, ROWS, COLS, evalOpts(sheet), raw, t.r, t.c);
}

// 「错误检查」对话框
export function openErrCheckDialog() {
  if (ui.editing) commitEditing(0);
  closeFormulaDialogs();
  ui.errCheckDialog = true;
  return true;
}
export function closeErrCheckDialog() {
  if (!ui.errCheckDialog) return false;
  ui.errCheckDialog = false;
  return true;
}
export function setErrorRule(name, value) {
  if (!(name in ui.errorRules)) return false;
  ui.errorRules[name] = !!value;
  return true;
}
// 当前表中「公式结果为错误值」的单元格列表（按行列排序）
export const errorIssues = computed(() => {
  const sheet = activeSheet();
  if (!sheet) return [];
  const res = results.value;
  const out = [];
  for (const key of Object.keys(sheet.cells)) {
    const cell = sheet.cells[key];
    if (!cell || typeof cell.raw !== 'string' || !cell.raw.trim().startsWith('=')) continue;
    const r = res[key];
    if (!r || !r.error) continue;
    const pos = parseKey(key);
    out.push({ key, r: pos ? pos.r : 0, c: pos ? pos.c : 0, raw: cell.raw, error: r.error });
  }
  out.sort((a, b) => a.r - b.r || a.c - b.c);
  return out;
});
// 从错误检查列表跳到某格并关闭对话框
export function gotoIssue(key) {
  const pos = parseKey(key);
  if (!pos) return false;
  ui.errCheckDialog = false;
  selectCell(pos.r, pos.c);
  revealCell(pos.r, pos.c);
  return true;
}

// 追踪引用单元格：高亮当前公式直接引用的单元格
export function tracePrecedents() {
  const sheet = activeSheet();
  if (!sheet) return false;
  const { r, c } = ui.anchor;
  const cell = sheet.cells[keyOf(r, c)];
  const raw = cell && typeof cell.raw === 'string' ? cell.raw.trim() : '';
  if (!raw.startsWith('=')) {
    toast('当前单元格不是公式');
    return false;
  }
  const list = precedentsOf(state.sheets, sheet.id, r, c, state.names);
  if (!list.length) {
    ui.trace = null;
    toast('未找到引用单元格');
    return false;
  }
  ui.trace = { kind: 'prec', sheetId: sheet.id, cells: list.map((x) => ({ sheetId: x.sheetId, r: x.r, c: x.c })) };
  const other = list.some((x) => x.sheetId !== sheet.id);
  toast(other ? `引用了 ${list.length} 个单元格（含其他工作表）` : `引用了 ${list.length} 个单元格`);
  return true;
}

// 追踪从属单元格：高亮直接引用当前单元格的公式格
export function traceDependents() {
  const sheet = activeSheet();
  if (!sheet) return false;
  const { r, c } = ui.anchor;
  const list = dependentsOf(state.sheets, sheet.id, r, c, state.names);
  if (!list.length) {
    ui.trace = null;
    toast('未找到从属单元格');
    return false;
  }
  ui.trace = { kind: 'dep', sheetId: sheet.id, cells: list.map((x) => ({ sheetId: x.sheetId, r: x.r, c: x.c })) };
  const other = list.some((x) => x.sheetId !== sheet.id);
  toast(other ? `被 ${list.length} 个公式引用（含其他工作表）` : `被 ${list.length} 个公式引用`);
  return true;
}

// 追踪错误：从当前错误格出发，逐层找出产生错误的引用单元格（最多 4 层）
export function traceError() {
  const sheet = activeSheet();
  if (!sheet) return false;
  const res = results.value[keyOf(ui.anchor.r, ui.anchor.c)];
  if (!res || !res.error) {
    toast('当前单元格没有错误值');
    return false;
  }
  const seen = new Set([sheet.id + '|' + ui.anchor.r + '|' + ui.anchor.c]);
  const queue = [{ sheetId: sheet.id, r: ui.anchor.r, c: ui.anchor.c, d: 0 }];
  const found = [];
  while (queue.length) {
    const cur = queue.shift();
    if (cur.d >= 4) continue;
    const list = precedentsOf(state.sheets, cur.sheetId, cur.r, cur.c, state.names);
    for (const p of list) {
      const k = p.sheetId + '|' + p.r + '|' + p.c;
      if (seen.has(k)) continue;
      seen.add(k);
      const ps = state.sheets.find((s) => s.id === p.sheetId);
      if (!ps) continue;
      const pr = sheetResults(ps)[p.key];
      if (pr && pr.error) {
        found.push({ sheetId: p.sheetId, r: p.r, c: p.c });
        queue.push({ sheetId: p.sheetId, r: p.r, c: p.c, d: cur.d + 1 });
      }
    }
  }
  if (!found.length) {
    ui.trace = null;
    toast('未找到错误来源（可能是无效的数值或除数为 0）');
    return false;
  }
  ui.trace = { kind: 'err', sheetId: sheet.id, cells: found };
  toast(`追踪到 ${found.length} 个错误来源`);
  return true;
}

// 移去追踪箭头（清除高亮）
export function clearTrace() {
  if (!ui.trace) return false;
  ui.trace = null;
  return true;
}

// 监视窗口：当前格加入监视（同一格不重复添加）；窗口不阻塞编辑
export function openWatchWindow() {
  ui.watchDialog = true;
  return true;
}
export function closeWatchWindow() {
  if (!ui.watchDialog) return false;
  ui.watchDialog = false;
  return true;
}
let watchSeq = 0;
export function addWatch() {
  const sheetId = state.activeSheetId;
  const r = ui.anchor.r;
  const c = ui.anchor.c;
  const hit = ui.watches.find((w) => w.sheetId === sheetId && w.r === r && w.c === c);
  if (!hit) ui.watches.push({ id: ++watchSeq, sheetId, r, c });
  ui.watchDialog = true;
  return true;
}
export function removeWatch(id) {
  const i = ui.watches.findIndex((w) => w.id === id);
  if (i < 0) return false;
  ui.watches.splice(i, 1);
  return true;
}
export function gotoWatch(id) {
  const w = ui.watches.find((x) => x.id === id);
  if (!w) return false;
  if (state.activeSheetId !== w.sheetId) setActiveSheet(w.sheetId);
  selectCell(w.r, w.c);
  revealCell(w.r, w.c);
  return true;
}
// 监视窗口每行的实时内容：{ id, sheetId, r, c, sheetName, addr, raw, text, error }
export const watchRows = computed(() => {
  const out = [];
  if (!ui.watchDialog) return out;
  const cache = new Map();
  for (const w of ui.watches) {
    const sheet = state.sheets.find((s) => s.id === w.sheetId);
    if (!sheet) continue;
    let res = cache.get(sheet.id);
    if (!res) {
      res = sheetResults(sheet);
      cache.set(sheet.id, res);
    }
    const key = keyOf(w.r, w.c);
    const cell = sheet.cells[key];
    const raw = (cell && cell.raw) || '';
    const r = res[key];
    out.push({
      id: w.id,
      sheetId: w.sheetId,
      r: w.r,
      c: w.c,
      sheetName: sheet.name,
      addr: key,
      raw,
      text: (displayOf(r, cell && cell.style && cell.style.fmt) || {}).text || '',
      error: !!(r && r.error),
    });
  }
  return out;
});

export function openNamesDialog() {
  if (ui.editing) commitEditing(0);
  ui.namesDialog = true;
  return true;
}
export function closeNamesDialog() {
  if (!ui.namesDialog) return false;
  ui.namesDialog = false;
  return true;
}

export function openSeriesDialog() {
  prepareDataCleanDialog();
  ui.namesDialog = false;
  ui.seriesDialog = true;
  return true;
}
export function closeSeriesDialog() {
  if (!ui.seriesDialog) return false;
  ui.seriesDialog = false;
  ui.namesDialog = false;
  return true;
}

export function openCellsDialog(mode = 'insert') {
  if (mode !== 'insert' && mode !== 'delete') return false;
  prepareDataCleanDialog();
  ui.cellsDialog = mode;
  return true;
}
export function closeCellsDialog() {
  if (!ui.cellsDialog) return false;
  ui.cellsDialog = '';
  return true;
}

// 删除重复项：按选中列比较（去首尾空格、忽略大小写），保留每组第一条；保留行上移（含样式），
// 选区数据区其余行清空。含合并区时拒绝；一步撤销。opts = { range?, columns?, hasHeader? }
export function removeDuplicates(opts = {}) {
  const src = opts && typeof opts === 'object' ? opts : {};
  const range = src.range ? { ...src.range } : actionRange();
  if (!range) return false;
  const b = { ...range };
  if (rangeHasMerge(b)) {
    toast('选区包含合并单元格，无法删除重复项');
    return false;
  }
  if (b.r1 === b.r2) {
    toast('请选择至少两行数据（可包含标题行）');
    return false;
  }
  let cols = Array.isArray(src.columns)
    ? src.columns.map(Number).filter((c) => Number.isInteger(c) && c >= b.c1 && c <= b.c2)
    : [];
  if (!cols.length) cols = Array.from({ length: b.c2 - b.c1 + 1 }, (_, i) => b.c1 + i);
  cols = [...new Set(cols)].sort((x, y) => x - y);
  if (!cols.length) {
    toast('请至少勾选一列作为比较依据');
    return false;
  }
  const hasHeader = !!src.hasHeader;
  const first = hasHeader ? b.r1 + 1 : b.r1;
  if (first > b.r2) {
    toast('没有可比较的数据行');
    return false;
  }
  const res = results.value;
  const cells = state.cells;
  const keys = [];
  for (let r = first; r <= b.r2; r++) {
    keys.push(rowSignature(cols.map((c) => cellInfoAt(cells, res, r, c).display.trim())));
  }
  const { keep, removed } = findDuplicateRows(keys);
  if (!removed.length) {
    toast('未发现重复项');
    return true;
  }
  if (ui.editing) commitEditing(0);
  const ok = transact(() => {
    const sheet = activeSheet();
    if (!sheet) return;
    const out = { ...sheet.cells };
    for (let r = first; r <= b.r2; r++) {
      for (let c = b.c1; c <= b.c2; c++) delete out[keyOf(r, c)];
    }
    keep.forEach((srcIdx, dstIdx) => {
      const sr = first + srcIdx;
      const dr = first + dstIdx;
      for (let c = b.c1; c <= b.c2; c++) {
        const cell = cells[keyOf(sr, c)];
        if (cell) out[keyOf(dr, c)] = clone(cell);
      }
    });
    sheet.cells = out;
  });
  if (!ok) return false;
  toast(`已删除 ${removed.length} 个重复项，保留 ${keep.length} 个唯一值`);
  return true;
}

// 分列的源范围：多格选区直接用选区；单格时取该列上下连续的非空数据块
function t2cSourceRange() {
  const b = selBounds.value;
  if (!(b.r1 === b.r2 && b.c1 === b.c2)) return { ...b };
  const has = (r) => {
    const cell = state.cells[keyOf(r, b.c1)];
    return !!(cell && cell.raw !== undefined && cell.raw !== null && cell.raw !== '');
  };
  if (!has(b.r1)) return { ...b };
  let r1 = b.r1;
  let r2 = b.r1;
  while (r1 > 0 && has(r1 - 1)) r1--;
  while (r2 < ROWS - 1 && has(r2 + 1)) r2++;
  return { r1, c1: b.c1, r2, c2: b.c1 };
}
export function t2cTargetRange() {
  return t2cSourceRange();
}

// 分列（分隔符 / 固定宽度）：只对一列操作，按显示文本拆分后从该列起向右写入（样式随源格），
// 覆盖目标区合并格；遇到停止样式的数据验证不合规目标格跳过并提示数量；一步撤销。
export function textToColumns(opts = {}) {
  const parsed = parseT2CConfig(opts);
  if (!parsed.ok) {
    toast(parsed.error);
    return false;
  }
  const config = parsed.config;
  const range = opts && opts.range ? { ...opts.range } : t2cSourceRange();
  if (range.c1 !== range.c2) {
    toast('分列只能处理一列，请选择单列单元格');
    return false;
  }
  if (range.r1 > range.r2 || range.c1 < 0 || range.c2 >= COLS) return false;
  const c0 = range.c1;
  const res = results.value;
  const cells = state.cells;
  const rowsData = [];
  for (let r = range.r1; r <= range.r2; r++) {
    const text = cellInfoAt(cells, res, r, c0).display;
    if (text === '') continue;
    const parts = splitLine(text, config);
    if (!parts.length) continue;
    rowsData.push({ r, parts, style: cells[keyOf(r, c0)] && cells[keyOf(r, c0)].style });
  }
  if (!rowsData.length) {
    toast('没有可分列的数据');
    return false;
  }
  const maxParts = Math.max(...rowsData.map((x) => x.parts.length));
  if (maxParts > 200) {
    toast('分列后的列数过多（最多 200 列）');
    return false;
  }
  if (c0 + maxParts > COLS) {
    toast('分列后会超出表格范围，请先清理右侧数据');
    return false;
  }
  let skipped = 0;
  const writes = [];
  for (const x of rowsData) {
    for (let i = 0; i < x.parts.length; i++) {
      const raw = x.parts[i];
      if (raw !== '' && dvBlocksWrite(x.r, c0 + i, raw)) {
        skipped += 1;
        continue;
      }
      writes.push({ r: x.r, c: c0 + i, raw, style: x.style });
    }
  }
  if (!writes.length) {
    dvSkipToast(skipped);
    return false;
  }
  if (ui.editing) commitEditing(0);
  transact(() => {
    const sheet = activeSheet();
    if (!sheet) return;
    clearMergesIn(sheet, range.r1, c0, range.r2, c0 + maxParts - 1);
    for (const w of writes) putCell(sheet.cells, w.r, w.c, w.raw, w.style);
  });
  ui.anchor.r = range.r1;
  ui.anchor.c = c0;
  ui.focus.r = range.r2;
  ui.focus.c = c0 + maxParts - 1;
  dvSkipToast(skipped);
  return true;
}

// 快速填充（Flash Fill）：以目标列中已有的非空单元格为示例，左侧连续非空列作为源列，
// 推断变换后填入目标列空白格（结果为文本）。单格选区时上下扩展到左侧列或目标列有内容的连续行。
export function flashFill() {
  const b = selBounds.value;
  if (b.c1 !== b.c2) {
    toast('请选择目标列中的单元格（示例写在目标列）');
    return false;
  }
  const targetCol = b.c1;
  if (targetCol === 0) {
    toast('目标列左侧需要有源数据列');
    return false;
  }
  const res = results.value;
  const cells = state.cells;
  const textAt = (r, c) => cellInfoAt(cells, res, r, c).display.trim();
  let r1 = b.r1;
  let r2 = b.r2;
  if (r1 === r2) {
    const hasDataRow = (r) => textAt(r, targetCol) !== '' || textAt(r, targetCol - 1) !== '';
    while (r1 > 0 && hasDataRow(r1 - 1)) r1--;
    while (r2 < ROWS - 1 && hasDataRow(r2 + 1)) r2++;
  }
  if (r2 - r1 + 1 > 5000) {
    toast('快速填充的数据行过多（最多 5000 行）');
    return false;
  }
  const colHas = (c) => {
    for (let r = r1; r <= r2; r++) if (textAt(r, c) !== '') return true;
    return false;
  };
  const srcCols = [];
  for (let c = targetCol - 1; c >= 0 && srcCols.length < 8; c--) {
    if (!colHas(c)) break;
    srcCols.unshift(c);
  }
  if (!srcCols.length) {
    toast('目标列左侧需要有源数据列');
    return false;
  }
  const inputsOf = (r) => srcCols.map((c) => textAt(r, c));
  const examples = [];
  let exampleStyle = undefined;
  for (let r = r1; r <= r2; r++) {
    const target = textAt(r, targetCol);
    if (target === '') continue;
    const cell = cells[keyOf(r, targetCol)];
    if (cell && typeof cell.raw === 'string' && cell.raw[0] === '=') continue;
    examples.push({ inputs: inputsOf(r), output: target });
    if (exampleStyle === undefined && cell && cell.style) exampleStyle = cell.style;
  }
  if (!examples.length) {
    toast('请先在目标列输入一个示例，再快速填充');
    return false;
  }
  const model = inferFlashFill(examples);
  if (!model) {
    toast('无法从示例推断填充规则，请补充或调整示例');
    return false;
  }
  const writes = [];
  let skipped = 0;
  for (let r = r1; r <= r2; r++) {
    if (textAt(r, targetCol) !== '') continue;
    const ins = inputsOf(r);
    if (ins.every((x) => x === '')) continue;
    const out = model.apply(ins);
    if (out === '') continue;
    if (dvBlocksWrite(r, targetCol, out)) {
      skipped += 1;
      continue;
    }
    writes.push({ r, out });
  }
  if (!writes.length) {
    dvSkipToast(skipped);
    if (!skipped) toast('目标列没有需要填充的空白单元格');
    return false;
  }
  if (ui.editing) commitEditing(0);
  const ok = transact(() => {
    const sheet = activeSheet();
    if (!sheet) return;
    clearMergesIn(sheet, r1, targetCol, r2, targetCol);
    for (const w of writes) putCell(sheet.cells, w.r, targetCol, w.out, exampleStyle);
  });
  if (!ok) return false;
  toast(`已快速填充 ${writes.length} 个单元格（${model.label}）`);
  dvSkipToast(skipped); // 有跳过时以跳过计数提示为准
  return true;
}

// 序列：按选区方向（按列 = 每列顶部连续数值作为初始值向下填；按行 = 每行左侧连续数值向右填），
// 用等差 / 等比 / 日期 / 自动填充生成其余格子的值（数字文本，格式沿用最后一个初始值）；一步撤销。
export function applySeries(opts = {}) {
  const parsed = sanitizeSeriesConfig(opts);
  if (!parsed.ok) {
    toast(parsed.error);
    return false;
  }
  const cfg = parsed.config;
  const b = selBounds.value;
  if (b.r1 === b.r2 && b.c1 === b.c2) {
    toast('请先选中要填充的序列区域（至少两个单元格）');
    return false;
  }
  if (ui.editing) commitEditing(0);
  const cells = state.cells;
  const numAt = (r, c) => pureNumberOf(cells[keyOf(r, c)]);
  const plan = [];
  let hasSeed = false;
  let skipped = 0;

  if (cfg.seriesIn === 'cols') {
    for (let c = b.c1; c <= b.c2; c++) {
      const seeds = [];
      let r = b.r1;
      for (; r <= b.r2; r++) {
        const n = numAt(r, c);
        if (n === null) break;
        seeds.push(n);
      }
      if (!seeds.length) continue;
      hasSeed = true;
      if (r > b.r2) continue;
      const count = b.r2 - r + 1;
      const vals = seriesValues(seeds, cfg, count);
      const styleCell = cells[keyOf(r - 1, c)];
      for (let i = 0; i < vals.length && r + i <= b.r2; i++) {
        const raw = formatSeriesNumber(vals[i]);
        if (dvBlocksWrite(r + i, c, raw)) {
          skipped += 1;
          continue;
        }
        plan.push({ r: r + i, c, raw, style: styleCell && styleCell.style });
      }
    }
  } else {
    for (let r = b.r1; r <= b.r2; r++) {
      const seeds = [];
      let c = b.c1;
      for (; c <= b.c2; c++) {
        const n = numAt(r, c);
        if (n === null) break;
        seeds.push(n);
      }
      if (!seeds.length) continue;
      hasSeed = true;
      if (c > b.c2) continue;
      const count = b.c2 - c + 1;
      const vals = seriesValues(seeds, cfg, count);
      const styleCell = cells[keyOf(r, c - 1)];
      for (let i = 0; i < vals.length && c + i <= b.c2; i++) {
        const raw = formatSeriesNumber(vals[i]);
        if (dvBlocksWrite(r, c + i, raw)) {
          skipped += 1;
          continue;
        }
        plan.push({ r, c: c + i, raw, style: styleCell && styleCell.style });
      }
    }
  }
  if (!hasSeed) {
    toast('请在选区起始处填写数值');
    return false;
  }
  if (!plan.length) {
    dvSkipToast(skipped);
    if (!skipped) toast('序列没有可填充的值（请检查步长、终止值或初始值）');
    return false;
  }
  transact(() => {
    const sheet = activeSheet();
    if (!sheet) return;
    for (const w of plan) putCell(sheet.cells, w.r, w.c, w.raw, w.style);
  });
  dvSkipToast(skipped);
  return true;
}

// 插入单元格：'right' 活动格右移 / 'down' 活动格下移。范围所在行（或列）碰到合并区时拒绝。
export function insertCells(dir) {
  if (dir !== 'right' && dir !== 'down') return false;
  if (ui.editing) commitEditing(0);
  const sheet = activeSheet();
  if (!sheet) return false;
  const b = selBounds.value;
  const merges = sheet.merges || [];
  const bandHit = merges.some((m) =>
    dir === 'right' ? m.r1 <= b.r2 && m.r2 >= b.r1 : m.c1 <= b.c2 && m.c2 >= b.c1
  );
  if (rangeHasMerge(b) || bandHit) {
    toast('选区所在的行或列包含合并单元格，无法插入单元格');
    return false;
  }
  const moved = shiftCellBlock(sheet.cells, b, dir, 'insert', ROWS, COLS);
  if (!moved.ok) {
    toast(
      dir === 'right'
        ? `向右移动会超出表格范围（最多 ${COLS} 列），请先清理右侧数据`
        : `向下移动会超出表格范围（最多 ${ROWS} 行），请先清理底部数据`
    );
    return false;
  }
  transact(() => {
    const s = activeSheet();
    if (s) s.cells = moved.cells;
  });
  ui.anchor.r = b.r1;
  ui.anchor.c = b.c1;
  ui.focus.r = b.r2;
  ui.focus.c = b.c2;
  return true;
}

// 删除单元格：'left' 右侧左移 / 'up' 下方上移。没有任何变化时不产生撤销步骤，仍返回 true。
export function deleteCells(dir) {
  if (dir !== 'left' && dir !== 'up') return false;
  if (ui.editing) commitEditing(0);
  const sheet = activeSheet();
  if (!sheet) return false;
  const b = selBounds.value;
  const merges = sheet.merges || [];
  const bandHit = merges.some((m) =>
    dir === 'left' ? m.r1 <= b.r2 && m.r2 >= b.r1 : m.c1 <= b.c2 && m.c2 >= b.c1
  );
  if (rangeHasMerge(b) || bandHit) {
    toast('选区所在的行或列包含合并单元格，无法删除单元格');
    return false;
  }
  const moved = shiftCellBlock(sheet.cells, b, dir, 'delete', ROWS, COLS);
  if (!moved.ok) return false;
  transact(() => {
    const s = activeSheet();
    if (s) s.cells = moved.cells;
  });
  ui.anchor.r = b.r1;
  ui.anchor.c = b.c1;
  ui.focus.r = b.r2;
  ui.focus.c = b.c2;
  return true;
}

// ---------- 合并单元格 ----------
// 合并区随行列增删调整：插入时整体后移 / 被插入点切开的区扩大；删除时收缩，整区被删或缩成单格时丢弃
function shiftMerges(merges, op) {
  const out = [];
  const axisRow = op.axis === 'row';
  const at = op.at;
  const end = op.at + op.count;
  const n = op.count;
  for (const m of merges || []) {
    let s = axisRow ? m.r1 : m.c1;
    let e = axisRow ? m.r2 : m.c2;
    const l = axisRow ? m.c1 : m.r1;
    const d = axisRow ? m.c2 : m.r2;
    if (op.mode === 'insert') {
      if (at <= s) {
        s += n;
        e += n;
      } else if (at <= e) {
        e += n;
      }
    } else {
      const delBefore = Math.max(0, Math.min(s, end) - at);
      const ns = s - delBefore;
      const removedInside = Math.max(0, Math.min(e + 1, end) - Math.max(at, s));
      const ne = e - removedInside - delBefore;
      s = ns;
      e = ne;
    }
    const max = (axisRow ? ROWS : COLS) - 1;
    if (s < 0 || e > max || s > e) continue;
    const r1 = axisRow ? s : l;
    const r2 = axisRow ? e : d;
    const c1 = axisRow ? l : s;
    const c2 = axisRow ? d : e;
    if (r1 === r2 && c1 === c2) continue;
    out.push({ r1, c1, r2, c2 });
  }
  return out;
}

// 取包含 (r, c) 的合并区（没有返回 null）
export function mergeAt(r, c) {
  for (const m of state.merges) {
    if (r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2) return m;
  }
  return null;
}

// 把与矩形选区相交的合并区扩进选区范围，使合并区在选区里始终作为整体出现
export function mergeBounds(r1, c1, r2, c2) {
  let a = Math.min(r1, r2);
  let b = Math.max(r1, r2);
  let l = Math.min(c1, c2);
  let d = Math.max(c1, c2);
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of state.merges) {
      if (m.r1 <= b && m.r2 >= a && m.c1 <= d && m.c2 >= l) {
        if (m.r1 < a) { a = m.r1; changed = true; }
        if (m.r2 > b) { b = m.r2; changed = true; }
        if (m.c1 < l) { l = m.c1; changed = true; }
        if (m.c2 > d) { d = m.c2; changed = true; }
      }
    }
  }
  return { r1: a, c1: l, r2: b, c2: d };
}

// 撤销某个矩形范围内的合并区（粘贴 / 填充覆盖时用）
function clearMergesIn(sheet, r1, c1, r2, c2) {
  const ms = sheet.merges;
  if (!ms || !ms.length) return;
  const rect = { r1, c1, r2, c2 };
  const next = ms.filter((m) => !overlaps(m, rect));
  if (next.length === ms.length) return;
  if (next.length) sheet.merges = next;
  else delete sheet.merges;
}

// 合并矩形区域：只保留左上角单元格内容，其余清掉；与已有合并区重叠时拒绝并提示。
// center = true 时把左上角对齐方式设为居中（「合并后居中」）。整次操作一步撤销。
export function mergeCells(r1, c1, r2, c2, center = false) {
  const a = clamp(Math.min(r1, r2), 0, ROWS - 1);
  const b = clamp(Math.max(r1, r2), 0, ROWS - 1);
  const l = clamp(Math.min(c1, c2), 0, COLS - 1);
  const d = clamp(Math.max(c1, c2), 0, COLS - 1);
  if (a === b && l === d) {
    toast('请先选中至少两个单元格');
    return false;
  }
  const target = { r1: a, c1: l, r2: b, c2: d };
  if (state.merges.some((m) => overlaps(m, target))) {
    toast('选区与已有的合并单元格重叠，请先取消合并');
    return false;
  }
  if (ui.editing) commitEditing(0);
  return transact(() => {
    const sheet = activeSheet();
    if (!sheet) return;
    for (let r = a; r <= b; r++) {
      for (let c = l; c <= d; c++) {
        if (r === a && c === l) continue;
        delete sheet.cells[keyOf(r, c)];
      }
    }
    if (center) {
      const key = keyOf(a, l);
      const cell = sheet.cells[key];
      if (cell) cell.style = { ...(cell.style || {}), align: 'center' };
      else sheet.cells[key] = { raw: '', style: { align: 'center' } };
    }
    sheet.merges = [...(sheet.merges || []), target].sort((x, y) => x.r1 - y.r1 || x.c1 - y.c1);
  });
}

// 取消与矩形选区相交的所有合并区（内容只保留原锚点里的那份，不会丢）
export function unmergeCells(r1, c1, r2, c2) {
  const target = {
    r1: Math.min(r1, r2),
    c1: Math.min(c1, c2),
    r2: Math.max(r1, r2),
    c2: Math.max(c1, c2),
  };
  if (!state.merges.some((m) => overlaps(m, target))) return false;
  if (ui.editing) commitEditing(0);
  return transact(() => {
    const sheet = activeSheet();
    if (!sheet) return;
    const next = (sheet.merges || []).filter((m) => !overlaps(m, target));
    if (next.length) sheet.merges = next;
    else delete sheet.merges;
  });
}

// 工具栏「合并后居中 / 合并单元格」：选区正好落在合并区里时切换为取消合并（与 Excel 的切换行为一致）
export function mergeSelection(center = false) {
  const b = selBounds.value;
  const hit = mergeAt(b.r1, b.c1);
  if (hit && (b.r1 === b.r2 && b.c1 === b.c2 ? true : hit.r1 === b.r1 && hit.c1 === b.c1 && hit.r2 === b.r2 && hit.c2 === b.c2)) {
    return unmergeCells(hit.r1, hit.c1, hit.r2, hit.c2);
  }
  return mergeCells(b.r1, b.c1, b.r2, b.c2, center);
}

export function unmergeSelection() {
  const b = selBounds.value;
  return unmergeCells(b.r1, b.c1, b.r2, b.c2);
}

// ---------- 冻结窗格 ----------
// 每张工作表独立保存冻结的行数 / 列数（0 表示该方向不冻结）；一次冻结操作记一条撤销历史。
// 冻结行 / 列数量变化时才记历史，数值没变返回 false。
function setFreeze(rows, cols) {
  const r = sanitizeFrozen(rows, ROWS);
  const c = sanitizeFrozen(cols, COLS);
  if (r === state.frozenRows && c === state.frozenCols) return false;
  if (ui.editing) commitEditing(0);
  return transact(() => {
    const sheet = activeSheet();
    if (!sheet) return;
    if (r) sheet.frozenRows = r;
    else delete sheet.frozenRows;
    if (c) sheet.frozenCols = c;
    else delete sheet.frozenCols;
  });
}

// 冻结前 n 行（保持当前冻结列不变）；n = 0 取消行冻结
export function freezeRows(n) {
  return setFreeze(n, state.frozenCols);
}

// 冻结前 n 列（保持当前冻结行不变）；n = 0 取消列冻结
export function freezeCols(n) {
  return setFreeze(state.frozenRows, n);
}

// 同时设置冻结的行数与列数（rows = 活动格上方行数、cols = 活动格左侧列数）
export function freezeAt(rows, cols) {
  return setFreeze(rows, cols);
}

// 取消当前工作表的所有冻结
export function unfreezePanes() {
  return setFreeze(0, 0);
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

// 增加 / 减少小数位：按选区每格当前格式与值调整小数位数，一次撤销
export function stepDecimals(delta) {
  const d = delta >= 0 ? 1 : -1;
  const { r1, r2, c1, c2 } = selBounds.value;
  return transact(() => {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const key = keyOf(r, c);
        const cell = state.cells[key];
        if (!cell) continue;
        const cur = (cell.style && cell.style.fmt) || 'general';
        const v = results.value[key] ? results.value[key].value : null;
        const next = stepFormatDecimals(cur, d, typeof v === 'number' ? v : null);
        const merged = { ...(cell.style || {}) };
        if (!next || next === 'general') delete merged.fmt;
        else merged.fmt = next;
        styleCell(state.cells, r, c, merged);
      }
    }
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
// 对选区应用边框预设：all / outer / top / bottom / left / right / none / diagUp / diagDown / diagNone
export function applySelectionBorder(mode, opts = {}) {
  const { r1, r2, c1, c2 } = selBounds.value;
  const s = BORDER_STYLES.includes(opts.s) ? opts.s : 'thin';
  const c = typeof opts.c === 'string' && HEX.test(opts.c) ? opts.c : BORDER_DEFAULT_COLOR;
  const side = { s, c };
  return transact(() => {
    for (let r = r1; r <= r2; r++) {
      for (let cc = c1; cc <= c2; cc++) {
        const cell = state.cells[keyOf(r, cc)];
        if (mode === 'none') {
          // 清边框只处理已有单元格，空白格无需建格
          if (!cell) continue;
          styleCell(state.cells, r, cc, { ...(cell.style || {}), border: null });
          continue;
        }
        // 空白格也参与（Excel 行为）：按空内容起算边框，算出有边框时由 styleCellForce 建「只有样式」的格
        const bd = { ...((cell && cell.style && cell.style.border) || {}) };
        if (mode === 'all') Object.assign(bd, { t: { ...side }, r: { ...side }, b: { ...side }, l: { ...side } });
        else if (mode === 'outer') {
          for (const k of ['t', 'r', 'b', 'l']) delete bd[k];
          if (r === r1) bd.t = { ...side };
          if (r === r2) bd.b = { ...side };
          if (cc === c1) bd.l = { ...side };
          if (cc === c2) bd.r = { ...side };
        } else if (mode === 'top' && r === r1) bd.t = { ...side };
        else if (mode === 'bottom' && r === r2) bd.b = { ...side };
        else if (mode === 'left' && cc === c1) bd.l = { ...side };
        else if (mode === 'right' && cc === c2) bd.r = { ...side };
        else if (mode === 'diagUp') bd.d = { ...side, dir: 'up' };
        else if (mode === 'diagDown') bd.d = { ...side, dir: 'down' };
        else if (mode === 'diagNone') delete bd.d;
        if (!cell && !Object.keys(bd).length) continue; // 空白格没算出边框就不建格
        styleCellForce(state.cells, r, cc, { ...((cell && cell.style) || {}), border: Object.keys(bd).length ? bd : null });
      }
    }
  });
}

// 绘制边框：一次拖动经过的单元格统一加四边边框（一步撤销）
export function applyBorderToCells(keys, opts = {}) {
  const s = BORDER_STYLES.includes(opts.s) ? opts.s : 'thin';
  const c = typeof opts.c === 'string' && HEX.test(opts.c) ? opts.c : BORDER_DEFAULT_COLOR;
  return transact(() => {
    for (const key of keys || []) {
      const pos = parseKey(String(key));
      if (!pos) continue;
      const cell = state.cells[keyOf(pos.r, pos.c)];
      const bd = { ...((cell && cell.style && cell.style.border) || {}) };
      Object.assign(bd, { t: { s, c }, r: { s, c }, b: { s, c }, l: { s, c } });
      styleCellForce(state.cells, pos.r, pos.c, { ...((cell && cell.style) || {}), border: bd });
    }
  });
}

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

// ---------- 行高 / 隐藏行列 / 自动调整 ----------
export function rowHeightAt(r) {
  return state.rowHeights[r] || ROW_H;
}

export function setRowHeight(r, height) {
  if (!Number.isInteger(r) || r < 0 || r >= ROWS) return false;
  const h = clamp(Math.round(height), MIN_ROW_H, MAX_ROW_H);
  return transact(() => {
    const next = { ...state.rowHeights };
    if (h === ROW_H) delete next[r];
    else next[r] = h;
    state.rowHeights = next;
  });
}

// 拖动行高时的实时预览：只改高度，不记撤销、不触发保存
export function previewRowHeight(r, height) {
  if (!Number.isInteger(r) || r < 0 || r >= ROWS) return false;
  const h = clamp(Math.round(height), MIN_ROW_H, MAX_ROW_H);
  const next = { ...state.rowHeights };
  if (h === ROW_H) delete next[r];
  else next[r] = h;
  state.rowHeights = next;
  return true;
}

// 批量设置行高（一次撤销）；rows 省略时用当前选区覆盖的行
export function setRowsHeight(rows, height) {
  const list = Array.isArray(rows) ? rows : rowListOfSelection();
  const h = clamp(Math.round(height), MIN_ROW_H, MAX_ROW_H);
  if (!Number.isFinite(h)) return false;
  return transact(() => {
    const next = { ...state.rowHeights };
    for (const r of list) {
      if (!Number.isInteger(r) || r < 0 || r >= ROWS) continue;
      if (h === ROW_H) delete next[r];
      else next[r] = h;
    }
    state.rowHeights = next;
  });
}

// 批量设置列宽（一次撤销）；cols 省略时用当前选区覆盖的列
export function setColsWidth(cols, width) {
  const list = Array.isArray(cols) ? cols : colListOfSelection();
  const w = clamp(Math.round(width), MIN_COL_W, MAX_COL_W);
  if (!Number.isFinite(w)) return false;
  return transact(() => {
    for (const c of list) {
      if (!Number.isInteger(c) || c < 0 || c >= COLS) continue;
      if (w === DEFAULT_COL_W) delete state.colWidths[c];
      else state.colWidths[c] = w;
    }
  });
}

function hideIndexed(getter, setter, a, b, value) {
  return transact(() => {
    const cur = { ...getter };
    for (let i = a; i <= b; i++) {
      if (value) cur[i] = true;
      else delete cur[i];
    }
    setter(cur);
  });
}

export function hideRows(r1, r2) {
  const a = clamp(Math.min(r1, r2), 0, ROWS - 1);
  const b = clamp(Math.max(r1, r2), 0, ROWS - 1);
  if (b - a + 1 >= ROWS) return false; // 不能把整张表都藏起来
  return hideIndexed(state.hiddenRows, (v) => (state.hiddenRows = v), a, b, true);
}
export function unhideRows(r1, r2) {
  const a = clamp(Math.min(r1, r2), 0, ROWS - 1);
  const b = clamp(Math.max(r1, r2), 0, ROWS - 1);
  return hideIndexed(state.hiddenRows, (v) => (state.hiddenRows = v), a, b, false);
}
export function hideCols(c1, c2) {
  const a = clamp(Math.min(c1, c2), 0, COLS - 1);
  const b = clamp(Math.max(c1, c2), 0, COLS - 1);
  if (b - a + 1 >= COLS) return false;
  return hideIndexed(state.hiddenCols, (v) => (state.hiddenCols = v), a, b, true);
}
export function unhideCols(c1, c2) {
  const a = clamp(Math.min(c1, c2), 0, COLS - 1);
  const b = clamp(Math.max(c1, c2), 0, COLS - 1);
  return hideIndexed(state.hiddenCols, (v) => (state.hiddenCols = v), a, b, false);
}

function textPxOf(str) {
  let w = 0;
  for (const ch of String(str)) w += ch.codePointAt(0) > 0x2e7f ? 14.5 : 8.4;
  return w;
}

// 自动调整列宽：按列内显示文本宽度（中文按 2 字符宽）计算，空列恢复标准宽度
export function autoFitColumns(cols) {
  const list = Array.isArray(cols) ? cols : colListOfSelection();
  const res = results.value;
  const cells = state.cells;
  return transact(() => {
    for (const c of list) {
      if (!Number.isInteger(c) || c < 0 || c >= COLS) continue;
      let maxW = 0;
      for (const key of Object.keys(cells)) {
        const pos = parseKey(key);
        if (!pos || pos.c !== c) continue;
        const cell = cells[key];
        const out = displayOf(res[key], cell.style && cell.style.fmt);
        for (const line of String(out.text).split('\n')) maxW = Math.max(maxW, textPxOf(line));
      }
      if (maxW === 0) {
        delete state.colWidths[c];
        continue;
      }
      const w = clamp(Math.round(maxW + 20), MIN_COL_W, MAX_COL_W);
      if (w === DEFAULT_COL_W) delete state.colWidths[c];
      else state.colWidths[c] = w;
    }
  });
}

// 标准列宽：清除所选列的自定义宽度，恢复默认列宽
export function resetColumnWidths(cols) {
  const list = Array.isArray(cols) ? cols : colListOfSelection();
  return transact(() => {
    for (const c of list) {
      if (Number.isInteger(c) && c >= 0 && c < COLS) delete state.colWidths[c];
    }
  });
}

// 自动行高：自动换行 / 含手动换行的单元格按内容行数估算所需高度，其余恢复默认行高
export function autoFitRows(rows) {
  const list = Array.isArray(rows) ? rows : rowListOfSelection();
  const res = results.value;
  const cells = state.cells;
  return transact(() => {
    const next = { ...state.rowHeights };
    for (const r of list) {
      if (!Number.isInteger(r) || r < 0 || r >= ROWS) continue;
      let need = 0;
      for (const key of Object.keys(cells)) {
        const pos = parseKey(key);
        if (!pos || pos.r !== r) continue;
        const cell = cells[key];
        const st = cell.style || {};
        const text = String(displayOf(res[key], st.fmt).text);
        if (!text || (!st.wrap && !text.includes('\n'))) continue;
        const colW = state.colWidths[pos.c] || DEFAULT_COL_W;
        const fs = st.size || state.defaultFont.size;
        const avail = Math.max(20, colW - 14);
        let lines = 0;
        for (const line of text.split('\n')) {
          lines += Math.max(1, Math.ceil((textPxOf(line) * fs) / 13 / avail));
        }
        need = Math.max(need, Math.ceil(lines * (fs * 1.4) + 6));
      }
      if (need <= ROW_H) delete next[r];
      else next[r] = clamp(need, MIN_ROW_H, MAX_ROW_H);
    }
    state.rowHeights = next;
  });
}

function colListOfSelection() {
  const b = selBounds.value;
  const out = [];
  for (let c = b.c1; c <= b.c2; c++) out.push(c);
  return out;
}
function rowListOfSelection() {
  const b = selBounds.value;
  const out = [];
  for (let r = b.r1; r <= b.r2; r++) out.push(r);
  return out;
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
  const target = state.sheets.find((s) => s.id === id);
  if (!target || target.hidden) return false; // 隐藏的工作表不能直接切换过去
  if (ui.editing) commitEditing(0);
  state.activeSheetId = id;
  selectCell(0, 0);
  return true;
}

// 从 startIdx 开始找最近的一张可见工作表（先向右、再向左）；找不到返回 null
function nearestVisibleSheet(startIdx, excludeId = '') {
  const n = state.sheets.length;
  const ok = (s) => s && !s.hidden && s.id !== excludeId;
  for (let i = startIdx; i < n; i++) if (ok(state.sheets[i])) return state.sheets[i];
  for (let i = Math.min(startIdx - 1, n - 1); i >= 0; i--) if (ok(state.sheets[i])) return state.sheets[i];
  return null;
}

// 可见工作表列表（标签栏按它渲染）
export function visibleSheets() {
  return state.sheets.filter((s) => !s.hidden);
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
  const oldName = sheet.name;
  return transact(() => {
    // 所有工作表里指向旧表名的引用改成新表名（含本表自引用）
    for (const s of state.sheets) s.cells = renameAllSheetRefs(s.cells, oldName, next);
    sheet.name = next;
  });
}

// 对一张表的全部公式应用改写函数（fn(公式原文) -> 新原文）
function mapSheetFormulas(cells, fn) {
  let changed = false;
  const out = { ...cells };
  for (const key of Object.keys(out)) {
    const cell = out[key];
    if (!cell || typeof cell.raw !== 'string' || cell.raw[0] !== '=') continue;
    const next = fn(cell.raw);
    if (next !== cell.raw) {
      out[key] = { ...cell, raw: next };
      changed = true;
    }
  }
  return changed ? out : cells;
}
function renameAllSheetRefs(cells, oldName, newName) {
  return mapSheetFormulas(cells, (f) => renameSheetRefs(f, oldName, newName));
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
  const goneName = state.sheets[idx].name;
  // 删除的是当前表且它是隐藏的（正常操作不会出现）也要保证活跃表可见
  const needPick = wasActive || state.sheets[idx].hidden;
  let nextId = '';
  if (needPick) {
    const rest = state.sheets.filter((s) => s.id !== id);
    // 优先选右侧最近的可见表，没有就选左侧最近的一张（若全隐藏则选剩下的第一张）
    let pick = null;
    for (let i = idx; i < state.sheets.length && !pick; i++) {
      if (state.sheets[i].id !== id && !state.sheets[i].hidden) pick = state.sheets[i];
    }
    for (let i = idx - 1; i >= 0 && !pick; i--) {
      if (state.sheets[i].id !== id && !state.sheets[i].hidden) pick = state.sheets[i];
    }
    pick = pick || rest[0] || null;
    nextId = pick ? pick.id : '';
  }
  const ok = transact(() => {
    state.sheets.splice(idx, 1);
    // 其他工作表里指向被删表的引用变成 #REF!
    for (const s of state.sheets) s.cells = mapSheetFormulas(s.cells, (f) => breakSheetRefs(f, goneName));
    if (needPick && nextId) state.activeSheetId = nextId;
    // 若删掉了最后一张可见表（例如删除的是隐藏表且只剩它可见的邻表被删），取消剩余第一张的隐藏
    if (state.sheets.length && !state.sheets.some((s) => !s.hidden)) delete state.sheets[0].hidden;
  });
  if (needPick) selectCell(0, 0);
  return ok;
}

// 设置工作表标签颜色：color 为 #rrggbb，传空 / 非法值表示去掉颜色。可撤销。
export function setSheetColor(id, color) {
  const sheet = state.sheets.find((s) => s.id === id);
  if (!sheet) return false;
  const next = typeof color === 'string' && HEX.test(color) ? color.toLowerCase() : '';
  if ((sheet.color || '') === next) return false;
  return transact(() => {
    if (next) sheet.color = next;
    else delete sheet.color;
  });
}

// 移动工作表到 state.sheets 的目标下标（0..length-1，按移动后的最终位置计）。可撤销。
export function moveSheet(id, toIndex) {
  const from = state.sheets.findIndex((s) => s.id === id);
  if (from < 0) return false;
  const n = state.sheets.length;
  const to = Math.max(0, Math.min(n - 1, Math.trunc(Number(toIndex) || 0)));
  if (to === from) return false;
  return transact(() => {
    const [sheet] = state.sheets.splice(from, 1);
    state.sheets.splice(to, 0, sheet);
  });
}

// 复制工作表：深拷贝内容 / 格式 / 颜色 / 冻结等，副本可见（不隐藏），插入到 index（缺省紧跟原表之后），
// 并切换为当前表。重名自动加「 (2)」后缀；达到 MAX_SHEETS 时提示并返回 null。可撤销。
export function copySheet(id, opts = {}) {
  const idx = state.sheets.findIndex((s) => s.id === id);
  if (idx < 0) return null;
  if (state.sheets.length >= MAX_SHEETS) {
    toast(`最多 ${MAX_SHEETS} 张工作表`);
    return null;
  }
  if (ui.editing) commitEditing(0);
  const src = state.sheets[idx];
  const used = new Set(state.sheets.map((s) => s.name.toLowerCase()));
  const base = sanitizeSheetName(opts.name) || src.name;
  const sheet = JSON.parse(JSON.stringify(src));
  sheet.id = newSheetId();
  sheet.name = dedupeSheetName(base, used);
  delete sheet.hidden;
  const at = Math.max(0, Math.min(state.sheets.length, Number.isInteger(opts.index) ? opts.index : idx + 1));
  transact(() => {
    state.sheets.splice(at, 0, sheet);
    state.activeSheetId = sheet.id;
  });
  selectCell(0, 0);
  return activeSheet();
}

// 隐藏工作表：至少保留一张可见表；隐藏当前表时先切到邻近的可见表；选区回到 A1。可撤销。
export function hideSheet(id) {
  const idx = state.sheets.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  const sheet = state.sheets[idx];
  if (sheet.hidden) return false;
  if (state.sheets.filter((s) => !s.hidden).length <= 1) {
    toast('至少保留一张可见工作表');
    return false;
  }
  if (ui.editing) commitEditing(0);
  const wasActive = state.activeSheetId === id;
  const next = wasActive ? nearestVisibleSheet(idx, id) : null;
  const ok = transact(() => {
    sheet.hidden = true;
    if (wasActive && next) state.activeSheetId = next.id;
  });
  if (wasActive && ok) selectCell(0, 0);
  return ok;
}

// 取消隐藏并切换过去。可撤销。
export function unhideSheet(id) {
  const sheet = state.sheets.find((s) => s.id === id);
  if (!sheet || !sheet.hidden) return false;
  if (ui.editing) commitEditing(0);
  const ok = transact(() => {
    delete sheet.hidden;
    state.activeSheetId = id;
  });
  if (ok) selectCell(0, 0);
  return ok;
}

export function openSheetMoveDialog(id) {
  const s = state.sheets.find((x) => x.id === id);
  if (!s) return false;
  ui.sheetMoveId = id;
  return true;
}

export function closeSheetMoveDialog() {
  ui.sheetMoveId = '';
}

export function openSheetUnhideDialog() {
  if (!state.sheets.some((s) => s.hidden)) {
    toast('没有隐藏的工作表');
    return false;
  }
  ui.sheetUnhide = true;
  return true;
}

export function closeSheetUnhideDialog() {
  ui.sheetUnhide = false;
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

// 粘贴 / 填充时遇到「停止」样式的数据验证：不合规的目标格跳过（保留原值），返回 true 表示跳过
function dvBlocksWrite(r, c, raw) {
  const rule = validationAt(r, c);
  if (!rule || rule.style !== 'stop') return false;
  return !checkCellInput(rule, r, c, raw).ok;
}
function dvSkipToast(n) {
  if (n > 0) toast(`已跳过 ${n} 个不符合数据验证的单元格`, 2600);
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
  let skipped = 0;
  const ok = transact(() => {
    const sheet = activeSheet();
    if (sheet) clearMergesIn(sheet, r1, c1, Math.min(r2, ROWS - 1), Math.min(c2, COLS - 1));
    for (let rr = r1; rr <= Math.min(r2, ROWS - 1); rr++) {
      for (let cc = c1; cc <= Math.min(c2, COLS - 1); cc++) {
        const src = data.cells[(rr - r1) % rowsN][(cc - c1) % colsN];
        const key = keyOf(rr, cc);
        if (!src || (src.raw === '' && !src.style)) {
          delete state.cells[key];
          continue;
        }
        const raw = translateFormula(src.raw, rr - data.r1, cc - data.c1);
        if (dvBlocksWrite(rr, cc, raw)) {
          skipped += 1;
          continue;
        }
        const next = { raw };
        if (src.style) next.style = clone(src.style);
        state.cells[key] = next;
      }
    }
  });
  dvSkipToast(skipped);
  return ok;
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
  let skipped = 0;
  const ok = transact(() => {
    const sheet = activeSheet();
    if (sheet) clearMergesIn(sheet, r1, c1, Math.min(r2, ROWS - 1), Math.min(c2, COLS - 1));
    for (let rr = r1; rr <= Math.min(r2, ROWS - 1); rr++) {
      const src = rows[(rr - r1) % rowsN];
      for (let cc = c1; cc <= Math.min(c2, COLS - 1); cc++) {
        const raw = src[(cc - c1) % src.length];
        if (raw !== '' && dvBlocksWrite(rr, cc, raw)) {
          skipped += 1;
          continue;
        }
        putCell(state.cells, rr, cc, raw, null);
      }
    }
  });
  dvSkipToast(skipped);
  return ok;
}

// ---------- 格式刷 ----------
// 单击：复制活动格样式，应用一次后自动退出；双击：锁定，连续应用到多个目标，Esc 或再次点击退出。
export function startFormatPainter(locked = false) {
  const cell = activeCell.value;
  ui.formatPainter = { style: cell && cell.style ? clone(cell.style) : null, locked: !!locked };
  ui.borderPaint = null;
  toast(locked ? '格式刷已锁定，连续应用；按 Esc 退出' : '格式刷：点击或拖动目标单元格');
  return true;
}

export function cancelFormatPainter() {
  if (!ui.formatPainter) return false;
  ui.formatPainter = null;
  return true;
}

// 把格式刷样式应用到矩形区域（只作用于已有内容的单元格；源格无样式时清除目标样式）
export function applyFormatPainter(r1, c1, r2 = r1, c2 = c1) {
  const p = ui.formatPainter;
  if (!p) return false;
  const a = { r1: Math.min(r1, r2), r2: Math.max(r1, r2), c1: Math.min(c1, c2), c2: Math.max(c1, c2) };
  const ok = transact(() => {
    for (let r = a.r1; r <= a.r2 && r < ROWS; r++) {
      for (let c = a.c1; c <= a.c2 && c < COLS; c++) {
        const key = keyOf(r, c);
        const cell = state.cells[key];
        if (!cell) continue;
        if (p.style) styleCell(state.cells, r, c, clone(p.style));
        else if (cell.style) state.cells[key] = { raw: cell.raw };
      }
    }
  });
  if (!p.locked) ui.formatPainter = null;
  return ok;
}

// ---------- 选择性粘贴 ----------
// opts: { what: 'all' | 'values' | 'formulas' | 'formats' | 'colWidths' | 'link',
//         transpose, operation: 'add'|'subtract'|'multiply'|'divide'|null, skipBlanks }
export function pasteSpecial(opts = {}) {
  const data = clip.data;
  if (!data || !data.cells || !data.cells.length) {
    toast('剪贴板为空');
    return false;
  }
  if (ui.editing) commitEditing(0);
  const what = opts.what || 'all';
  const transpose = !!opts.transpose;
  const operation = ['add', 'subtract', 'multiply', 'divide'].includes(opts.operation) ? opts.operation : null;
  const skipBlanks = !!opts.skipBlanks;
  const link = !!opts.link || what === 'link';
  const srcRows = data.cells.length;
  const srcCols = data.cells[0].length;
  const outRows = transpose ? srcCols : srcRows;
  const outCols = transpose ? srcRows : srcCols;
  const r0 = ui.anchor.r;
  const c0 = ui.anchor.c;

  if (what === 'colWidths') {
    return transact(() => {
      const next = { ...state.colWidths };
      for (let j = 0; j < srcCols; j++) {
        const tc = c0 + j;
        if (tc >= COLS) break;
        const w = colWidthAt(data.c1 + j);
        if (w === DEFAULT_COL_W) delete next[tc];
        else next[tc] = w;
      }
      state.colWidths = next;
    });
  }

  const b = selBounds.value;
  const fill =
    !transpose && (what === 'all' || what === 'values') && outRows === 1 && outCols === 1 && isMultiSelection();
  const r1 = fill ? b.r1 : r0;
  const c1 = fill ? b.c1 : c0;
  const r2 = fill ? b.r2 : r0 + outRows - 1;
  const c2 = fill ? b.c2 : c0 + outCols - 1;

  const srcValue = (i, j) => {
    const out = results.value[keyOf(data.r1 + i, data.c1 + j)];
    if (!out) return { empty: true };
    if (out.error) return { error: out.error };
    if (out.value === null || out.value === undefined || out.value === '') return { empty: true };
    return { value: out.value };
  };
  const srcText = (i, j) => {
    const v = srcValue(i, j);
    if (v.empty) return '';
    if (v.error) return v.error;
    if (typeof v.value === 'number') return numberToText(v.value);
    if (typeof v.value === 'boolean') return v.value ? 'TRUE' : 'FALSE';
    return String(v.value);
  };

  let skipped = 0;
  const ok = transact(() => {
    const sheet = activeSheet();
    if (sheet && (what === 'all' || what === 'values' || what === 'formulas' || link)) {
      clearMergesIn(sheet, r1, c1, Math.min(r2, ROWS - 1), Math.min(c2, COLS - 1));
    }
    for (let rr = r1; rr <= Math.min(r2, ROWS - 1); rr++) {
      for (let cc = c1; cc <= Math.min(c2, COLS - 1); cc++) {
        const dr = fill ? 0 : rr - r1;
        const dc = fill ? 0 : cc - c1;
        const i = transpose ? dc : dr;
        const j = transpose ? dr : dc;
        const src = data.cells[i] ? data.cells[i][j] : null;
        const key = keyOf(rr, cc);
        const target = state.cells[key];
        const srcBlank = !src || (src.raw === '' && !src.style);
        if (skipBlanks && srcBlank) continue;

        if (what === 'formats') {
          if (!target) continue;
          if (src && src.style) styleCell(state.cells, rr, cc, clone(src.style));
          else if (target.style) state.cells[key] = { raw: target.raw };
          continue;
        }

        if (operation) {
          const sv = srcValue(i, j);
          if (sv.empty) continue;
          if (typeof sv.value !== 'number') continue;
          const cur = results.value[key];
          const base = cur && !cur.error && typeof cur.value === 'number' ? cur.value : 0;
          let out;
          if (operation === 'add') out = base + sv.value;
          else if (operation === 'subtract') out = base - sv.value;
          else if (operation === 'multiply') out = base * sv.value;
          else out = sv.value === 0 ? null : base / sv.value;
          const outRaw = out === null ? '=#DIV/0!' : numberToText(out);
          if (dvBlocksWrite(rr, cc, outRaw)) {
            skipped += 1;
            continue;
          }
          const next = { raw: outRaw };
          if (target && target.style) next.style = clone(target.style);
          state.cells[key] = next;
          continue;
        }

        if (what === 'values' || link) {
          const raw = link ? `=${colName(data.c1 + j)}${data.r1 + i + 1}` : srcText(i, j);
          if (raw !== '' && dvBlocksWrite(rr, cc, raw)) {
            skipped += 1;
            continue;
          }
          if (raw === '' && !(target && target.style)) {
            delete state.cells[key];
            continue;
          }
          const next = { raw };
          if (target && target.style) next.style = clone(target.style);
          if (raw === '' && target && target.style) {
            // 保留目标样式、清空内容
          }
          state.cells[key] = next;
          continue;
        }

        if (what === 'formulas') {
          if (srcBlank) {
            if (target) {
              if (target.style) state.cells[key] = { raw: '', style: clone(target.style) };
              else delete state.cells[key];
            }
            continue;
          }
          const raw = translateFormula(src.raw, rr - (data.r1 + i), cc - (data.c1 + j));
          if (dvBlocksWrite(rr, cc, raw)) {
            skipped += 1;
            continue;
          }
          const next = { raw };
          if (target && target.style) next.style = clone(target.style);
          state.cells[key] = next;
          continue;
        }

        // what === 'all'
        if (srcBlank) {
          delete state.cells[key];
          continue;
        }
        const raw = translateFormula(src.raw, rr - (data.r1 + i), cc - (data.c1 + j));
        if (dvBlocksWrite(rr, cc, raw)) {
          skipped += 1;
          continue;
        }
        const next = { raw };
        if (src.style) next.style = clone(src.style);
        state.cells[key] = next;
      }
    }
  });
  toast(skipped ? `已粘贴，跳过 ${skipped} 个不符合数据验证的单元格` : '已粘贴');
  return ok;
}

// ---------- 自动求和 ----------
// kind: sum | average | count | max | min
// 单格：优先对上方连续数字区域、其次左侧连续数字区域求和，写在当前格；
// 多格选区：在选区下方一格（越界时右侧一格）写公式。
export function autoSum(kind = 'sum') {
  const FN = { sum: 'SUM', average: 'AVERAGE', count: 'COUNT', max: 'MAX', min: 'MIN' };
  const fn = FN[kind];
  if (!fn) return false;
  const b = selBounds.value;
  const isNum = (r, c) => {
    const out = results.value[keyOf(r, c)];
    return !!out && !out.error && typeof out.value === 'number';
  };
  let target = null;
  let range = '';
  if (b.r1 === b.r2 && b.c1 === b.c2) {
    const r = b.r1;
    const c = b.c1;
    let start = r - 1;
    const end = r - 1;
    while (start >= 0 && isNum(start, c)) start--;
    start++;
    if (start <= end) {
      range = `${keyOf(start, c)}:${keyOf(end, c)}`;
      target = { r, c };
    }
    if (!range && c > 0) {
      let cs = c - 1;
      const ce = c - 1;
      while (cs >= 0 && isNum(r, cs)) cs--;
      cs++;
      if (cs <= ce) {
        range = `${keyOf(r, cs)}:${keyOf(r, ce)}`;
        target = { r, c };
      }
    }
  } else {
    const r2 = b.r2 + 1;
    const c2 = b.c2 + 1;
    if (r2 < ROWS) {
      range = `${keyOf(b.r1, b.c1)}:${keyOf(b.r2, b.c2)}`;
      target = { r: r2, c: b.c1 };
    } else if (c2 < COLS) {
      range = `${keyOf(b.r1, b.c1)}:${keyOf(b.r2, b.c2)}`;
      target = { r: b.r1, c: c2 };
    }
  }
  if (!range) {
    toast('没有可计算的数据');
    return false;
  }
  if (ui.editing) commitEditing(0);
  const ok = transact(() => {
    state.cells[keyOf(target.r, target.c)] = { raw: `=${fn}(${range})` };
  });
  selectCell(target.r, target.c);
  return ok;
}

// ---------- 填充方向 / 填充选区 / 设置单元格格式对话框 ----------
// Ctrl+D 向下填充 / Ctrl+R 向右填充：以选区首行（首列）为源复制到其余行（列），公式按偏移平移、样式随行，一步撤销。
export function fillDirection(dir) {
  if (dir !== 'down' && dir !== 'right') return false;
  if (ui.editing) commitEditing(0);
  const b = selBounds.value;
  if (dir === 'down' && b.r2 <= b.r1) {
    toast('请先选中要向下填充的区域（至少两行）');
    return false;
  }
  if (dir === 'right' && b.c2 <= b.c1) {
    toast('请先选中要向右填充的区域（至少两列）');
    return false;
  }
  let skipped = 0;
  const ok = transact(() => {
    if (dir === 'down') {
      for (let c = b.c1; c <= b.c2; c++) {
        const src = state.cells[keyOf(b.r1, c)];
        const blank = !src || ((src.raw || '') === '' && !src.style);
        for (let r = b.r1 + 1; r <= b.r2; r++) {
          const key = keyOf(r, c);
          if (blank) {
            if (state.cells[key]) delete state.cells[key];
            continue;
          }
          const raw = translateFormula(src.raw || '', r - b.r1, 0);
          if (dvBlocksWrite(r, c, raw)) {
            skipped += 1;
            continue;
          }
          const next = { raw };
          if (src.style) next.style = clone(src.style);
          state.cells[key] = next;
        }
      }
    } else {
      for (let r = b.r1; r <= b.r2; r++) {
        const src = state.cells[keyOf(r, b.c1)];
        const blank = !src || ((src.raw || '') === '' && !src.style);
        for (let c = b.c1 + 1; c <= b.c2; c++) {
          const key = keyOf(r, c);
          if (blank) {
            if (state.cells[key]) delete state.cells[key];
            continue;
          }
          const raw = translateFormula(src.raw || '', 0, c - b.c1);
          if (dvBlocksWrite(r, c, raw)) {
            skipped += 1;
            continue;
          }
          const next = { raw };
          if (src.style) next.style = clone(src.style);
          state.cells[key] = next;
        }
      }
    }
  });
  dvSkipToast(skipped);
  return ok;
}

// Ctrl+Enter：把活动单元格的内容填入整个选区（公式按到活动格的偏移平移），保留目标原有样式，一步撤销。
export function fillSelectionFromActive() {
  if (ui.editing) commitEditing(0);
  const b = selBounds.value;
  const ar = ui.anchor.r;
  const ac = ui.anchor.c;
  const src = state.cells[keyOf(ar, ac)];
  const raw = src ? src.raw || '' : '';
  if (raw === '') {
    toast('当前单元格没有可填充的内容');
    return false;
  }
  if (b.r1 === b.r2 && b.c1 === b.c2) return false;
  let skipped = 0;
  const ok = transact(() => {
    for (let r = b.r1; r <= b.r2; r++) {
      for (let c = b.c1; c <= b.c2; c++) {
        if (r === ar && c === ac) continue;
        const key = keyOf(r, c);
        const cur = state.cells[key];
        const nextRaw = translateFormula(raw, r - ar, c - ac);
        if (dvBlocksWrite(r, c, nextRaw)) {
          skipped += 1;
          continue;
        }
        const next = { raw: nextRaw };
        if (cur && cur.style) next.style = clone(cur.style);
        state.cells[key] = next;
      }
    }
  });
  dvSkipToast(skipped);
  return ok;
}

export function openFormatDialog() {
  if (ui.editing) commitEditing(0);
  ui.formatPainter = null;
  ui.borderPaint = null;
  ui.formatDialog = true;
  return true;
}

export function closeFormatDialog() {
  if (!ui.formatDialog) return false;
  ui.formatDialog = false;
  return true;
}

// 「设置单元格格式」对话框一次性应用：patch 为样式补丁（值为 null / false 表示清除该项），
// borderMode 为 null（不变）/ 'none' / 'all' / 'outer'；样式与边框合并为一条撤销历史。
export function applyFormatDialog(patch = {}, borderMode = null) {
  const { r1, r2, c1, c2 } = selBounds.value;
  const side = { s: 'thin', c: BORDER_DEFAULT_COLOR };
  const ok = transact(() => {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const key = keyOf(r, c);
        const cell = state.cells[key];
        if (!cell) continue;
        const merged = { ...(cell.style || {}) };
        for (const k of Object.keys(patch)) {
          const v = patch[k];
          if (v === null || v === undefined || v === false) delete merged[k];
          else merged[k] = v;
        }
        if (borderMode) {
          const bd = { ...(merged.border || {}) };
          if (borderMode === 'none') {
            for (const k of ['t', 'r', 'b', 'l', 'd']) delete bd[k];
          } else if (borderMode === 'all') {
            Object.assign(bd, { t: { ...side }, r: { ...side }, b: { ...side }, l: { ...side } });
          } else if (borderMode === 'outer') {
            for (const k of ['t', 'r', 'b', 'l']) delete bd[k];
            if (r === r1) bd.t = { ...side };
            if (r === r2) bd.b = { ...side };
            if (c === c1) bd.l = { ...side };
            if (c === c2) bd.r = { ...side };
          }
          if (Object.keys(bd).length) merged.border = bd;
          else delete merged.border;
        }
        styleCell(state.cells, r, c, merged);
      }
    }
  });
  if (ok) ui.formatDialog = false;
  return ok;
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

  let skipped = 0;
  const ok = transact(() => {
    const sheet = activeSheet();
    if (sheet) clearMergesIn(sheet, f.r1, f.c1, f.r2, f.c2);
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
            const outRaw = formatSeriesNumber(base + step * k);
            if (dvBlocksWrite(rr, cc, outRaw)) {
              skipped += 1;
              continue;
            }
            putCell(state.cells, rr, cc, outRaw, baseCell && baseCell.style);
          } else {
            const si = mod(rr - b.r1, h);
            const scell = src[si][colIdx];
            if (!scell || (scell.raw === '' && !scell.style)) {
              delete state.cells[keyOf(rr, cc)];
              continue;
            }
            const outRaw = translateFormula(scell.raw, rr - (b.r1 + si), 0);
            if (dvBlocksWrite(rr, cc, outRaw)) {
              skipped += 1;
              continue;
            }
            putCell(state.cells, rr, cc, outRaw, scell.style);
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
            const outRaw = formatSeriesNumber(base + step * k);
            if (dvBlocksWrite(rr, cc, outRaw)) {
              skipped += 1;
              continue;
            }
            putCell(state.cells, rr, cc, outRaw, baseCell && baseCell.style);
          } else {
            const sj = mod(cc - b.c1, w);
            const scell = src[rowIdx][sj];
            if (!scell || (scell.raw === '' && !scell.style)) {
              delete state.cells[keyOf(rr, cc)];
              continue;
            }
            const outRaw = translateFormula(scell.raw, 0, cc - (b.c1 + sj));
            if (dvBlocksWrite(rr, cc, outRaw)) {
              skipped += 1;
              continue;
            }
            putCell(state.cells, rr, cc, outRaw, scell.style);
          }
        }
      }
    }
  });
  if (!ok) {
    dvSkipToast(skipped);
    return false;
  }
  ui.anchor.r = f.r1;
  ui.anchor.c = f.c1;
  ui.focus.r = f.r2;
  ui.focus.c = f.c2;
  dvSkipToast(skipped);
  return true;
}

// ---------- 导入导出（CSV / .xlsx） ----------
// 存储层只负责把数据变成文本 / 字节或解析回来，不触发浏览器下载（下载由界面层用 Blob 完成）。

// 一张工作表从左上角到「最右下有内容的格子」之间的显示值矩阵（CSV 导出用显示文本，如 ¥5,828.00、98.8%）。
function sheetDisplayMatrix(sheet) {
  const cells = sheet.cells || {};
  const res = sheet.id === state.activeSheetId ? results.value : evalSheet(sheet);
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
    rowHeights: s.rowHeights || {},
    hiddenRows: s.hiddenRows || {},
    hiddenCols: s.hiddenCols || {},
    frozenRows: s.frozenRows || 0,
    frozenCols: s.frozenCols || 0,
    merges: s.merges || [],
    cf: s.cf || [],
    validations: s.validations || [],
    color: s.color,
    hidden: s.hidden === true,
    results: s.id === state.activeSheetId ? results.value : evalSheet(s),
  }));
  const bytes = buildXLSX(sheets, state.names);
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
    const sheet = { id: newSheetId(), name, cells: it.cells || {}, colWidths: it.colWidths || {} };
    const rowHeights = sanitizeRowHeights(it.rowHeights);
    if (Object.keys(rowHeights).length) sheet.rowHeights = rowHeights;
    const hiddenRows = sanitizeHidden(it.hiddenRows, ROWS);
    if (Object.keys(hiddenRows).length) sheet.hiddenRows = hiddenRows;
    const hiddenCols = sanitizeHidden(it.hiddenCols, COLS);
    if (Object.keys(hiddenCols).length) sheet.hiddenCols = hiddenCols;
    const frozenRows = sanitizeFrozen(it.frozenRows, ROWS);
    const frozenCols = sanitizeFrozen(it.frozenCols, COLS);
    if (frozenRows) sheet.frozenRows = frozenRows;
    if (frozenCols) sheet.frozenCols = frozenCols;
    const merges = sanitizeMerges(it.merges);
    if (merges.length) sheet.merges = merges;
    const cf = sanitizeCF(it.cf, ROWS, COLS);
    if (cf.length) sheet.cf = cf;
    const validations = sanitizeValidations(it.validations, ROWS, COLS);
    if (validations.length) sheet.validations = validations;
    if (typeof it.color === 'string' && HEX.test(it.color)) sheet.color = it.color.toLowerCase();
    if (it.hidden === true) sheet.hidden = true;
    return sheet;
  });
  // 导入的表若全是隐藏的，取消第一张的隐藏，保证切换过去的当前表可见
  const firstVisible = added.find((s) => !s.hidden);
  const pick = firstVisible || added[0];
  if (!firstVisible && pick) delete pick.hidden;
  transact(() => {
    state.sheets.push(...added);
    state.activeSheetId = pick.id;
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
    rowHeights: sanitizeRowHeights(s.rowHeights),
    hiddenRows: sanitizeHidden(s.hiddenRows, ROWS),
    hiddenCols: sanitizeHidden(s.hiddenCols, COLS),
    frozenRows: sanitizeFrozen(s.frozenRows, ROWS),
    frozenCols: sanitizeFrozen(s.frozenCols, COLS),
    merges: sanitizeMerges(s.merges),
    cf: sanitizeCF(s.cf, ROWS, COLS),
    validations: s.validations,
    color: s.color,
    hidden: s.hidden,
  }));
  const added = appendImportedSheets(items);
  if (!added.length) return null;
  // 导入定义名称（重名的跳过）
  const newNames = (book.names || []).filter((n) => validName(n.name) && !state.names.some((x) => x.name.toLowerCase() === n.name.toLowerCase()));
  if (newNames.length) transact(() => { state.names.push(...newNames); });
  const label = added.length === 1 ? `已导入工作表「${added[0].name}」` : `已导入 ${added.length} 张工作表（${added.map((s) => s.name).join('、')}）`;
  if (items.length <= added.length) toast(label, 2600);
  return added[0];
}

// ---------- 查找与替换 ----------
// 查找状态只在当前页面会话的内存里：不进 snapshot()（撤销历史）、不进 localStorage、不进 URL。
// 替换仍然通过 transact + putCell 走现有的撤销 / 保存流程。
// 口径：只查当前活动工作表的常量原文（raw 非空且不以 '=' 开头），按行优先排序；
// 游标 = 「未标记为未定位时，活动单元格恰好是命中格」，不另存坐标或下标，所以编辑 / 撤销 / 切表后自动刷新。
export const find = reactive({
  open: false,
  mode: 'find', // 'find' | 'replace'
  query: '',
  replacement: '',
  caseSensitive: false,
  wholeCell: false,
  wildcard: false, // 通配符模式（* 任意多字符、? 单字符、~ 转义）；与 regex 互斥
  regex: false, // 正则模式
  scope: 'sheet', // 'sheet' 当前工作表 | 'selection' 所选范围快照 | 'workbook' 整个工作簿
  content: 'values', // 'values' 常量原文 | 'formulas' 公式原文 | 'results' 显示结果
  range: null, // 选区范围快照 { sheetId, r1, c1, r2, c2 }（scope='selection' 时固定不变）
  history: [], // 最近查找词，最多 10 条，仅内存
  showList: false, // 结果列表展开
  showHistory: false, // 查找历史展开
  composing: false, // 输入法组词中（组词期间不写入 query、不重算）
  unlocated: true, // true = 不使用活动单元格作为游标
  feedback: null, // { kind: 'replaced' | 'unchanged', cells, occurrences, stamp }
  focusRequest: null, // { target: 'query' | 'replace', nonce }：只用来触发聚焦，不存 DOM
});

const FIND_HISTORY_LIMIT = 10;
const FIND_RESULT_LIMIT = 500;

let findFocusNonce = 0;
// 切换工作表时 setActiveSheet / addSheet / deleteSheet / 导入会在改 activeSheetId 之后把选区收拢到 A1，
// 这一步不是用户点选命中格；用一个同步标记让这次 activeKey 变化不把游标置为“已定位”。
let findSheetJustChanged = false;
function markFindSheetChanged() {
  findSheetJustChanged = true;
  Promise.resolve().then(() => {
    findSheetJustChanged = false;
  });
}

function findOpts() {
  return {
    caseSensitive: find.caseSensitive,
    wholeCell: find.wholeCell,
    wildcard: find.wildcard,
    regex: find.regex,
    content: find.content,
  };
}

// 当前选区快照（用于「所选范围」查找：记录后选区随定位变化也不影响范围）
function captureFindRange() {
  const b = selBounds.value;
  return { sheetId: state.activeSheetId, r1: b.r1, c1: b.c1, r2: b.r2, c2: b.c2 };
}

function sheetById(id) {
  return state.sheets.find((s) => s.id === id) || null;
}

// 当前表内容的“指纹”：只看键的顺序与 raw（不看样式），用于区分自身替换写入与外部内容变化
function contentStamp() {
  const cells = state.cells;
  let s = state.activeSheetId + '\u0000';
  for (const key of Object.keys(cells)) {
    const cell = cells[key];
    s += key + '\u0001' + ((cell && cell.raw) || '') + '\u0002';
  }
  return s;
}

// 命中单元格列表（按行优先）：随 state.cells / 当前表 / 选项变化自动重算，不缓存副本。
// - sheet：只扫当前表，命中项保持 { key, r, c, count }（首版形状不变）；
// - selection：在 sheet 基础上按 captureFindRange() 的固定矩形过滤（切到别的表则无命中）；
// - workbook：按工作表顺序扫描全部表，命中项附加 sheetId / sheetName。
// 按指定内容类型扫描（findHits 与 findAlt 共用）：范围、选区过滤与命中形状完全一致。
function scanFindContent(content) {
  if (find.query === '') return [];
  const o = { ...findOpts(), content };
  if (find.scope === 'workbook') {
    const out = [];
    for (const sheet of state.sheets) {
      const isActive = sheet.id === state.activeSheetId;
      const res = content === 'results' ? (isActive ? results.value : evalSheet(sheet)) : null;
      const hits = scanCells(sheet.cells, find.query, res ? { ...o, results: res } : o);
      for (const h of hits) out.push({ ...h, sheetId: sheet.id, sheetName: sheet.name });
    }
    return out;
  }
  const opts = content === 'results' ? { ...o, results: results.value } : o;
  let hits = scanCells(state.cells, find.query, opts);
  if (find.scope === 'selection' && find.range) {
    const rg = find.range;
    if (rg.sheetId !== state.activeSheetId) return [];
    hits = hits.filter((h) => h.r >= rg.r1 && h.r <= rg.r2 && h.c >= rg.c1 && h.c <= rg.c2);
  }
  return hits;
}

export const findHits = computed(() => scanFindContent(find.content));

// 当前「内容」类型下没有命中时，依次看另外两种内容类型能否找到（结果内容优先）：
// 返回 { content, hits } 或 null；只有真正 0 命中时才扫描其他类型。
const findAltScan = computed(() => {
  if (find.query === '' || findHits.value.length > 0) return null;
  for (const content of ['results', 'formulas', 'values']) {
    if (content === find.content) continue;
    const hits = scanFindContent(content);
    if (hits.length > 0) return { content, hits };
  }
  return null;
});

// 其他内容类型里的命中格：既用于查找栏提示（findAlt），也用于网格虚框预览（findAltHits）。
export const findAltHits = computed(() => {
  const scan = findAltScan.value;
  return scan ? scan.hits : [];
});

// 供查找栏提示：{ content, count } 或 null。
export const findAlt = computed(() => {
  const scan = findAltScan.value;
  return scan ? { content: scan.content, count: scan.hits.length } : null;
});

// 当前游标在 findHits 里的下标；-1 表示未定位或活动单元格不是命中格
export const findIndex = computed(() => {
  if (find.unlocated) return -1;
  const key = activeKey.value;
  const sid = state.activeSheetId;
  return findHits.value.findIndex((h) => h.key === key && (!h.sheetId || h.sheetId === sid));
});

// 结果列表（最多 500 项）：地址、所在表、命中格文本 / 显示结果与是否当前游标
export const findResults = computed(() => {
  const hits = findHits.value;
  const items = [];
  const resBySheet = new Map();
  for (let i = 0; i < hits.length && items.length < FIND_RESULT_LIMIT; i++) {
    const h = hits[i];
    const sheet = h.sheetId ? sheetById(h.sheetId) : activeSheet();
    if (!sheet) continue;
    const cell = sheet.cells[h.key];
    let text = '';
    if (find.content === 'results') {
      let res = resBySheet.get(sheet.id);
      if (!res) {
        res = sheet.id === state.activeSheetId ? results.value : evalSheet(sheet);
        resBySheet.set(sheet.id, res);
      }
      text = displayOf(res[h.key], cell && cell.style && cell.style.fmt).text;
    } else {
      text = (cell && cell.raw) || '';
    }
    items.push({
      index: i,
      key: h.key,
      r: h.r,
      c: h.c,
      sheetId: sheet.id,
      sheetName: sheet.name,
      address: colName(h.c) + (h.r + 1),
      count: h.count,
      text,
      current: i === findIndex.value,
    });
  }
  return { items, total: hits.length, truncated: hits.length > items.length };
});

// 状态区文案：动作反馈 > 空查询 > 无命中 > 有游标（第 k / N 个）> 共 N 个单元格
export const findStatus = computed(() => {
  const fb = find.feedback;
  if (fb) {
    if (fb.kind === 'replaced') return `已替换 ${fb.cells} 个单元格（${fb.occurrences} 处）`;
    return '内容未变化';
  }
  if (find.query === '') return '';
  const hits = findHits.value;
  const n = hits.length;
  if (n === 0) return '未找到匹配项';
  const i = findIndex.value;
  if (i >= 0) return `第 ${i + 1} / ${n} 个`;
  if (find.scope === 'workbook') {
    const tables = new Set(hits.map((h) => h.sheetId).filter(Boolean)).size;
    if (tables > 1) return `共 ${n} 个单元格（跨 ${tables} 张表）`;
  }
  return `共 ${n} 个单元格`;
});

// 上/下一个是否可用；替换 / 全部替换还要求处于替换模式，且内容类型不是显示结果
export const canFind = computed(() => find.query !== '' && findHits.value.length > 0);
export const canReplace = computed(() => find.mode === 'replace' && find.content !== 'results' && canFind.value);

// 恢复查找栏的初始状态（启动、刷新、测试重载时由 resetTransient 调用）
export function resetFind() {
  find.open = false;
  find.mode = 'find';
  find.query = '';
  find.replacement = '';
  find.caseSensitive = false;
  find.wholeCell = false;
  find.wildcard = false;
  find.regex = false;
  find.scope = 'sheet';
  find.content = 'values';
  find.range = null;
  find.history = [];
  find.showList = false;
  find.showHistory = false;
  find.composing = false;
  find.unlocated = true;
  find.feedback = null;
  find.focusRequest = null;
  findSheetJustChanged = false;
}

function requestFindFocus(target) {
  findFocusNonce++;
  find.focusRequest = { target: target === 'replace' ? 'replace' : 'query', nonce: findFocusNonce };
}

// 打开查找栏。mode 省略时沿用当前模式；target 决定焦点去查找框还是替换框。
// 已打开时重复调用只改模式 / 发出新的聚焦请求，不清除已有反馈（R1：Ctrl+H 在查找框时展开替换行）。
export function openFind(mode, target = 'query') {
  if (ui.editing) commitEditing(0); // 点工具栏按钮时 @mousedown.prevent 不会让编辑器失焦，草稿在这里提交
  dismissPanels(); // 打开查找前收起工具栏下拉与文件菜单
  if (!find.open) {
    // R5：查找栏打开（即使保留了旧查询）时游标失效，重新进入未定位
    find.feedback = null;
    find.composing = false;
    find.unlocated = true;
  }
  if (mode === 'find' || mode === 'replace') find.mode = mode;
  if (find.scope === 'selection' && !find.range) find.range = captureFindRange();
  find.open = true;
  requestFindFocus(target);
  return true;
}

// 关闭查找栏：保留查询词、替换词、选项、模式与已定位状态；清掉动作反馈；焦点还给网格
export function closeFind() {
  if (!find.open) return false;
  find.open = false;
  find.feedback = null;
  find.composing = false;
  nextTick(focusGrid);
  return true;
}

// 工具栏按钮：关闭时打开（沿用当前模式），打开时关闭
export function toggleFind() {
  if (find.open) return closeFind();
  return openFind(null, 'query');
}

// 查询词只有在非组词状态下才写入；值变化时清反馈并把游标退回未定位
export function setFindQuery(text) {
  if (find.composing) return false;
  const next = text === null || text === undefined ? '' : String(text);
  if (next === find.query) return false;
  find.query = next;
  if (find.scope === 'selection' && !find.range) find.range = captureFindRange();
  find.feedback = null;
  find.unlocated = true;
  return true;
}

// 替换词可为空；修改替换词不改变命中、不清反馈
export function setFindReplacement(text) {
  const next = text === null || text === undefined ? '' : String(text);
  if (next === find.replacement) return false;
  find.replacement = next;
  return true;
}

// 选项：key 为 'caseSensitive' | 'wholeCell' | 'wildcard' | 'regex'；值变化时清反馈、游标退回未定位。
// wildcard 与 regex 互斥：打开一个会自动关掉另一个。
export function setFindOption(key, value) {
  if (key === 'wildcard' || key === 'regex') {
    const next = !!value;
    const other = key === 'wildcard' ? 'regex' : 'wildcard';
    if (next) {
      if (find[key]) return false;
      find[key] = true;
      find[other] = false;
    } else {
      if (!find[key]) return false;
      find[key] = false;
    }
    find.feedback = null;
    find.unlocated = true;
    return true;
  }
  if (key !== 'caseSensitive' && key !== 'wholeCell') return false;
  const next = !!value;
  if (find[key] === next) return false;
  find[key] = next;
  find.feedback = null;
  find.unlocated = true;
  return true;
}

// 查找范围：'sheet' | 'selection' | 'workbook'。
// 切到（或再次点）selection 时重新捕获当前选区快照；重新取范围也算变化（清反馈、回未定位）。
export function setFindScope(scope) {
  if (scope !== 'sheet' && scope !== 'selection' && scope !== 'workbook') return false;
  if (scope === 'selection') {
    const rg = captureFindRange();
    const cur = find.range;
    const same =
      find.scope === 'selection' &&
      cur &&
      cur.sheetId === rg.sheetId &&
      cur.r1 === rg.r1 &&
      cur.c1 === rg.c1 &&
      cur.r2 === rg.r2 &&
      cur.c2 === rg.c2;
    if (same) return false;
    find.scope = 'selection';
    find.range = rg;
  } else {
    if (find.scope === scope) return false;
    find.scope = scope;
    find.range = null;
  }
  find.feedback = null;
  find.unlocated = true;
  return true;
}

// 查找内容类型：'values' 常量原文 | 'formulas' 公式原文 | 'results' 显示结果
export function setFindContent(content) {
  if (content !== 'values' && content !== 'formulas' && content !== 'results') return false;
  if (find.content === content) return false;
  find.content = content;
  find.feedback = null;
  find.unlocated = true;
  return true;
}

// 点击查找栏「其他内容类型里有 N 个匹配」提示：切到该内容类型，定位到第一个命中，焦点回到查找框。
export function useFindAlt() {
  const alt = findAlt.value;
  if (!alt) return false;
  setFindContent(alt.content);
  findStep(1);
  requestFindFocus('query');
  return true;
}

// ---------- 查找历史（仅内存，去重，最多 10 条，最新在前） ----------
export function recordFindHistory(text) {
  const q = text === undefined ? find.query : text === null ? '' : String(text);
  if (q === '') return false;
  if (find.history.length && find.history[0] === q) return false;
  find.history = [q, ...find.history.filter((x) => x !== q)].slice(0, FIND_HISTORY_LIMIT);
  return true;
}

export function useFindHistory(text) {
  const q = text === null || text === undefined ? '' : String(text);
  if (!find.history.includes(q)) return false;
  find.showHistory = false;
  setFindQuery(q);
  return true;
}

export function clearFindHistory() {
  if (!find.history.length) return false;
  find.history = [];
  find.showHistory = false;
  return true;
}

export function toggleFindList() {
  find.showList = !find.showList;
  return find.showList;
}

export function toggleFindHistory() {
  find.showHistory = !find.showHistory;
  return find.showHistory;
}

// 切换查找 / 替换模式：只改 mode，不动查询词、替换词、选项、选区、游标与反馈
export function setFindMode(mode) {
  if (mode !== 'find' && mode !== 'replace') return false;
  if (find.mode === mode) return false;
  find.mode = mode;
  return true;
}

// 把某个命中格设为当前游标：跨工作簿命中先切表，再成为单格选区并滚入视野
function focusFindHit(hit) {
  if (!hit) return false;
  if (hit.sheetId && hit.sheetId !== state.activeSheetId) {
    if (!setActiveSheet(hit.sheetId)) return false;
  }
  find.feedback = null;
  selectCell(hit.r, hit.c);
  find.unlocated = false;
  revealCell(hit.r, hit.c);
  return true;
}

// 上一个 / 下一个：按行优先定位并首尾循环，命中格成为单格选区并滚入视野（整个工作簿时自动切表）。
// 纯定位只改选区、滚动与活动工作表，不调用 transact（不记历史、不保存、不改 updatedAt）。
export function findStep(dir) {
  if (find.query !== '') recordFindHistory();
  // 当前内容类型下没有命中、但其他内容类型里有：先切过去再定位（与查找栏提示按钮一致）
  if (!canFind.value) {
    const alt = findAlt.value;
    if (!alt) return false;
    setFindContent(alt.content);
    findStep(dir);
    return true;
  }
  if (ui.editing) commitEditing(0);
  const hits = findHits.value;
  const i = stepIndex(hits, { cursorIndex: findIndex.value, anchor: ui.anchor }, dir < 0 ? -1 : 1);
  if (i < 0) return false;
  return focusFindHit(hits[i]);
}

// 点击结果列表某项：定位到该命中格（跨表自动切换）
export function jumpFindHit(index) {
  const hit = findHits.value[index];
  if (!hit) return false;
  if (ui.editing) commitEditing(0);
  return focusFindHit(hit);
}

// 单个替换：把当前参考命中格内的全部出现（或整格）替换掉，保留样式；
// 随后自动选到“被替换格之后”的下一个命中（没有命中时停在刚替换的格 / 不动）。
export function replaceCurrent() {
  if (find.query !== '') recordFindHistory();
  if (!canReplace.value) return false;
  if (ui.editing) commitEditing(0);
  const hits = findHits.value;
  if (!hits.length) return false;
  const opts = findOpts();
  const query = find.query;
  const replacement = find.replacement;

  // 1. 取目标：已有游标就用游标所在的命中格；未定位时按活动单元格找下一个并先选中
  let target = null;
  if (findIndex.value >= 0) target = hits[findIndex.value];
  if (!target) {
    const ti = stepIndex(hits, { cursorIndex: -1, anchor: ui.anchor }, 1);
    if (ti < 0) return false;
    target = hits[ti];
    if (!focusFindHit(target)) return false;
  } else if (target.sheetId && target.sheetId !== state.activeSheetId) {
    if (!focusFindHit(target)) return false;
  }
  const r = target.r;
  const c = target.c;
  const key = target.key;

  // 2. 改写这一格的 raw：有变化才走 transact（无变化不记历史、不保存、不改 updatedAt），样式原样保留
  const cell = state.cells[key];
  const out = cell ? replaceOccurrences(cell.raw, query, replacement, opts) : { raw: '', count: 0, changed: false };
  if (out.changed) {
    transact(() => putCell(state.cells, r, c, out.raw, cell.style));
  }

  // 3. 先写入、再取更新后的命中集合；以“被替换格坐标”为参考找下一个，a → aa 也不会卡在同一格
  const nh = findHits.value;
  const ni = stepIndex(nh, { cursorIndex: -1, anchor: { r, c } }, 1);
  if (ni >= 0) {
    focusFindHit(nh[ni]);
  } else {
    find.unlocated = true;
  }

  // 4. 反馈最后写：selectCell 会同步触发 activeKey watcher 清反馈；stamp 取写入与选区移动都完成后的内容指纹
  find.feedback = {
    kind: out.changed ? 'replaced' : 'unchanged',
    cells: out.changed ? 1 : 0,
    occurrences: out.changed ? out.count : 0,
    stamp: contentStamp(),
  };
  return out.changed;
}

// 全部替换：固定操作开始时的命中集合，逐格只处理一次、格内全部出现；整次只记一步撤销。
// 不改选区；无变化不记历史；游标清为未定位。
export function replaceAllMatches() {
  if (find.query !== '') recordFindHistory();
  if (!canReplace.value) return false;
  if (ui.editing) commitEditing(0);
  const targets = findHits.value.slice(); // 固定起始集合，替换后新产生的匹配不再处理（不递归）
  if (!targets.length) return false;
  const opts = findOpts();
  const query = find.query;
  const replacement = find.replacement;

  // 1. 只读地算出每一格的替换结果，收集真正发生变化的格（保留各自 style 与处数）；
  //    整个工作簿时按命中项所在表定位，所有表的改动一起放进同一次 transact（一步撤销）。
  const edits = [];
  for (const t of targets) {
    const sheet = t.sheetId ? sheetById(t.sheetId) : activeSheet();
    if (!sheet) continue;
    const cell = sheet.cells[t.key];
    if (!cell) continue;
    const out = replaceOccurrences(cell.raw, query, replacement, opts);
    if (out.changed) edits.push({ sheet, r: t.r, c: t.c, raw: out.raw, style: cell.style, count: out.count });
  }

  // 2. 一次 transact 写入所有变化格；无变化时完全不调用 transact
  let changedCells = 0;
  let changedOccurrences = 0;
  if (edits.length) {
    changedCells = edits.length;
    changedOccurrences = edits.reduce((s, e) => s + e.count, 0);
    transact(() => {
      for (const e of edits) putCell(e.sheet.cells, e.r, e.c, e.raw, e.style);
    });
  }

  // 3. 顺序：数据写入 → 清游标 → 写反馈。数据 watcher 用 stamp 把这次写入识别为自身操作，不会清掉反馈
  find.unlocated = true;
  find.composing = false;
  find.feedback = {
    kind: edits.length ? 'replaced' : 'unchanged',
    cells: changedCells,
    occurrences: changedOccurrences,
    stamp: contentStamp(),
  };
  return edits.length > 0;
}

// 用户移动选区（点选、方向键、定位等）：命中格自动成为游标；清掉动作反馈。
// 同步监听，保证 selectCell 之后立刻读 findIndex / findStatus 就是最新值。
watch(
  activeKey,
  () => {
    find.feedback = null;
    find.unlocated = findSheetJustChanged;
  },
  { flush: 'sync' }
);

// 当前表数据或活动工作表变化（编辑提交、撤销/重做、替换、删除、插入删除行列、导入、切表、恢复存档）。
// 不监听样式：只改样式的操作不改变命中，也不清反馈。
watch(
  () => [state.activeSheetId, contentStamp()],
  (next, prev) => {
    if (!prev) return;
    if (next[0] !== prev[0]) {
      // 切换 / 恢复到了另一张工作表：清反馈，游标未定位（在新表上重新扫描）
      find.feedback = null;
      find.unlocated = true;
      markFindSheetChanged();
      return;
    }
    if (next[1] === prev[1]) return;
    if (find.feedback && find.feedback.stamp === next[1]) return; // 本次替换自己的写入：保留反馈
    // 外部内容变化：反馈让位，游标按“活动单元格是否是命中格”由 findIndex 自动判定
    find.feedback = null;
    find.unlocated = false;
  },
  { flush: 'sync' }
);

// 模块加载即初始化：读取本地存档，没有就写入示例工作簿
initWorkbook();

// ---------- 定义名称 ----------
const NAME_BAD = /^[A-Za-z]{1,3}\d+$|^[Rr]\d*[Cc]\d*$|^[Cc]\d*[Rr]\d*$|^(TRUE|FALSE)$/i;
export function validName(name) {
  const n = String(name ?? '').trim();
  if (!n || n.length > 255) return false;
  if (!/^[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_.\u0080-\uFFFF]*$/.test(n)) return false;
  return !NAME_BAD.test(n);
}
// 定义名称（已存在同名则替换引用）；引用文本以 = 开头或引用形式均可
export function defineName(name, refersTo) {
  const n = String(name ?? '').trim();
  if (!validName(n)) {
    toast('名称无效：需以字母、下划线或汉字开头，不含空格，且不能像单元格地址（如 A1）');
    return false;
  }
  const ref = String(refersTo ?? '').trim();
  if (!ref) {
    toast('请输入名称引用的单元格区域或公式');
    return false;
  }
  return transact(() => {
    const i = state.names.findIndex((x) => x.name.toLowerCase() === n.toLowerCase());
    if (i >= 0) state.names[i] = { name: n, refersTo: ref };
    else state.names.push({ name: n, refersTo: ref });
  });
}
export function deleteName(index) {
  if (index < 0 || index >= state.names.length) return false;
  return transact(() => {
    state.names.splice(index, 1);
  });
}
// 把一个区域写成定义名称的引用文本（带工作表前缀的绝对引用）
export function sheetRangeRef(sheet, r1, c1, r2, c2) {
  const q = /^(?:[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_.\u0080-\uFFFF]*)$/.test(sheet) && !/^(?:[A-Za-z]{1,3}\d+|TRUE|FALSE)$/i.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`;
  const a = `$${colName(c1)}$${r1 + 1}`;
  const b = `$${colName(c2)}$${r2 + 1}`;
  return `${q}!${a}` + (r1 === r2 && c1 === c2 ? '' : `:${b}`);
}
// 从所选内容创建名称：side = 'top' 首行作名称 / 'bottom' 末行 / 'left' 左列 / 'right' 右列
export function createNamesFromSelection(side = 'top') {
  const sheet = activeSheet();
  if (!sheet) return 0;
  const { r1, r2, c1, c2 } = selBounds.value;
  let rows1 = r1, c1b = c1;
  if (side === 'top') rows1 = r1 + 1;
  else if (side === 'left') c1b = c1 + 1;
  let made = 0;
  const added = [];
  if (side === 'top' || side === 'bottom') {
    const hr = side === 'top' ? r1 : r2;
    const dr1 = side === 'top' ? r1 + 1 : r1;
    const dr2 = side === 'top' ? r2 : r2 - 1;
    if (dr1 > dr2) return 0;
    for (let c = c1; c <= c2; c++) {
      const cell = sheet.cells[keyOf(hr, c)];
      const nm = String((cell && cell.raw) || '').trim();
      if (!validName(nm)) continue;
      if (state.names.some((x) => x.name.toLowerCase() === nm.toLowerCase())) continue;
      added.push({ name: nm, refersTo: sheetRangeRef(sheet.name, dr1, c, dr2, c) });
      made++;
    }
  } else {
    const vc = side === 'left' ? c1 : c2;
    const dc1 = side === 'left' ? c1 + 1 : c1;
    const dc2 = side === 'left' ? c2 : c2 - 1;
    if (dc1 > dc2) return 0;
    for (let r = r1; r <= r2; r++) {
      const cell = sheet.cells[keyOf(r, vc)];
      const nm = String((cell && cell.raw) || '').trim();
      if (!validName(nm)) continue;
      if (state.names.some((x) => x.name.toLowerCase() === nm.toLowerCase())) continue;
      added.push({ name: nm, refersTo: sheetRangeRef(sheet.name, r, dc1, r, dc2) });
      made++;
    }
  }
  if (!made) {
    toast('所选区域没有可用作名称的标题（名称需以文字开头、不含空格且不能像 A1 地址）');
    return 0;
  }
  transact(() => {
    state.names.push(...added);
  });
  toast(`已创建 ${made} 个名称`);
  return made;
}
// 名称框输入名称时定位：返回 { sheetId, r1, c1, r2, c2 } 或 null
export function resolveName(text) {
  const q = String(text ?? '').trim().toLowerCase();
  if (!q) return null;
  const hit = state.names.find((x) => x.name.toLowerCase() === q);
  if (!hit) return null;
  const ref = String(hit.refersTo).replace(/^=+/, '').trim();
  const m = /^(?:(?:'((?:[^']|'')+)'|([A-Za-z_\u0080-\uFFFF][A-Za-z0-9_.\u0080-\uFFFF]*))!)?\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?$/.exec(ref);
  if (!m) return null;
  const sheetName = (m[1] ? m[1].replace(/''/g, "'") : m[2] || '').toLowerCase();
  const sheet = state.sheets.find((x) => x.name.toLowerCase() === sheetName) || activeSheet();
  if (!sheet) return null;
  const c1 = colIndex(m[3]);
  const r1 = Number(m[4]) - 1;
  const c2 = m[5] ? colIndex(m[5]) : c1;
  const r2 = m[6] ? Number(m[6]) - 1 : r1;
  if (c1 < 0 || c2 < 0 || r1 < 0 || r2 < 0 || r1 >= ROWS || r2 >= ROWS || c1 >= COLS || c2 >= COLS) return null;
  return { sheetId: sheet.id, r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}
