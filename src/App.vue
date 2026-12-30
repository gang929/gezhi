<script setup>
// 应用外壳：顶栏 + 工具栏 + 公式栏 + 查找栏 + 网格 + 工作表标签 + 状态栏，外加全局轻提示
import { onMounted, onUnmounted } from 'vue';
import TopBar from './components/TopBar.vue';
import Toolbar from './components/Toolbar.vue';
import FormulaBar from './components/FormulaBar.vue';
import FindBar from './components/FindBar.vue';
import Grid from './components/Grid.vue';
import SheetTabs from './components/SheetTabs.vue';
import StatusBar from './components/StatusBar.vue';
import FormatCellsDialog from './components/FormatCellsDialog.vue';
import SortDialog from './components/SortDialog.vue';
import AdvancedFilterDialog from './components/AdvancedFilterDialog.vue';
import DataValidationDialog from './components/DataValidationDialog.vue';
import RemoveDuplicatesDialog from './components/RemoveDuplicatesDialog.vue';
import TextToColumnsDialog from './components/TextToColumnsDialog.vue';
import SeriesDialog from './components/SeriesDialog.vue';
import NameManagerDialog from './components/NameManagerDialog.vue';
import CellsShiftDialog from './components/CellsShiftDialog.vue';
import InsertFunctionDialog from './components/InsertFunctionDialog.vue';
import EvaluateFormulaDialog from './components/EvaluateFormulaDialog.vue';
import ErrorCheckDialog from './components/ErrorCheckDialog.vue';
import WatchWindowDialog from './components/WatchWindowDialog.vue';
import SheetMoveDialog from './components/SheetMoveDialog.vue';
import SheetUnhideDialog from './components/SheetUnhideDialog.vue';
import FormulaAssist from './components/FormulaAssist.vue';
import {
  ui,
  find,
  openFind,
  closeFind,
  openFormatDialog,
  toggleAutoFilter,
  flashFill,
  recalcNow,
  toggleShowFormulas,
} from './stores/workbook.js';
import { focusGrid, dismissPanels, focusNameBox } from './core/bridge.js';

// 是否是可输入文本的控件：文本类 INPUT、TEXTAREA、contenteditable。
// checkbox / radio / button / file 等不算，焦点在这些控件上时 Ctrl+F / Ctrl+H 仍然归格纸处理。
const NON_TEXT_INPUT_TYPES = ['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'image', 'hidden'];
function isTextEntry(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.includes(type);
  }
  return el.isContentEditable === true;
}

