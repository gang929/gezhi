<script setup>
// 工具栏：撤销重做、插入删除行列、数字格式、字形、文字颜色、填充色、对齐、清除格式
import { ref, reactive, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import {
  state,
  ui,
  activeCell,
  activeKey,
  selBounds,
  results,
  history,
  undo,
  redo,
  toggleStyleOnSelection,
  applyStyleToSelection,
  stepDecimals,
  startFormatPainter,
  cancelFormatPainter,
  pasteSpecial,
  copySelection,
  autoSum,
  clip,
  clearSelectionFormatting,
  setDefaultFont,
  DEFAULT_FONT,
  applySelectionBorder,
  setRowsHeight,
  setColsWidth,
  autoFitRows,
  autoFitColumns,
  resetColumnWidths,
  hideRows,
  unhideRows,
  hideCols,
  unhideCols,
  insertRows,
  deleteRows,
  insertCols,
  deleteCols,
  freezeRows,
  freezeCols,
  freezeAt,
  unfreezePanes,
  mergeAt,
  mergeSelection,
  unmergeSelection,
  addCFRule,
  removeCFRule,
  moveCFRule,
  toggleCFStop,
  clearCFRules,
  find,
  openFind,
  closeFind,
  toggleAutoFilter,
  sortAsc,
  sortDesc,
  openSortDialog,
  openAdvancedFilterDialog,
  openDataValidationDialog,
  openRemoveDuplicatesDialog,
  openTextToColumnsDialog,
  openSeriesDialog,
  openNamesDialog,
  toast,
  setCalcMode,
  recalcNow,
  setIterativeCalc,
  setCalcLimit,
  openCellsDialog,
  flashFill,
  openFnDialog,
  toggleShowFormulas,
  tracePrecedents,
  traceDependents,
  traceError,
  clearTrace,
  openEvalDialog,
  openWatchWindow,
  openErrCheckDialog,
} from '../stores/workbook.js';
import { displayOf, isValidFmtCode } from '../core/utils.js';
import { describeCF, cfRangeLabel } from '../core/cf.js';
import { focusGrid, registerPanelCloser } from '../core/bridge.js';
import Icon from './Icon.vue';

const FORMATS = [
  { id: 'general', label: '常规', sample: '' },
  { id: 'number', label: '数值', sample: '1,234.00' },
  { id: 'integer', label: '整数', sample: '1,235' },
  { id: 'thousands', label: '千位分隔', sample: '1,234.00' },
  { id: 'percent', label: '百分比', sample: '12.3%' },
  { id: 'currency', label: '货币', sample: '¥1,234.00' },
  { id: 'accounting', label: '会计专用', sample: '¥ 1,234.00' },
  { id: 'date', label: '日期', sample: '2026/12/29' },
  { id: 'datetime', label: '日期时间', sample: '2026/12/29 12:00' },
  { id: 'time', label: '时间', sample: '12:00:00' },
  { id: 'fraction', label: '分数', sample: '1 1/2' },
  { id: 'scientific', label: '科学计数', sample: '1.23E+04' },
  { id: 'text', label: '文本', sample: '@' },
];
const fmtLabel = (id) => {
  const hit = FORMATS.find((f) => f.id === id);
  if (hit) return hit.label;
  return id && id !== 'general' ? '自定义' : '常规';
};

const FONT_FAMILIES = ['宋体', '黑体', '微软雅黑', '楷体', 'Arial', 'Times New Roman', 'Courier New'];
const BORDER_LINES = [
  { id: 'thin', label: '细实线' },
  { id: 'medium', label: '中粗线' },
  { id: 'thick', label: '粗线' },
  { id: 'dashed', label: '虚线' },
  { id: 'dotted', label: '点线' },
  { id: 'double', label: '双线' },
];
const BORDER_COLORS = ['#1b2a23', '#56655c', '#b42318', '#1d4ed8', '#0e5c46', '#b45309'];
const BORDER_PRESETS = [
  { mode: 'all', label: '全部边框', icon: 'borderAll', cls: 'tb-border-all' },
  { mode: 'outer', label: '外侧框线', icon: 'borderOuter', cls: 'tb-border-outer' },
  { mode: 'none', label: '无边框', icon: 'borderNone', cls: 'tb-border-none' },
  { mode: 'top', label: '上边框', icon: 'borderTop', cls: 'tb-border-top' },
  { mode: 'bottom', label: '下边框', icon: 'borderBottom', cls: 'tb-border-bottom' },
  { mode: 'left', label: '左边框', icon: 'borderLeft', cls: 'tb-border-left' },
  { mode: 'right', label: '右边框', icon: 'borderRight', cls: 'tb-border-right' },
  { mode: 'diagUp', label: '斜线上', icon: 'borderDiagUp', cls: 'tb-diag-up' },
  { mode: 'diagDown', label: '斜线下', icon: 'borderDiagDown', cls: 'tb-diag-down' },
];
const FONT_SIZES = [9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 36];

const TEXT_COLORS = ['#1b2a23', '#0e5c46', '#14795c', '#1d4ed8', '#0e7490', '#7c3aed', '#b42318', '#b45309', '#56655c'];
const FILL_COLORS = ['#f2b84b', '#e3efe8', '#d5e8de', '#fdf3d8', '#fde8d7', '#fbe3e3', '#e6e0f8', '#dbeafe', '#f3f5f1', '#e9ede7', '#ffffff'];

const style = computed(() => (activeCell.value && activeCell.value.style) || {});
const fmt = computed(() => style.value.fmt || 'general');

// 单元格默认对齐：数字靠右，文本靠左，逻辑值与错误居中
const naturalAlign = computed(() => {
  const out = displayOf(results.value[activeKey.value], fmt.value);
  if (out.kind === 'number') return 'right';
  if (out.kind === 'bool' || out.kind === 'error') return 'center';
  return 'left';
});
const align = computed(() => style.value.align || naturalAlign.value);

const textColor = computed(() => style.value.color || '#1b2a23');
const fillColor = computed(() => style.value.fill || '#ffffff');

const currentFont = computed(() => style.value.font || state.defaultFont.font || '');
const currentSize = computed(() => style.value.size || state.defaultFont.size);
const fontLabel = computed(() => currentFont.value || '默认字体');

const borderLine = ref('thin');
const borderColor = ref('#1b2a23');
const borderPainting = computed(() => !!ui.borderPaint);

const layoutRowH = ref('');
const layoutColW = ref('');
const valign = computed(() => style.value.valign || 'middle');
const isWrap = computed(() => !!style.value.wrap);

function setVAlign(v) {
  applyStyleToSelection({ valign: v === 'middle' ? null : v });
  focusGrid();
}
function toggleWrap() {
  applyStyleToSelection({ wrap: style.value.wrap ? null : true });
  focusGrid();
}
function applyRowH() {
  const h = Number(layoutRowH.value);
  if (!Number.isFinite(h) || h <= 0) return;
  setRowsHeight(null, h);
  openPanel.value = null;
  focusGrid();
}
function applyColW() {
  const w = Number(layoutColW.value);
  if (!Number.isFinite(w) || w <= 0) return;
  setColsWidth(null, w);
  openPanel.value = null;
  focusGrid();
}
function doAutoFitRows() {
  autoFitRows();
  focusGrid();
}
function doAutoFitCols() {
  autoFitColumns();
  focusGrid();
}
function doResetColW() {
  resetColumnWidths();
  focusGrid();
}
function doHideRows() {
  const b = selBounds.value;
  hideRows(b.r1, b.r2);
  focusGrid();
}
function doUnhideRows() {
  const b = selBounds.value;
  unhideRows(b.r1, b.r2);
  focusGrid();
}
function doHideCols() {
  const b = selBounds.value;
  hideCols(b.c1, b.c2);
  focusGrid();
}
function doUnhideCols() {
  const b = selBounds.value;
  unhideCols(b.c1, b.c2);
  focusGrid();
}

function applyBorder(mode) {
  applySelectionBorder(mode, { s: borderLine.value, c: borderColor.value });
  if (!mode.startsWith('diag')) openPanel.value = null;
  focusGrid();
}
function toggleBorderPaint() {
  if (ui.borderPaint) ui.borderPaint = null;
  else ui.borderPaint = { s: borderLine.value, c: borderColor.value };
  openPanel.value = null;
  focusGrid();
}

function pickFont(family) {
  applyStyleToSelection({ font: family || null });
  focusGrid();
}
function pickSize(size) {
  applyStyleToSelection({ size: size === state.defaultFont.size ? null : size });
  focusGrid();
}
function bumpSize(dir) {
  const cur = currentSize.value;
  const sorted = FONT_SIZES;
  let next = cur;
  if (dir > 0) next = sorted.find((n) => n > cur) || cur;
  else next = [...sorted].reverse().find((n) => n < cur) || cur;
  if (next !== cur) pickSize(next);
}
function useAsDefaultFont() {
  setDefaultFont({ font: currentFont.value, size: currentSize.value });
  openPanel.value = null;
  focusGrid();
}
function resetDefaultFont() {
  setDefaultFont({ ...DEFAULT_FONT });
  openPanel.value = null;
  focusGrid();
}

const hasFilter = computed(() => !!state.filter);

// 排序与筛选面板：快速升序 / 降序、自定义排序对话框、自动筛选开关、高级筛选
function doSort(order) {
  openPanel.value = null;
  if (order === 'asc') sortAsc();
  else sortDesc();
  focusGrid();
}
function doOpenSortDialog() {
  openPanel.value = null;
  openSortDialog();
}
function doToggleFilter() {
  openPanel.value = null;
  toggleAutoFilter();
  focusGrid();
}
function doOpenDataValidation() {
  openPanel.value = null;
  openDataValidationDialog();
}

function doOpenAdvFilter() {
  openPanel.value = null;
  openAdvancedFilterDialog();
}

// 数据整理面板：删除重复项 / 分列 / 快速填充 / 序列 / 插入删除单元格
function doOpenDup() {
  openPanel.value = null;
  openRemoveDuplicatesDialog();
}
function doOpenT2C() {
  openPanel.value = null;
  openTextToColumnsDialog();
}
function doOpenSeries() {
  openPanel.value = null;
  openSeriesDialog();
}
function doOpenNames() {
  openPanel.value = null;
  openNamesDialog();
}
// 公式：插入函数 / 显示公式 / 追踪引用与从属 / 追踪错误 / 移去箭头 / 逐步求值 / 监视窗口 / 错误检查
function doInsertFn() {
  openPanel.value = null;
  openFnDialog();
}
function doToggleShowFormulas() {
  openPanel.value = null;
  toggleShowFormulas();
  focusGrid();
}
function doTrace(kind) {
  openPanel.value = null;
  if (kind === 'prec') tracePrecedents();
  else if (kind === 'dep') traceDependents();
  else if (kind === 'err') traceError();
  else clearTrace();
  focusGrid();
}
function doOpenEval() {
  openPanel.value = null;
  openEvalDialog();
}
function doOpenWatch() {
  openPanel.value = null;
  openWatchWindow();
}
function doOpenErrCheck() {
  openPanel.value = null;
  openErrCheckDialog();
}
// 计算选项：自动 / 手动计算、开始计算（F9）、迭代计算
function doSetCalcMode(mode) {
  openPanel.value = null;
  if (setCalcMode(mode)) toast(mode === 'manual' ? '已切换到手动计算（按 F9 重新计算）' : '已切换到自动计算');
}
function doRecalc() {
  openPanel.value = null;
  recalcNow();
}
function doToggleIterate() {
  const on = !state.calc.iterate;
  setIterativeCalc(on);
  toast(on ? '已启用迭代计算' : '已关闭迭代计算');
}
function doSetCalcLimit(field, value) {
  setCalcLimit(field, value);
}
function doFlashFill() {
  openPanel.value = null;
  flashFill();
  focusGrid();
}
function doOpenCellsDialog(mode) {
  openPanel.value = null;
  openCellsDialog(mode);
}

const openPanel = ref(null); // 'fmt' | 'color' | 'fill' | 'cells' | 'freeze' | 'sort' | 'clean' | null
const rootEl = ref(null);

function togglePanel(name) {
  openPanel.value = openPanel.value === name ? null : name;
}

// 查找与替换入口：先收起工具栏下拉面板；查找栏关闭时打开（沿用当前模式），已打开时关闭。
// 按钮用了 @mousedown.prevent，行内 / 公式栏编辑器的草稿由 openFind 内部的 commitEditing(0) 提交。
function onFindClick() {
  openPanel.value = null;
  if (find.open) closeFind();
  else openFind(null, 'query');
}

// 当前选区覆盖的行数 / 列数：行列面板按这个数量批量插入或删除
const rowCount = computed(() => selBounds.value.r2 - selBounds.value.r1 + 1);
const colCount = computed(() => selBounds.value.c2 - selBounds.value.c1 + 1);

// 行列操作：以选区为基准插入或删除，执行后收起面板、焦点回到网格。
// 正在编辑的草稿由 store 先提交到原位置，再跟着行列一起移动。
function doGridOp(kind) {
  openPanel.value = null;
  const b = selBounds.value;
  if (kind === 'rowsAbove') insertRows(b.r1, rowCount.value);
  else if (kind === 'rowsBelow') insertRows(b.r2 + 1, rowCount.value);
  else if (kind === 'rowsDelete') deleteRows(b.r1, rowCount.value);
  else if (kind === 'colsLeft') insertCols(b.c1, colCount.value);
  else if (kind === 'colsRight') insertCols(b.c2 + 1, colCount.value);
  else if (kind === 'colsDelete') deleteCols(b.c1, colCount.value);
  focusGrid();
}

// ---------- 冻结窗格 ----------
const frozenRows = computed(() => state.frozenRows || 0);
const frozenCols = computed(() => state.frozenCols || 0);
const hasFreeze = computed(() => frozenRows.value > 0 || frozenCols.value > 0);
// 冻结当前单元格上方与左侧的行列（A1 没有可冻结的行列，按钮禁用）
const canFreezeAtAnchor = computed(() => ui.anchor.r > 0 || ui.anchor.c > 0);
const isFreezeAtAnchor = computed(() => canFreezeAtAnchor.value && frozenRows.value === ui.anchor.r && frozenCols.value === ui.anchor.c);
const freezeAtLabel = computed(() => {
  if (!canFreezeAtAnchor.value) return '冻结当前单元格上方与左侧（请先选中 A1 以外的单元格）';
  const parts = [];
  if (ui.anchor.r > 0) parts.push(`上方 ${ui.anchor.r} 行`);
  if (ui.anchor.c > 0) parts.push(`左侧 ${ui.anchor.c} 列`);
  return `冻结${parts.join('与')}`;
});

const inMerged = computed(() => !!mergeAt(ui.anchor.r, ui.anchor.c));

// ---------- 条件格式（首版） ----------
const CF_FILLS = ['#fdf3d8', '#fde8d7', '#fbe3e3', '#e3efe8', '#dbeafe', '#f3f5f1'];
const cfForm = reactive({
  type: 'cell', op: 'gt', v1: '', v2: '', text: '', formula: '',
  fill: '#fdf3d8', color: '', bold: false, stopIfTrue: false,
});
const cfRules = computed(() => state.cf || []);
const cfCellOps = [
  { id: 'gt', label: '大于' }, { id: 'ge', label: '大于等于' }, { id: 'lt', label: '小于' }, { id: 'le', label: '小于等于' },
  { id: 'between', label: '介于' }, { id: 'notBetween', label: '不介于' }, { id: 'eq', label: '等于' }, { id: 'ne', label: '不等于' },
];
const cfTextOps = [
  { id: 'contains', label: '包含' }, { id: 'notContains', label: '不包含' },
  { id: 'beginsWith', label: '开头是' }, { id: 'endsWith', label: '结尾是' },
];
const cfOpList = computed(() => (cfForm.type === 'text' ? cfTextOps : cfCellOps));
const cfIsBetween = computed(() => cfForm.type === 'cell' && (cfForm.op === 'between' || cfForm.op === 'notBetween'));

function onCFTypeChange() {
  cfForm.op = cfForm.type === 'text' ? 'contains' : 'gt';
}

function doAddCF() {
  const payload = {
    type: cfForm.type,
    op: cfForm.op,
    v1: cfForm.type === 'text' ? cfForm.text : cfForm.v1,
    v2: cfForm.v2,
    formula: cfForm.formula,
    fill: cfForm.fill,
    color: cfForm.color,
    bold: cfForm.bold,
    stopIfTrue: cfForm.stopIfTrue,
  };
  if (addCFRule(payload)) {
    cfForm.v1 = '';
    cfForm.v2 = '';
    cfForm.text = '';
    cfForm.formula = '';
    openPanel.value = null;
    focusGrid();
  }
}

function doCFMove(id, dir) { moveCFRule(id, dir); }
function doCFStop(id) { toggleCFStop(id); }
function doCFRemove(id) { removeCFRule(id); }
function doCFClear() { if (clearCFRules()) { openPanel.value = null; focusGrid(); } }

function doMerge(center) {
  openPanel.value = null;
  mergeSelection(center);
  focusGrid();
}

function doUnmerge() {
  openPanel.value = null;
  unmergeSelection();
  focusGrid();
}

function doFreeze(kind) {
  openPanel.value = null;
  if (kind === 'row') freezeAt(1, 0);
  else if (kind === 'col') freezeAt(0, 1);
  else if (kind === 'at') freezeAt(ui.anchor.r, ui.anchor.c);
  else if (kind === 'none') unfreezePanes();
  focusGrid();
}

function pickFormat(id) {
  applyStyleToSelection({ fmt: id === 'general' ? null : id });
  openPanel.value = null;
  focusGrid();
}
const customFmt = ref('');
const customFmtError = ref('');
watch(openPanel, (p) => {
  if (p === 'fmt') {
    const cur = fmt.value;
    customFmt.value = FORMATS.some((f) => f.id === cur) ? '' : cur;
    customFmtError.value = '';
  }
});

// 下拉面板默认在按钮左缘下方展开；若右侧超出窗口（右侧分组的按钮），改为与按钮右缘对齐，避免被裁掉
watch(openPanel, async (p) => {
  if (!p) return;
  await nextTick();
  const el = rootEl.value && rootEl.value.querySelector('.tb-panel');
  if (!el) return;
  el.classList.remove('is-flip');
  const r = el.getBoundingClientRect();
  if (r.right > window.innerWidth - 8) el.classList.add('is-flip');
});
function applyCustomFmt() {
  const code = String(customFmt.value || '').trim();
  if (!code) {
    customFmtError.value = '请输入格式代码';
    return;
  }
  if (!isValidFmtCode(code)) {
    customFmtError.value = '格式代码无效';
    return;
  }
  applyStyleToSelection({ fmt: code });
  customFmtError.value = '';
  openPanel.value = null;
  focusGrid();
}
function doStepDecimals(delta) {
  stepDecimals(delta);
  focusGrid();
}

// 格式刷：单击用一次，双击锁定连续使用；再次点击按钮或 Esc 退出
function doFormatPainter(e) {
  const detail = (e && e.detail) || 1;
  // 真实双击会依次触发 detail=1、detail=2 两次 click：第二次应升级为锁定，而不是当作「再次点击」取消
  if (detail >= 2) {
    if (ui.formatPainter && ui.formatPainter.locked) cancelFormatPainter();
    else startFormatPainter(true);
    openPanel.value = null;
    focusGrid();
    return;
  }
  if (ui.formatPainter) {
    cancelFormatPainter();
    focusGrid();
    return;
  }
  startFormatPainter(false);
  openPanel.value = null;
  focusGrid();
}

// 选择性粘贴面板状态：运算方式与跳过空单元格
const pasteOp = ref('none');
const pasteSkip = ref(false);
function doPasteSpecial(what, extra = {}) {
  pasteSpecial({
    what,
    operation: pasteOp.value === 'none' ? null : pasteOp.value,
    skipBlanks: pasteSkip.value,
    ...extra,
  });
  openPanel.value = null;
  focusGrid();
}

function doAutoSum(kind = 'sum') {
  autoSum(kind);
  openPanel.value = null;
  focusGrid();
}

function pickColor(kind, hex) {
  applyStyleToSelection({ [kind]: hex });
  openPanel.value = null;
  focusGrid();
}

function setAlign(value) {
  applyStyleToSelection({ align: value === naturalAlign.value ? null : value });
  focusGrid();
}

function toggleBold() {
  toggleStyleOnSelection('bold');
  focusGrid();
}
function toggleItalic() {
  toggleStyleOnSelection('italic');
  focusGrid();
}
function toggleUnderline() {
  toggleStyleOnSelection('underline');
  focusGrid();
}
function toggleStrike() {
  toggleStyleOnSelection('strike');
  focusGrid();
}
function toggleScript(kind) {
  applyStyleToSelection({ script: style.value.script === kind ? null : kind });
  focusGrid();
}
function doUndo() {
  if (ui.editing) ui.editing = null;
  undo();
  focusGrid();
}
function doRedo() {
  if (ui.editing) ui.editing = null;
  redo();
  focusGrid();
}
// 剪切 / 复制：先收起工具栏面板，再执行并回到表格，方便紧接着粘贴
function doCut() {
  openPanel.value = null;
  copySelection(true);
  focusGrid();
}
function doCopy() {
  openPanel.value = null;
  copySelection(false);
  focusGrid();
}

function doClearFormat() {
  openPanel.value = null;
  clearSelectionFormatting();
  focusGrid();
}
// 字体「更多」菜单里的项：先收起面板再执行
function doToggleStrike() {
  openPanel.value = null;
  toggleStrike();
}
function doToggleScript(kind) {
  openPanel.value = null;
  toggleScript(kind);
}
function doBumpSize(dir) {
  openPanel.value = null;
  bumpSize(dir);
}

// 点到工具栏以外的地方、或按下 Esc，就收起面板
function onDocPointerDown(e) {
  if (openPanel.value && rootEl.value && !rootEl.value.contains(e.target)) openPanel.value = null;
}
// 面板打开时第一次 Esc 只关面板：阻止继续传播，避免 App 的全局监听把查找栏也一起关掉
function onDocKey(e) {
  if (e.key === 'Escape' && openPanel.value) {
    openPanel.value = null;
    e.stopImmediatePropagation();
    focusGrid();
  }
}

// 向 bridge 登记“收起下拉面板”：打开查找栏（按钮 / Ctrl+F / Ctrl+H）前由 dismissPanels() 调用
let unregisterPanelCloser = null;
onMounted(() => {
  window.addEventListener('pointerdown', onDocPointerDown, true);
  window.addEventListener('keydown', onDocKey);
  unregisterPanelCloser = registerPanelCloser(() => {
    if (!openPanel.value) return false;
    openPanel.value = null;
    return true;
  });
});
onUnmounted(() => {
  window.removeEventListener('pointerdown', onDocPointerDown, true);
  window.removeEventListener('keydown', onDocKey);
  if (unregisterPanelCloser) {
    unregisterPanelCloser();
    unregisterPanelCloser = null;
  }
});

// 切换选区时收起打开的面板，避免面板里的“当前格式”对不上
watch(activeKey, () => {
  openPanel.value = null;
});
</script>

<template>
  <div ref="rootEl" class="toolbar" role="toolbar" aria-label="格式工具栏">
    <div class="ribbon-group ribbon-quick" role="group" aria-label="快速访问">
      <div class="ribbon-group-body">
      <!-- 撤销 / 重做 -->
      <button type="button" class="icon-btn" title="撤销 (Ctrl+Z)" aria-label="撤销" :disabled="!history.canUndo" @mousedown.prevent @click="doUndo">
        <Icon name="undo" />
      </button>

      <button type="button" class="icon-btn" title="重做 (Ctrl+Shift+Z)" aria-label="重做" :disabled="!history.canRedo" @mousedown.prevent @click="doRedo">
        <Icon name="redo" />
      </button>
      </div>
    </div>

    <div class="ribbon-group" role="group" aria-label="剪贴板">
      <div class="ribbon-group-body">
      <!-- 粘贴：选择性粘贴 -->
      <div class="relative">
        <button
          type="button"
          class="icon-btn tb-paste-btn"
          :class="{ 'is-open': openPanel === 'paste' }"
          title="粘贴 / 选择性粘贴"
          aria-label="粘贴"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'paste'"
          @mousedown.prevent
          @click="togglePanel('paste')"
        >
          <span class="tb-paste-glyph"><Icon name="clipboard" :size="16" /></span>
          <span class="tb-paste-label">粘贴<Icon name="chevronDown" :size="10" :stroke="2.2" /></span>
        </button>
        <div v-if="openPanel === 'paste'" class="tb-panel tb-paste-panel" role="group" aria-label="选择性粘贴">
          <button type="button" class="fmt-item tb-paste-all" @mousedown.prevent @click="doPasteSpecial('all')">
            <span class="tb-menu-ico"><Icon name="paste" :size="16" /></span>
            <span class="flex-1 text-left">全部粘贴</span>
          </button>
          <button type="button" class="fmt-item tb-paste-values" @mousedown.prevent @click="doPasteSpecial('values')">
            <span class="tb-menu-ico"><Icon name="pasteValues" :size="16" /></span>
            <span class="flex-1 text-left">只粘贴值</span>
          </button>
          <button type="button" class="fmt-item tb-paste-formulas" @mousedown.prevent @click="doPasteSpecial('formulas')">
            <span class="tb-menu-ico"><Icon name="pasteFormulas" :size="16" /></span>
            <span class="flex-1 text-left">只粘贴公式</span>
          </button>
          <button type="button" class="fmt-item tb-paste-formats" @mousedown.prevent @click="doPasteSpecial('formats')">
            <span class="tb-menu-ico"><Icon name="pasteFormats" :size="16" /></span>
            <span class="flex-1 text-left">只粘贴格式</span>
          </button>
          <button type="button" class="fmt-item tb-paste-transpose" @mousedown.prevent @click="doPasteSpecial('all', { transpose: true })">
            <span class="tb-menu-ico"><Icon name="transpose" :size="16" /></span>
            <span class="flex-1 text-left">转置粘贴</span>
          </button>
          <button type="button" class="fmt-item tb-paste-colw" @mousedown.prevent @click="doPasteSpecial('colWidths')">
            <span class="tb-menu-ico"><Icon name="ruler" :size="16" /></span>
            <span class="flex-1 text-left">粘贴列宽</span>
          </button>
          <button type="button" class="fmt-item tb-paste-link" @mousedown.prevent @click="doPasteSpecial('link')">
            <span class="tb-menu-ico"><Icon name="link" :size="16" /></span>
            <span class="flex-1 text-left">粘贴链接</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <label class="tb-paste-row">
            <span>运算</span>
            <select v-model="pasteOp" class="tb-paste-op" aria-label="粘贴运算">
              <option value="none">无</option>
              <option value="add">加</option>
              <option value="subtract">减</option>
              <option value="multiply">乘</option>
              <option value="divide">除</option>
            </select>
          </label>
          <label class="tb-paste-row">
            <input v-model="pasteSkip" class="tb-paste-skip" type="checkbox" />
            <span>跳过空单元格</span>
          </label>
        </div>
      </div>

      <!-- 剪切 / 复制：和右键菜单、快捷键走同一个入口，聚焦回表格后可直接粘贴 -->
      <button type="button" class="icon-btn tb-cut" title="剪切 (Ctrl+X)" aria-label="剪切" @mousedown.prevent @click="doCut">
        <Icon name="cut" />
      </button>
      <button type="button" class="icon-btn tb-copy" title="复制 (Ctrl+C)" aria-label="复制" @mousedown.prevent @click="doCopy">
        <Icon name="copy" />
      </button>

      <!-- 格式刷：单击用一次，双击锁定 -->
      <button
        type="button"
        class="icon-btn tb-format-painter"
        :class="{ 'icon-btn-on': !!ui.formatPainter }"
        :title="ui.formatPainter ? '取消格式刷 (Esc)' : '格式刷（双击锁定连续使用）'"
        aria-label="格式刷"
        :aria-pressed="!!ui.formatPainter"
        @mousedown.prevent
        @click="doFormatPainter($event)"
      >
        <Icon name="formatPainter" :size="16" view-box="0 0 32 32" />
      </button>
      </div>
    </div>

    <div class="ribbon-group" role="group" aria-label="字体">
      <div class="ribbon-group-body">
      <!-- 字体与字号 -->
      <div class="relative">
        <button
          type="button"
          class="fmt-btn tb-font-btn"
          :class="{ 'is-open': openPanel === 'font' }"
          title="字体与字号"
          aria-label="字体与字号"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'font'"
          @mousedown.prevent
          @click="togglePanel('font')"
        >
          <span class="tb-font-label">
            <span class="truncate max-w-90px">{{ fontLabel }}</span>
            <span class="text-12px text-muted tabular-nums">{{ currentSize }}</span>
          </span>
          <Icon name="chevronDown" :size="14" :stroke="2" />
        </button>
        <div v-if="openPanel === 'font'" class="tb-panel tb-font-panel" role="group" aria-label="字体与字号">
          <div class="tb-font-col" role="listbox" aria-label="字体">
            <button
              type="button"
              class="fmt-item tb-font-item"
              :class="{ 'is-on': currentFont === '' }"
              role="option"
              :aria-selected="currentFont === ''"
              @mousedown.prevent
              @click="pickFont('')"
            >
              <span class="w-16px inline-flex justify-center text-accent"><Icon v-if="currentFont === ''" name="check" :size="15" :stroke="2.2" /></span>
              <span class="flex-1 text-left">默认</span>
            </button>
            <button
              v-for="f in FONT_FAMILIES"
              :key="f"
              type="button"
              class="fmt-item tb-font-item"
              :class="{ 'is-on': currentFont === f }"
              role="option"
              :aria-selected="currentFont === f"
              :style="{ fontFamily: f }"
              @mousedown.prevent
              @click="pickFont(f)"
            >
              <span class="w-16px inline-flex justify-center text-accent"><Icon v-if="currentFont === f" name="check" :size="15" :stroke="2.2" /></span>
              <span class="flex-1 text-left">{{ f }}</span>
            </button>
            <div class="tb-panel-rule" aria-hidden="true"></div>
            <button type="button" class="fmt-item tb-font-item tb-font-default" @mousedown.prevent @click="useAsDefaultFont">
              <span class="flex-1 text-left">设为默认字体</span>
            </button>
            <button type="button" class="fmt-item tb-font-item tb-font-reset" @mousedown.prevent @click="resetDefaultFont">
              <span class="flex-1 text-left">恢复默认字体</span>
            </button>
          </div>
          <div class="tb-font-col tb-font-size-col" role="listbox" aria-label="字号">
            <button
              v-for="n in FONT_SIZES"
              :key="n"
              type="button"
              class="fmt-item tb-font-item tb-font-size"
              :class="{ 'is-on': currentSize === n }"
              role="option"
              :aria-selected="currentSize === n"
              @mousedown.prevent
              @click="pickSize(n)"
            >
              <span class="w-16px inline-flex justify-center text-accent"><Icon v-if="currentSize === n" name="check" :size="15" :stroke="2.2" /></span>
              <span class="flex-1 text-left tabular-nums">{{ n }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- 字形 -->
      <button type="button" class="icon-btn" :class="{ 'icon-btn-on': style.bold }" title="加粗 (Ctrl+B)" aria-label="加粗" :aria-pressed="!!style.bold" @mousedown.prevent @click="toggleBold">
        <Icon name="bold" :stroke="2.2" />
      </button>

      <button type="button" class="icon-btn" :class="{ 'icon-btn-on': style.italic }" title="斜体 (Ctrl+I)" aria-label="斜体" :aria-pressed="!!style.italic" @mousedown.prevent @click="toggleItalic">
        <Icon name="italic" />
      </button>

      <button type="button" class="icon-btn" :class="{ 'icon-btn-on': style.underline }" title="下划线 (Ctrl+U)" aria-label="下划线" :aria-pressed="!!style.underline" @mousedown.prevent @click="toggleUnderline">
        <Icon name="underline" />
      </button>

      <!-- 单元格边框 -->
      <div class="relative">
        <button
          type="button"
          class="fmt-btn tb-border-btn"
          :class="{ 'is-open': openPanel === 'border', 'icon-btn-on': borderPainting }"
          title="单元格边框"
          aria-label="单元格边框"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'border'"
          @mousedown.prevent
          @click="togglePanel('border')"
        >
          <span class="inline-flex items-center gap-5px">
            <Icon name="borders" :size="16" />
            <span>边框</span>
          </span>
          <Icon name="chevronDown" :size="14" :stroke="2" />
        </button>
        <div v-if="openPanel === 'border'" class="tb-panel tb-border-panel" role="group" aria-label="单元格边框">
          <div class="tb-border-row">
            <label class="tb-border-label" for="tb-border-line">线型</label>
            <select id="tb-border-line" v-model="borderLine" class="tb-border-select">
              <option v-for="l in BORDER_LINES" :key="l.id" :value="l.id">{{ l.label }}</option>
            </select>
          </div>
          <div class="tb-border-row">
            <span class="tb-border-label">颜色</span>
            <div class="tb-border-colors">
              <button
                v-for="c in BORDER_COLORS"
                :key="c"
                type="button"
                class="tb-border-color"
                :class="{ 'is-on': borderColor === c }"
                :style="{ background: c }"
                :title="'边框颜色 ' + c"
                :aria-label="'边框颜色 ' + c"
                :aria-pressed="borderColor === c"
                @mousedown.prevent
                @click="borderColor = c"
              ></button>
            </div>
          </div>
          <div class="tb-border-presets" role="group" aria-label="边框预设">
            <button
              v-for="b in BORDER_PRESETS"
              :key="b.mode"
              type="button"
              class="tb-border-icon"
              :class="b.cls"
              :title="b.label"
              :aria-label="b.label"
              @mousedown.prevent
              @click="applyBorder(b.mode)"
            >
              <Icon :name="b.icon" :size="20" />
              <span class="sr-only">{{ b.label }}</span>
            </button>
          </div>
          <div class="tb-border-footer">
            <button type="button" class="fmt-item tb-diag-none" title="清除斜线" @mousedown.prevent @click="applyBorder('diagNone')">
              <span>清除斜线</span>
            </button>
            <button
              type="button"
              class="fmt-item tb-border-paint"
              :class="{ 'is-on': borderPainting }"
              :title="borderPainting ? '绘制边框（进行中，点击退出）' : '绘制边框'"
              :aria-pressed="borderPainting"
              @mousedown.prevent
              @click="toggleBorderPaint"
            >
              <span>{{ borderPainting ? '退出绘制' : '绘制边框' }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- 填充颜色 -->
      <div class="relative">
        <button
          type="button"
          class="icon-btn"
          :class="{ 'is-open': openPanel === 'fill' }"
          title="填充颜色"
          aria-label="填充颜色"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'fill'"
          @mousedown.prevent
          @click="togglePanel('fill')"
        >
          <span class="glyph" aria-hidden="true">
            <span class="glyph-icon"><Icon name="bucket" :size="16" /></span>
            <i class="glyph-bar glyph-bar-outline" :style="{ background: fillColor }"></i>
          </span>
        </button>
        <div v-if="openPanel === 'fill'" class="tb-panel swatch-panel" role="group" aria-label="填充颜色">
          <div class="swatch-grid">
            <button
              v-for="c in FILL_COLORS"
              :key="c"
              type="button"
              class="swatch"
              :style="{ background: c }"
              :title="c"
              :aria-label="'填充颜色 ' + c"
              @mousedown.prevent
              @click="pickColor('fill', c === '#ffffff' ? null : c)"
            >
              <Icon v-if="style.fill === c || (!style.fill && c === '#ffffff')" name="check" :size="13" :stroke="2.4" :style="{ color: c === '#ffffff' ? '#0e5c46' : '#1b2a23' }" />
            </button>
          </div>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="swatch swatch-none" title="无填充" aria-label="无填充" @mousedown.prevent @click="pickColor('fill', null)">
            <span class="swatch-none-glyph" aria-hidden="true"></span>
            <span>无填充</span>
          </button>
        </div>
      </div>

      <!-- 文字颜色 -->
      <div class="relative">
        <button
          type="button"
          class="icon-btn"
          :class="{ 'is-open': openPanel === 'color' }"
          title="文字颜色"
          aria-label="文字颜色"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'color'"
          @mousedown.prevent
          @click="togglePanel('color')"
        >
          <span class="glyph" aria-hidden="true">
            <span class="glyph-a">A</span>
            <i class="glyph-bar" :style="{ background: textColor }"></i>
          </span>
        </button>
        <div v-if="openPanel === 'color'" class="tb-panel swatch-panel" role="group" aria-label="文字颜色">
          <div class="swatch-grid">
            <button
              v-for="c in TEXT_COLORS"
              :key="c"
              type="button"
              class="swatch"
              :style="{ background: c }"
              :title="c"
              :aria-label="'文字颜色 ' + c"
              @mousedown.prevent
              @click="pickColor('color', c === '#1b2a23' ? null : c)"
            >
              <Icon v-if="style.color === c || (!style.color && c === '#1b2a23')" name="check" :size="13" :stroke="2.4" :style="{ color: c === '#ffffff' || c === '#f2b84b' ? '#1b2a23' : '#fff' }" />
            </button>
          </div>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="swatch swatch-none" title="默认颜色" aria-label="默认文字颜色" @mousedown.prevent @click="pickColor('color', null)">
            <span class="swatch-none-glyph" aria-hidden="true"></span>
            <span>默认颜色</span>
          </button>
        </div>
      </div>

      <!-- 更多字体格式：不常用的字体按钮收进菜单（删除线 / 上标 / 下标 / 增大减小字号 / 清除格式） -->
      <div class="relative">
        <button
          type="button"
          class="icon-btn tb-font-more-btn"
          :class="{ 'is-open': openPanel === 'fontMore' }"
          title="更多字体格式：删除线、上标、下标、增大 / 减小字号、清除格式"
          aria-label="更多字体格式"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'fontMore'"
          @mousedown.prevent
          @click="togglePanel('fontMore')"
        >
          <Icon name="more" />
        </button>
        <div v-if="openPanel === 'fontMore'" class="tb-panel tb-font-more-panel" role="group" aria-label="更多字体格式">
          <button
            type="button"
            class="fmt-item tb-strike"
            :class="{ 'is-on': style.strike }"
            title="删除线"
            :aria-pressed="!!style.strike"
            @mousedown.prevent
            @click="doToggleStrike"
          >
            <span class="tb-menu-ico"><Icon :name="style.strike ? 'check' : 'strike'" :size="16" /></span>
            <span class="flex-1 text-left">删除线</span>
          </button>
          <button
            type="button"
            class="fmt-item tb-super"
            :class="{ 'is-on': style.script === 'super' }"
            title="上标"
            :aria-pressed="style.script === 'super'"
            @mousedown.prevent
            @click="doToggleScript('super')"
          >
            <span class="tb-menu-ico"><Icon :name="style.script === 'super' ? 'check' : 'sup'" :size="16" /></span>
            <span class="flex-1 text-left">上标</span>
          </button>
          <button
            type="button"
            class="fmt-item tb-sub"
            :class="{ 'is-on': style.script === 'sub' }"
            title="下标"
            :aria-pressed="style.script === 'sub'"
            @mousedown.prevent
            @click="doToggleScript('sub')"
          >
            <span class="tb-menu-ico"><Icon :name="style.script === 'sub' ? 'check' : 'sub'" :size="16" /></span>
            <span class="flex-1 text-left">下标</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="fmt-item tb-size-up" title="增大字号" @mousedown.prevent @click="doBumpSize(1)">
            <span class="tb-menu-ico"><Icon name="plus" :size="16" /></span>
            <span class="flex-1 text-left">增大字号</span>
          </button>
          <button type="button" class="fmt-item tb-size-down" title="减小字号" @mousedown.prevent @click="doBumpSize(-1)">
            <span class="tb-menu-ico"><Icon name="minus" :size="16" /></span>
            <span class="flex-1 text-left">减小字号</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="fmt-item tb-clear-format" title="清除格式" @mousedown.prevent @click="doClearFormat">
            <span class="tb-menu-ico"><Icon name="eraser" :size="16" /></span>
            <span class="flex-1 text-left">清除格式</span>
          </button>
        </div>
      </div>
      </div>
    </div>

    <div class="ribbon-group" role="group" aria-label="对齐方式">
      <div class="ribbon-group-body">
      <!-- 对齐 -->
      <button type="button" class="icon-btn" :class="{ 'icon-btn-on': align === 'left' }" title="左对齐" aria-label="左对齐" :aria-pressed="align === 'left'" @mousedown.prevent @click="setAlign('left')">
        <Icon name="alignLeft" />
      </button>

      <button type="button" class="icon-btn" :class="{ 'icon-btn-on': align === 'center' }" title="居中" aria-label="居中" :aria-pressed="align === 'center'" @mousedown.prevent @click="setAlign('center')">
        <Icon name="alignCenter" />
      </button>

      <button type="button" class="icon-btn" :class="{ 'icon-btn-on': align === 'right' }" title="右对齐" aria-label="右对齐" :aria-pressed="align === 'right'" @mousedown.prevent @click="setAlign('right')">
        <Icon name="alignRight" />
      </button>

      <!-- 布局：垂直对齐、自动换行、行高 / 列宽、隐藏与取消隐藏 -->
      <div class="relative">
        <button
          type="button"
          class="fmt-btn tb-layout-btn"
          :class="{ 'is-open': openPanel === 'layout' }"
          title="单元格布局"
          aria-label="单元格布局"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'layout'"
          @mousedown.prevent
          @click="togglePanel('layout')"
        >
          <Icon name="sliders" :size="16" />
          <span>布局</span>
          <Icon name="chevronDown" :size="14" :stroke="2" />
        </button>
        <div v-if="openPanel === 'layout'" class="tb-panel tb-layout-panel" role="group" aria-label="单元格布局">
          <div class="tb-layout-align" role="group" aria-label="垂直对齐与换行">
            <button
              type="button"
              class="tb-layout-tool tb-valign-top"
              :class="{ 'is-on': valign === 'top' }"
              :aria-pressed="valign === 'top'"
              title="靠上对齐"
              aria-label="靠上对齐"
              @mousedown.prevent
              @click="setVAlign('top')"
            >
              <Icon name="valignTop" :size="20" />
            </button>
            <button
              type="button"
              class="tb-layout-tool tb-valign-middle"
              :class="{ 'is-on': valign === 'middle' }"
              :aria-pressed="valign === 'middle'"
              title="垂直居中"
              aria-label="垂直居中"
              @mousedown.prevent
              @click="setVAlign('middle')"
            >
              <Icon name="valignMiddle" :size="20" />
            </button>
            <button
              type="button"
              class="tb-layout-tool tb-valign-bottom"
              :class="{ 'is-on': valign === 'bottom' }"
              :aria-pressed="valign === 'bottom'"
              title="靠下对齐"
              aria-label="靠下对齐"
              @mousedown.prevent
              @click="setVAlign('bottom')"
            >
              <Icon name="valignBottom" :size="20" />
            </button>
            <button
              type="button"
              class="tb-layout-tool tb-wrap"
              :class="{ 'is-on': isWrap }"
              :aria-pressed="isWrap"
              title="自动换行"
              aria-label="自动换行"
              @mousedown.prevent
              @click="toggleWrap"
            >
              <Icon name="wrap" :size="20" />
            </button>
          </div>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <div class="tb-layout-input">
            <label for="tb-row-h">行高</label>
            <input id="tb-row-h" v-model="layoutRowH" class="tb-row-h" type="number" min="16" max="400" placeholder="像素" @keydown.enter.prevent="applyRowH" />
            <button type="button" class="tb-layout-apply tb-row-h-apply" @mousedown.prevent @click="applyRowH">应用</button>
          </div>
          <button type="button" class="fmt-item tb-row-autofit" @mousedown.prevent @click="doAutoFitRows">
            <span class="tb-menu-ico"><Icon name="rowAutofit" :size="16" /></span>
            <span class="flex-1 text-left">自动行高</span>
          </button>
          <button type="button" class="fmt-item tb-row-hide" @mousedown.prevent @click="doHideRows">
            <span class="tb-menu-ico"><Icon name="rowHide" :size="16" /></span>
            <span class="flex-1 text-left">隐藏行</span>
          </button>
          <button type="button" class="fmt-item tb-row-unhide" @mousedown.prevent @click="doUnhideRows">
            <span class="tb-menu-ico"><Icon name="rowUnhide" :size="16" /></span>
            <span class="flex-1 text-left">取消隐藏行</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <div class="tb-layout-input">
            <label for="tb-col-w">列宽</label>
            <input id="tb-col-w" v-model="layoutColW" class="tb-col-w" type="number" min="40" max="480" placeholder="像素" @keydown.enter.prevent="applyColW" />
            <button type="button" class="tb-layout-apply tb-col-w-apply" @mousedown.prevent @click="applyColW">应用</button>
          </div>
          <button type="button" class="fmt-item tb-col-autofit" @mousedown.prevent @click="doAutoFitCols">
            <span class="tb-menu-ico"><Icon name="colAutofit" :size="16" /></span>
            <span class="flex-1 text-left">自动列宽</span>
          </button>
          <button type="button" class="fmt-item tb-col-reset" @mousedown.prevent @click="doResetColW">
            <span class="tb-menu-ico"><Icon name="ruler" :size="16" /></span>
            <span class="flex-1 text-left">标准列宽</span>
          </button>
          <button type="button" class="fmt-item tb-col-hide" @mousedown.prevent @click="doHideCols">
            <span class="tb-menu-ico"><Icon name="colHide" :size="16" /></span>
            <span class="flex-1 text-left">隐藏列</span>
          </button>
          <button type="button" class="fmt-item tb-col-unhide" @mousedown.prevent @click="doUnhideCols">
            <span class="tb-menu-ico"><Icon name="colUnhide" :size="16" /></span>
            <span class="flex-1 text-left">取消隐藏列</span>
          </button>
        </div>
      </div>

      <!-- 合并单元格 -->
      <div class="relative">
        <button
          type="button"
          class="icon-btn merge-toggle"
          :class="{ 'is-open': openPanel === 'merge', 'icon-btn-on': inMerged }"
          title="合并单元格"
          aria-label="合并单元格"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'merge'"
          @mousedown.prevent
          @click="togglePanel('merge')"
        >
          <Icon name="merge" />
        </button>
        <div v-if="openPanel === 'merge'" class="tb-panel min-w-200px" role="group" aria-label="合并单元格">
          <button type="button" class="fmt-item merge-center" @mousedown.prevent @click="doMerge(true)">
            <span class="tb-menu-ico"><Icon name="mergeCenter" :size="16" /></span>
            <span class="flex-1 text-left">合并后居中</span>
          </button>
          <button type="button" class="fmt-item merge-cells" @mousedown.prevent @click="doMerge(false)">
            <span class="tb-menu-ico"><Icon name="merge" :size="16" /></span>
            <span class="flex-1 text-left">合并单元格</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="fmt-item merge-none" :disabled="!inMerged" @mousedown.prevent @click="doUnmerge()">
            <span class="tb-menu-ico"><Icon name="unmerge" :size="16" /></span>
            <span class="flex-1 text-left">取消合并单元格</span>
          </button>
        </div>
      </div>
      </div>
    </div>

    <div class="ribbon-group" role="group" aria-label="数字">
      <div class="ribbon-group-body">
      <!-- 数字格式 -->
      <div class="relative">
        <button
          type="button"
          class="fmt-btn"
          :class="{ 'is-open': openPanel === 'fmt' }"
          title="数字格式"
          aria-haspopup="listbox"
          :aria-expanded="openPanel === 'fmt'"
          @mousedown.prevent
          @click="togglePanel('fmt')"
        >
          <Icon name="numberFmt" :size="16" />
          <span>{{ fmtLabel(fmt) }}</span>
          <Icon name="chevronDown" :size="14" :stroke="2" />
        </button>
        <div v-if="openPanel === 'fmt'" class="tb-panel min-w-240px" role="listbox" aria-label="数字格式">
          <div class="tb-fmt-row">
            <button type="button" class="fmt-item tb-dec-dec" title="减少小数位" @mousedown.prevent @click="doStepDecimals(-1)">.0 → .</button>
            <button type="button" class="fmt-item tb-dec-inc" title="增加小数位" @mousedown.prevent @click="doStepDecimals(1)">. → .0</button>
          </div>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button
            v-for="f in FORMATS"
            :key="f.id"
            type="button"
            class="fmt-item"
            :class="{ 'is-on': fmt === f.id }"
            role="option"
            :aria-selected="fmt === f.id"
            @mousedown.prevent
            @click="pickFormat(f.id)"
          >
            <span class="w-16px inline-flex justify-center text-accent"><Icon v-if="fmt === f.id" name="check" :size="15" :stroke="2.2" /></span>
            <span class="flex-1 text-left">{{ f.label }}</span>
            <span v-if="f.sample" class="font-mono text-12px text-ink-3 tabular-nums">{{ f.sample }}</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <div class="tb-fmt-row">
            <input v-model="customFmt" class="tb-custom-fmt flex-1" type="text" placeholder="自定义格式，如 #,##0.00" aria-label="自定义格式代码" @keydown.enter.prevent="applyCustomFmt" />
            <button type="button" class="fmt-item tb-custom-fmt-apply" @mousedown.prevent @click="applyCustomFmt">应用</button>
          </div>
          <div v-if="customFmtError" class="tb-fmt-error">{{ customFmtError }}</div>
        </div>
      </div>
      </div>
    </div>

    <div class="ribbon-group" role="group" aria-label="样式">
      <div class="ribbon-group-body">
      <!-- 条件格式 -->
      <div class="relative">
        <button
          type="button"
          class="icon-btn cf-toggle"
          :class="{ 'is-open': openPanel === 'cf', 'icon-btn-on': cfRules.length > 0 }"
          title="条件格式"
          aria-label="条件格式"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'cf'"
          @mousedown.prevent
          @click="togglePanel('cf')"
        >
          <Icon name="cf" />
        </button>
        <div v-if="openPanel === 'cf'" class="tb-panel cf-panel w-320px max-w-92vw" role="group" aria-label="条件格式">
          <div class="cf-form flex flex-col gap-6px p-8px">
            <div class="flex items-center gap-6px">
              <label class="text-12px text-muted w-52px" for="cf-type">规则</label>
              <select id="cf-type" v-model="cfForm.type" class="cf-type flex-1" @change="onCFTypeChange">
                <option value="cell">单元格值</option>
                <option value="text">文本</option>
                <option value="duplicate">重复值</option>
                <option value="formula">公式</option>
              </select>
            </div>
            <template v-if="cfForm.type === 'cell'">
              <div class="flex items-center gap-6px">
                <label class="text-12px text-muted w-52px" for="cf-op">条件</label>
                <select id="cf-op" v-model="cfForm.op" class="cf-op flex-1">
                  <option v-for="o in cfOpList" :key="o.id" :value="o.id">{{ o.label }}</option>
                </select>
              </div>
              <div class="flex items-center gap-6px">
                <label class="text-12px text-muted w-52px" for="cf-v1">{{ cfIsBetween ? '最小' : '数值' }}</label>
                <input id="cf-v1" v-model="cfForm.v1" class="cf-v1 flex-1" type="text" inputmode="decimal" placeholder="如 10" @keydown.enter.prevent="doAddCF" />
                <template v-if="cfIsBetween">
                  <span class="text-12px text-muted">至</span>
                  <input v-model="cfForm.v2" class="cf-v2 flex-1" type="text" inputmode="decimal" placeholder="如 20" aria-label="最大值" @keydown.enter.prevent="doAddCF" />
                </template>
              </div>
            </template>
            <template v-else-if="cfForm.type === 'text'">
              <div class="flex items-center gap-6px">
                <label class="text-12px text-muted w-52px" for="cf-top">条件</label>
                <select id="cf-top" v-model="cfForm.op" class="cf-op flex-1">
                  <option v-for="o in cfOpList" :key="o.id" :value="o.id">{{ o.label }}</option>
                </select>
              </div>
              <div class="flex items-center gap-6px">
                <label class="text-12px text-muted w-52px" for="cf-text">文本</label>
                <input id="cf-text" v-model="cfForm.text" class="cf-text flex-1" type="text" placeholder="要匹配的文字" @keydown.enter.prevent="doAddCF" />
              </div>
            </template>
            <template v-else-if="cfForm.type === 'formula'">
              <div class="flex items-center gap-6px">
                <label class="text-12px text-muted w-52px" for="cf-formula">公式</label>
                <input id="cf-formula" v-model="cfForm.formula" class="cf-formula flex-1" type="text" placeholder="=A1&gt;10（相对选区左上角）" @keydown.enter.prevent="doAddCF" />
              </div>
            </template>
            <div class="flex items-center gap-6px">
              <span class="text-12px text-muted w-52px">格式</span>
              <button
                v-for="c in CF_FILLS"
                :key="c"
                type="button"
                class="cf-fill w-18px h-18px rounded-4px border border-solid border-black/10"
                :class="{ 'is-on': cfForm.fill === c }"
                :style="{ background: c }"
                :title="'填充 ' + c"
                :aria-label="'填充 ' + c"
                :aria-pressed="cfForm.fill === c"
                @mousedown.prevent
                @click="cfForm.fill = cfForm.fill === c ? '' : c"
              ></button>
              <label class="flex items-center gap-3px text-12px ml-4px">
                <input v-model="cfForm.bold" class="cf-bold" type="checkbox" />加粗
              </label>
            </div>
            <div class="flex items-center gap-6px">
              <label class="text-12px text-muted w-52px" for="cf-color">文字色</label>
              <select id="cf-color" v-model="cfForm.color" class="cf-color flex-1">
                <option value="">默认</option>
                <option value="#b42318">红色</option>
                <option value="#0e5c46">绿色</option>
                <option value="#1d4ed8">蓝色</option>
              </select>
              <label class="flex items-center gap-3px text-12px">
                <input v-model="cfForm.stopIfTrue" class="cf-stop" type="checkbox" />停止如果为真
              </label>
            </div>
            <button type="button" class="fmt-item cf-add justify-center" @mousedown.prevent @click="doAddCF">
              <span class="text-accent font-600">应用到当前选区</span>
            </button>
          </div>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <div class="cf-list max-h-220px overflow-auto">
            <div v-if="!cfRules.length" class="text-12px text-muted px-10px py-6px">当前工作表还没有条件格式规则</div>
            <div v-for="(rule, i) in cfRules" :key="rule.id" class="cf-rule flex items-center gap-4px px-8px py-5px">
              <span class="flex-1 min-w-0 text-12px truncate" :title="cfRangeLabel(rule) + ' ' + describeCF(rule)">{{ cfRangeLabel(rule) }} · {{ describeCF(rule) }}<template v-if="rule.stopIfTrue">（停止）</template></span>
              <button type="button" class="cf-up text-12px px-4px" :disabled="i === 0" title="提高优先级" aria-label="提高优先级" @mousedown.prevent @click="doCFMove(rule.id, -1)">↑</button>
              <button type="button" class="cf-down text-12px px-4px" :disabled="i === cfRules.length - 1" title="降低优先级" aria-label="降低优先级" @mousedown.prevent @click="doCFMove(rule.id, 1)">↓</button>
              <button type="button" class="cf-toggle-stop text-12px px-4px" :class="{ 'text-accent': rule.stopIfTrue }" title="停止如果为真" :aria-pressed="rule.stopIfTrue" @mousedown.prevent @click="doCFStop(rule.id)">停</button>
              <button type="button" class="cf-del text-12px px-4px" title="删除规则" aria-label="删除规则" @mousedown.prevent @click="doCFRemove(rule.id)">×</button>
            </div>
          </div>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="fmt-item cf-clear" :disabled="!cfRules.length" @mousedown.prevent @click="doCFClear">
            <span class="flex-1 text-left">清除本表全部条件格式</span>
          </button>
        </div>
      </div>
      </div>
    </div>

    <div class="ribbon-group" role="group" aria-label="单元格">
      <div class="ribbon-group-body">
      <!-- 插入 / 删除行列（以当前选区为基准） -->
      <div class="relative">
        <button
          type="button"
          class="icon-btn"
          :class="{ 'is-open': openPanel === 'cells' }"
          title="插入或删除行列"
          aria-label="插入或删除行列"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'cells'"
          @mousedown.prevent
          @click="togglePanel('cells')"
        >
          <Icon name="cells" />
        </button>
        <div v-if="openPanel === 'cells'" class="tb-panel min-w-230px" role="group" aria-label="插入或删除行列">
          <button type="button" class="fmt-item" @mousedown.prevent @click="doGridOp('rowsAbove')">
            <span class="w-16px inline-flex justify-center text-accent"><Icon name="rowAbove" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">在上方插入 {{ rowCount }} 行</span>
          </button>
          <button type="button" class="fmt-item" @mousedown.prevent @click="doGridOp('rowsBelow')">
            <span class="w-16px inline-flex justify-center text-accent"><Icon name="rowBelow" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">在下方插入 {{ rowCount }} 行</span>
          </button>
          <button type="button" class="fmt-item fmt-item-danger" @mousedown.prevent @click="doGridOp('rowsDelete')">
            <span class="w-16px inline-flex justify-center text-danger"><Icon name="rowDelete" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">删除 {{ rowCount }} 行</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="fmt-item" @mousedown.prevent @click="doGridOp('colsLeft')">
            <span class="w-16px inline-flex justify-center text-accent"><Icon name="colLeft" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">在左侧插入 {{ colCount }} 列</span>
          </button>
          <button type="button" class="fmt-item" @mousedown.prevent @click="doGridOp('colsRight')">
            <span class="w-16px inline-flex justify-center text-accent"><Icon name="colRight" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">在右侧插入 {{ colCount }} 列</span>
          </button>
          <button type="button" class="fmt-item fmt-item-danger" @mousedown.prevent @click="doGridOp('colsDelete')">
            <span class="w-16px inline-flex justify-center text-danger"><Icon name="colDelete" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">删除 {{ colCount }} 列</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="fmt-item tb-panel-ins-cells" @mousedown.prevent @click="doOpenCellsDialog('insert')">
            <span class="flex-1 text-left">插入单元格…</span>
          </button>
          <button type="button" class="fmt-item fmt-item-danger tb-panel-del-cells" @mousedown.prevent @click="doOpenCellsDialog('delete')">
            <span class="flex-1 text-left">删除单元格…</span>
          </button>
        </div>
      </div>
      </div>
    </div>

    <div class="ribbon-group" role="group" aria-label="编辑">
      <div class="ribbon-group-body">
      <!-- 自动求和：SUM / 平均值 / 计数 / 最大值 / 最小值（Alt+= 直接求和） -->
      <div class="relative">
        <button
          type="button"
          class="icon-btn tb-autosum-btn"
          :class="{ 'is-open': openPanel === 'autosum' }"
          title="自动求和 (Alt+=)"
          aria-label="自动求和"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'autosum'"
          @mousedown.prevent
          @click="togglePanel('autosum')"
        >
          <span class="text-15px font-700 leading-none">Σ</span>
        </button>
        <div v-if="openPanel === 'autosum'" class="tb-panel tb-autosum-panel" role="group" aria-label="自动求和">
          <button type="button" class="fmt-item tb-autosum-sum" @mousedown.prevent @click="doAutoSum('sum')">求和</button>
          <button type="button" class="fmt-item tb-autosum-average" @mousedown.prevent @click="doAutoSum('average')">平均值</button>
          <button type="button" class="fmt-item tb-autosum-count" @mousedown.prevent @click="doAutoSum('count')">计数</button>
          <button type="button" class="fmt-item tb-autosum-max" @mousedown.prevent @click="doAutoSum('max')">最大值</button>
          <button type="button" class="fmt-item tb-autosum-min" @mousedown.prevent @click="doAutoSum('min')">最小值</button>
        </div>
      </div>

      <!-- 排序与筛选 -->
      <div class="relative">
        <button
          type="button"
          class="fmt-btn tb-sort-btn"
          :class="{ 'is-open': openPanel === 'sort', 'icon-btn-on': hasFilter }"
          title="排序与筛选"
          aria-label="排序与筛选"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'sort'"
          @mousedown.prevent
          @click="togglePanel('sort')"
        >
          <Icon name="sortAsc" :size="16" />
          <span>排序筛选</span>
          <Icon name="chevronDown" :size="14" :stroke="2" />
        </button>
        <div v-if="openPanel === 'sort'" class="tb-panel tb-sort-panel min-w-240px" role="group" aria-label="排序与筛选">
          <button type="button" class="fmt-item tb-sort-asc" @mousedown.prevent @click="doSort('asc')">
            <span class="tb-menu-ico"><Icon name="sortAsc" :size="16" /></span>
            <span class="flex-1 text-left">升序排序</span>
          </button>
          <button type="button" class="fmt-item tb-sort-desc" @mousedown.prevent @click="doSort('desc')">
            <span class="tb-menu-ico"><Icon name="sortDesc" :size="16" /></span>
            <span class="flex-1 text-left">降序排序</span>
          </button>
          <button type="button" class="fmt-item tb-sort-custom" @mousedown.prevent @click="doOpenSortDialog">
            <span class="tb-menu-ico"><Icon name="sortDialog" :size="16" /></span>
            <span class="flex-1 text-left">自定义排序…</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="fmt-item tb-auto-filter" :class="{ 'is-on': hasFilter }" @mousedown.prevent @click="doToggleFilter">
            <span class="tb-menu-ico"><Icon :name="hasFilter ? 'filterOff' : 'filter'" :size="16" /></span>
            <span class="flex-1 text-left">{{ hasFilter ? '清除筛选' : '开启自动筛选' }}</span>
            <span class="text-12px text-muted">Ctrl+Shift+L</span>
          </button>
          <button type="button" class="fmt-item tb-adv-filter" @mousedown.prevent @click="doOpenAdvFilter">
            <span class="tb-menu-ico"><Icon name="advFilter" :size="16" /></span>
            <span class="flex-1 text-left">高级筛选…</span>
          </button>
        </div>
      </div>

      <!-- 查找与替换：打开 / 关闭公式栏与网格之间的查找栏 -->
      <button
        type="button"
        class="icon-btn find-toggle"
        :class="{ 'icon-btn-on': find.open }"
        title="查找与替换（Ctrl+F / Ctrl+H）"
        aria-label="查找与替换"
        :aria-pressed="find.open"
        @mousedown.prevent
        @click="onFindClick"
      >
        <Icon name="search" />
      </button>
      </div>
    </div>

    <div class="ribbon-group" role="group" aria-label="数据">
      <div class="ribbon-group-body">
      <button
        type="button"
        class="fmt-btn tb-dv-btn"
        title="数据验证"
        aria-label="数据验证"
        @mousedown.prevent
        @click="doOpenDataValidation"
      ><Icon name="validation" :size="16" /><span>数据验证</span></button>

      <!-- 计算选项：自动 / 手动计算、开始计算（F9）、循环引用迭代计算 -->
      <div class="relative">
        <button
          type="button"
          class="fmt-btn tb-calc-btn"
          :class="{ 'is-open': openPanel === 'calc' }"
          title="计算选项：自动 / 手动计算、开始计算（F9）、迭代计算"
          aria-label="计算选项"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'calc'"
          @mousedown.prevent
          @click="togglePanel('calc')"
        >
          <Icon name="calc" :size="16" />
          <span>计算选项</span>
          <Icon name="chevronDown" :size="14" :stroke="2" />
        </button>
        <div v-if="openPanel === 'calc'" class="tb-panel tb-calc-panel" role="group" aria-label="计算选项">
          <button
            type="button"
            class="fmt-item tb-calc-auto"
            title="自动计算：每次修改单元格后自动重新计算所有公式"
            @mousedown.prevent
            @click="doSetCalcMode('auto')"
          >
            <span class="tb-menu-ico"><Icon v-if="state.calc.mode === 'auto'" name="check" :size="16" /></span>
            <span class="flex-1 text-left">自动计算</span>
          </button>
          <button
            type="button"
            class="fmt-item tb-calc-manual"
            title="手动计算：修改后先保留旧结果，按 F9 或「开始计算」才刷新公式结果"
            @mousedown.prevent
            @click="doSetCalcMode('manual')"
          >
            <span class="tb-menu-ico"><Icon v-if="state.calc.mode === 'manual'" name="check" :size="16" /></span>
            <span class="flex-1 text-left">手动计算</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button
            type="button"
            class="fmt-item tb-recalc-btn"
            title="开始计算（F9）：立即重新计算所有公式，手动计算模式下用它刷新结果"
            @mousedown.prevent
            @click="doRecalc"
          >
            <span class="tb-menu-ico"><Icon name="recalc" :size="16" /></span>
            <span class="flex-1 text-left">开始计算</span>
            <span class="text-12px text-muted">F9</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button
            type="button"
            class="fmt-item tb-calc-iter"
            title="启用迭代计算：循环引用处用上一轮的值继续计算，直到变化不超过最大误差或达到最多迭代次数"
            @mousedown.prevent
            @click="doToggleIterate"
          >
            <span class="tb-menu-ico"><Icon v-if="state.calc.iterate" name="check" :size="16" /></span>
            <span class="flex-1 text-left">启用迭代计算</span>
          </button>
          <div v-if="state.calc.iterate" class="tb-calc-iter-opts">
            <label title="最多迭代次数：迭代计算最多重复的轮数（1–1000），达到后停止并保留当前结果">
              <span>最多迭代次数</span>
              <input
                type="number"
                class="tb-calc-maxiter"
                min="1"
                max="1000"
                step="1"
                :value="state.calc.maxIterations"
                aria-label="最多迭代次数"
                title="最多迭代次数：迭代计算最多重复的轮数（1–1000），达到后停止并保留当前结果"
                @change="doSetCalcLimit('maxIterations', $event.target.value)"
              />
            </label>
            <label title="最大误差：相邻两轮计算结果的变化不超过此值时，认为已收敛并停止迭代">
              <span>最大误差</span>
              <input
                type="number"
                class="tb-calc-maxchange"
                min="0"
                step="0.001"
                :value="state.calc.maxChange"
                aria-label="最大误差"
                title="最大误差：相邻两轮计算结果的变化不超过此值时，认为已收敛并停止迭代"
                @change="doSetCalcLimit('maxChange', $event.target.value)"
              />
            </label>
          </div>
        </div>
      </div>

      <!-- 数据整理：删除重复项 / 分列 / 快速填充 / 序列 / 插入删除单元格 -->
      <div class="relative">
        <button
          type="button"
          class="fmt-btn tb-clean-btn"
          :class="{ 'is-open': openPanel === 'clean' }"
          title="数据整理"
          aria-label="数据整理"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'clean'"
          @mousedown.prevent
          @click="togglePanel('clean')"
        >
          <Icon name="dataClean" :size="16" />
          <span>数据整理</span>
          <Icon name="chevronDown" :size="14" :stroke="2" />
        </button>
        <div v-if="openPanel === 'clean'" class="tb-panel tb-clean-panel min-w-240px" role="group" aria-label="数据整理">
          <button type="button" class="fmt-item tb-dup-btn" @mousedown.prevent @click="doOpenDup">
            <span class="tb-menu-ico"><Icon name="dedupe" :size="16" /></span>
            <span class="flex-1 text-left">删除重复项…</span>
          </button>
          <button type="button" class="fmt-item tb-t2c-btn" @mousedown.prevent @click="doOpenT2C">
            <span class="tb-menu-ico"><Icon name="textToCols" :size="16" /></span>
            <span class="flex-1 text-left">分列…</span>
          </button>
          <button type="button" class="fmt-item tb-flash-btn" @mousedown.prevent @click="doFlashFill">
            <span class="tb-menu-ico"><Icon name="flash" :size="16" /></span>
            <span class="flex-1 text-left">快速填充</span>
            <span class="text-12px text-muted">Ctrl+E</span>
          </button>
          <button type="button" class="fmt-item tb-series-btn" @mousedown.prevent @click="doOpenSeries">
            <span class="tb-menu-ico"><Icon name="series" :size="16" /></span>
            <span class="flex-1 text-left">序列…</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="fmt-item tb-ins-cells-btn" @mousedown.prevent @click="doOpenCellsDialog('insert')">
            <span class="tb-menu-ico"><Icon name="cellsInsert" :size="16" /></span>
            <span class="flex-1 text-left">插入单元格…</span>
          </button>
          <button type="button" class="fmt-item tb-del-cells-btn" @mousedown.prevent @click="doOpenCellsDialog('delete')">
            <span class="tb-menu-ico"><Icon name="cellsDelete" :size="16" /></span>
            <span class="flex-1 text-left">删除单元格…</span>
          </button>
        </div>
      </div>
      </div>
    </div>

    <!-- 公式：收进一个下拉菜单（插入函数 / 名称管理器 / 显示公式 / 追踪 / 逐步求值 / 监视窗口 / 错误检查） -->
    <div class="ribbon-group" role="group" aria-label="公式">
      <div class="ribbon-group-body">
        <div class="relative">
          <button
            type="button"
            class="fmt-btn tb-formula-btn"
            :class="{ 'is-open': openPanel === 'formula' }"
            title="公式：插入函数、名称管理器、显示公式、追踪引用 / 从属 / 错误、逐步求值、监视窗口、错误检查"
            aria-label="公式"
            aria-haspopup="true"
            :aria-expanded="openPanel === 'formula'"
            @mousedown.prevent
            @click="togglePanel('formula')"
          >
            <Icon name="insertFn" :size="16" />
            <span>公式</span>
            <Icon name="chevronDown" :size="14" :stroke="2" />
          </button>
          <div v-if="openPanel === 'formula'" class="tb-panel tb-formula-panel" role="group" aria-label="公式">
            <button
              type="button"
              class="fmt-item tb-fn-btn"
              title="插入函数：按分类或搜索选择函数并填写参数"
              @mousedown.prevent
              @click="doInsertFn"
            >
              <span class="tb-menu-ico"><Icon name="insertFn" :size="16" /></span>
              <span class="flex-1 text-left">插入函数…</span>
            </button>
            <button
              type="button"
              class="fmt-item tb-names-btn"
              title="名称管理器：定义、修改或删除名称，也可从所选内容创建"
              @mousedown.prevent
              @click="doOpenNames"
            >
              <span class="tb-menu-ico"><Icon name="nameManager" :size="16" /></span>
              <span class="flex-1 text-left">名称管理器…</span>
            </button>
            <button
              type="button"
              class="fmt-item tb-showformula-btn"
              :class="{ 'is-on': ui.showFormulas }"
              :aria-pressed="ui.showFormulas"
              title="显示公式（Ctrl+`）：公式格直接显示公式原文"
              @mousedown.prevent
              @click="doToggleShowFormulas"
            >
              <span class="tb-menu-ico"><Icon :name="ui.showFormulas ? 'check' : 'showFormulas'" :size="16" /></span>
              <span class="flex-1 text-left">显示公式</span>
            </button>
            <div class="tb-panel-rule" aria-hidden="true"></div>
            <button
              type="button"
              class="fmt-item tb-trace-prec"
              title="追踪引用单元格：高亮当前公式引用的单元格"
              @mousedown.prevent
              @click="doTrace('prec')"
            >
              <span class="tb-menu-ico"><Icon name="tracePrec" :size="16" /></span>
              <span class="flex-1 text-left">追踪引用单元格</span>
            </button>
            <button
              type="button"
              class="fmt-item tb-trace-dep"
              title="追踪从属单元格：高亮引用当前单元格的公式"
              @mousedown.prevent
              @click="doTrace('dep')"
            >
              <span class="tb-menu-ico"><Icon name="traceDep" :size="16" /></span>
              <span class="flex-1 text-left">追踪从属单元格</span>
            </button>
            <button
              type="button"
              class="fmt-item tb-trace-err"
              title="追踪错误：高亮导致当前错误值的来源单元格"
              @mousedown.prevent
              @click="doTrace('err')"
            >
              <span class="tb-menu-ico"><Icon name="traceErr" :size="16" /></span>
              <span class="flex-1 text-left">追踪错误</span>
            </button>
            <button
              type="button"
              class="fmt-item tb-trace-clear"
              title="移去箭头（清除追踪高亮）"
              @mousedown.prevent
              @click="doTrace('clear')"
            >
              <span class="tb-menu-ico"><Icon name="traceClear" :size="16" /></span>
              <span class="flex-1 text-left">移去箭头</span>
            </button>
            <div class="tb-panel-rule" aria-hidden="true"></div>
            <button
              type="button"
              class="fmt-item tb-eval-btn"
              title="逐步求值：查看公式每一步的计算结果"
              @mousedown.prevent
              @click="doOpenEval"
            >
              <span class="tb-menu-ico"><Icon name="evalStep" :size="16" /></span>
              <span class="flex-1 text-left">逐步求值…</span>
            </button>
            <button
              type="button"
              class="fmt-item tb-watch-btn"
              title="监视窗口：跟踪多个单元格的值和公式"
              @mousedown.prevent
              @click="doOpenWatch"
            >
              <span class="tb-menu-ico"><Icon name="watchWin" :size="16" /></span>
              <span class="flex-1 text-left">监视窗口</span>
            </button>
            <button
              type="button"
              class="fmt-item tb-errcheck-btn"
              title="错误检查：列出公式结果为错误值的单元格"
              @mousedown.prevent
              @click="doOpenErrCheck"
            >
              <span class="tb-menu-ico"><Icon name="errCheck" :size="16" /></span>
              <span class="flex-1 text-left">错误检查…</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="ribbon-group" role="group" aria-label="视图">
      <div class="ribbon-group-body">
      <!-- 冻结窗格：冻结首行 / 首列 / 按活动格 / 取消 -->
      <div class="relative">
        <button
          type="button"
          class="icon-btn freeze-toggle"
          :class="{ 'is-open': openPanel === 'freeze', 'icon-btn-on': hasFreeze }"
          title="冻结窗格"
          aria-label="冻结窗格"
          aria-haspopup="true"
          :aria-expanded="openPanel === 'freeze'"
          @mousedown.prevent
          @click="togglePanel('freeze')"
        >
          <Icon name="freeze" />
        </button>
        <div v-if="openPanel === 'freeze'" class="tb-panel min-w-250px" role="group" aria-label="冻结窗格">
          <button
            type="button"
            class="fmt-item"
            :class="{ 'is-on': frozenRows === 1 && frozenCols === 0 }"
            @mousedown.prevent
            @click="doFreeze('row')"
          >
            <span class="tb-menu-ico"><Icon name="freezeRow" :size="16" /></span>
            <span class="flex-1 text-left">冻结首行</span>
            <span v-if="frozenRows === 1 && frozenCols === 0" class="tb-item-check"><Icon name="check" :size="15" :stroke="2.2" /></span>
          </button>
          <button
            type="button"
            class="fmt-item"
            :class="{ 'is-on': frozenRows === 0 && frozenCols === 1 }"
            @mousedown.prevent
            @click="doFreeze('col')"
          >
            <span class="tb-menu-ico"><Icon name="freezeCol" :size="16" /></span>
            <span class="flex-1 text-left">冻结首列</span>
            <span v-if="frozenRows === 0 && frozenCols === 1" class="tb-item-check"><Icon name="check" :size="15" :stroke="2.2" /></span>
          </button>
          <button
            type="button"
            class="fmt-item"
            :class="{ 'is-on': isFreezeAtAnchor }"
            :disabled="!canFreezeAtAnchor"
            @mousedown.prevent
            @click="doFreeze('at')"
          >
            <span class="tb-menu-ico"><Icon name="freezePane" :size="16" /></span>
            <span class="flex-1 text-left">{{ freezeAtLabel }}</span>
            <span v-if="isFreezeAtAnchor" class="tb-item-check"><Icon name="check" :size="15" :stroke="2.2" /></span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button
            type="button"
            class="fmt-item"
            :disabled="!hasFreeze"
            @mousedown.prevent
            @click="doFreeze('none')"
          >
            <span class="tb-menu-ico"><Icon name="unfreeze" :size="16" /></span>
            <span class="flex-1 text-left">取消冻结窗格</span>
          </button>
        </div>
      </div>
      </div>
    </div>
  </div>
</template>