// 全局查找快捷键与“网格 / 空白处”的 Esc（window 冒泡阶段，注册晚于工具栏 / 文件菜单，
// 所以面板打开时先由面板自己的 Esc 处理并 stopImmediatePropagation，不会顺手关掉查找栏）。
function onWindowKeydown(e) {
  const t = e.target;
  const inFind = !!(t && typeof t.closest === 'function' && t.closest('.find-bar'));
  const editingText = isTextEntry(t);
  // 输入法组词中的按键不触发快捷键
  if (e.isComposing || e.keyCode === 229) return;
  // 对话框打开时快捷键交给对话框自己处理（Esc 关闭、按钮操作）
  if (
    ui.formatDialog ||
    ui.sortDialog ||
    ui.advFilterDialog ||
    ui.dvDialog ||
    ui.dupDialog ||
    ui.t2cDialog ||
    ui.seriesDialog ||
    ui.namesDialog ||
    ui.cellsDialog ||
    ui.fnDialog ||
    ui.evalDialog ||
    ui.errCheckDialog ||
    ui.wbConfirm ||
    ui.sheetMoveId ||
    ui.sheetUnhide
  )
    return;

  const rawKey = typeof e.key === 'string' ? e.key : '';
  const key = rawKey.length === 1 ? rawKey.toLowerCase() : rawKey;

  // Ctrl+`：显示 / 隐藏公式（公式格直接显示公式原文；在 Excel 里也是这个键，Ctrl+Shift+~ 同效）
  if ((rawKey === '`' || rawKey === '~') && e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    dismissPanels();
    toggleShowFormulas();
    return;
  }

  // F9：重新计算（手动计算模式下刷新结果；正在单元格 / 公式栏编辑文本时不触发）
  if (key === 'F9' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !editingText) {
    e.preventDefault();
    recalcNow();
    return;
  }

  // Ctrl+1：打开「设置单元格格式」对话框；焦点在行内编辑器 / 公式栏 / 名称框里时同样生效
  if (key === '1' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    dismissPanels();
    openFormatDialog();
    return;
  }

  // 标题框、工作表重命名框、公式栏、行内编辑器、查找栏以外的任意文本控件：不拦截，保持原行为
  if (!inFind && editingText) return;

  // 只在没有按 Alt / Shift 时识别；Ctrl+Shift+F/H、Cmd+Shift+F/H 交给浏览器
  if (!e.altKey && !e.shiftKey) {
    // Ctrl+F / Cmd+F：打开（或切回）查找模式，焦点进入查找内容输入框并全选已有查询词
    if (key === 'f' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      dismissPanels();
      openFind('find', 'query');
      return;
    }
    // Ctrl+H：打开替换模式；不绑定 Cmd+H（macOS 上那是隐藏窗口）
    if (key === 'h' && e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      dismissPanels();
      // 已打开且焦点在查找框：展开替换行并聚焦 / 全选替换框；
      // 已打开且焦点已在替换框：保持焦点并全选替换词（R1）；
      // 其余情况（查找栏关闭，或焦点在网格 / 按钮上）：打开替换模式，焦点进入查找框。
      const inFindInput = find.open && inFind && t && (t.id === 'find-query' || t.id === 'find-replace');
      openFind('replace', inFindInput ? 'replace' : 'query');
      return;
    }
  }

  // Ctrl+Shift+L：开关自动筛选（已选数据区域或活动格所在的连续数据块）
  if (key === 'l' && e.ctrlKey && !e.metaKey && !e.altKey && e.shiftKey) {
    e.preventDefault();
    dismissPanels();
    toggleAutoFilter();
    return;
  }

  // Ctrl+E：快速填充（以活动列已有内容为示例，按左侧列推断后填满空白格）
  if (key === 'e' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !inFind) {
    e.preventDefault();
    dismissPanels();
    flashFill();
    return;
  }

  // Ctrl+G：把焦点送到名称框（定位），输入 B2 或 B2:D7 后回车跳转
  if (key === 'g' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    dismissPanels();
    focusNameBox();
    return;
  }

  // Esc：焦点在网格或页面空白处（不在可编辑控件、不在查找栏内）时关闭查找栏并归还网格焦点。
  // 查找栏内的 Esc 由 FindBar 自己处理并 stopPropagation；行内编辑器 / 公式栏的 Esc 只取消编辑。
  if (key === 'Escape' && find.open && !inFind && !editingText) {
    e.preventDefault();
    closeFind();
    return;
  }
}

onMounted(() => {
  // 子组件先挂载，Grid 已在这里登记好聚焦方法
  focusGrid();
  window.addEventListener('keydown', onWindowKeydown);
});

onUnmounted(() => {
  window.removeEventListener('keydown', onWindowKeydown);
});
</script>

<template>
  <div class="app-shell">
    <TopBar />
    <Toolbar />
    <FormulaBar />
    <FindBar />
    <Grid />
    <SheetTabs />
    <StatusBar />
    <FormatCellsDialog />
    <SortDialog />
    <AdvancedFilterDialog />
    <DataValidationDialog />
    <RemoveDuplicatesDialog />
    <TextToColumnsDialog />
    <SeriesDialog />
    <CellsShiftDialog />
    <NameManagerDialog />
    <InsertFunctionDialog />
    <EvaluateFormulaDialog />
    <ErrorCheckDialog />
    <WatchWindowDialog />
    <SheetMoveDialog />
    <SheetUnhideDialog />
    <FormulaAssist />

    <Transition name="toast">
      <div v-if="ui.toast" class="toast" role="status" aria-live="polite">{{ ui.toast }}</div>
    </Transition>
  </div>
</template>
