<script setup>
// 公式栏：左侧名称框（显示选区地址，输入地址或区域后回车跳转），右侧编辑区显示/编辑活动单元格原文
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import {
  ui,
  activeKey,
  activeCell,
  selBounds,
  ROWS,
  COLS,
  startEditing,
  setDraft,
  commitEditing,
  cancelEditing,
  moveSelection,
  fillSelectionFromActive,
  toast,
  resolveName,
  setActiveSheet,
} from '../stores/workbook.js';
import { keyOf, colIndex, cycleRefAt } from '../core/utils.js';
import { focusGrid, revealCell, nameBoxBridge } from '../core/bridge.js';
import { attachEditor, updateAssist, assistKey, closeAssist } from '../core/assist.js';

// ---------- 名称框 ----------
const nameInput = ref(null);
const nameFocused = ref(false);
const nameDraft = ref(activeKey.value);

const rangeAddr = computed(() => {
  const b = selBounds.value;
  return b.r1 === b.r2 && b.c1 === b.c2 ? keyOf(b.r1, b.c1) : `${keyOf(b.r1, b.c1)}:${keyOf(b.r2, b.c2)}`;
});

watch([rangeAddr, nameFocused], () => {
  if (!nameFocused.value) nameDraft.value = rangeAddr.value;
});

function parseRef(text) {
  const m = /^([A-Za-z]{1,3})([1-9]\d*)$/.exec(text);
  if (!m) return null;
  const c = colIndex(m[1]);
  const r = Number(m[2]) - 1;
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return null;
  return { r, c };
}

function jumpFromNameBox() {
  // 输入的是定义名称：跳到名称指向的区域（必要时切到它所在的工作表）
  const named = resolveName(nameDraft.value);
  if (named) {
    if (ui.editing) cancelEditing();
    setActiveSheet(named.sheetId);
    ui.anchor.r = named.r1;
    ui.anchor.c = named.c1;
    ui.focus.r = named.r2;
    ui.focus.c = named.c2;
    revealCell(named.r1, named.c1);
    return true;
  }
  const text = nameDraft.value.trim().replace(/：/g, ':').replace(/\s+/g, '');
  const parts = text.split(':');
  const from = parts.length <= 2 ? parseRef(parts[0]) : null;
  const to = parts.length === 2 ? parseRef(parts[1]) : from;
  const ok = from && to && parts.length >= 1;
  if (!ok) {
    toast(`无法跳转到 “${nameDraft.value.trim() || '空'}”：请输入如 B2 或 B2:D7 的地址`);
    return false;
  }
  if (ui.editing) cancelEditing();
  ui.anchor.r = from.r;
  ui.anchor.c = from.c;
  ui.focus.r = to.r;
  ui.focus.c = to.c;
  revealCell(Math.min(from.r, to.r), Math.min(from.c, to.c));
  return true;
}

// 供 Ctrl+G（定位）调用：把焦点送到名称框并全选当前地址
function focusNameBoxEl() {
  const el = nameInput.value;
  if (!el) return false;
  if (ui.editing) commitEditing(0);
  el.focus();
  el.select();
  return true;
}

onMounted(() => {
  nameBoxBridge.focus = focusNameBoxEl;
});
onUnmounted(() => {
  if (nameBoxBridge.focus === focusNameBoxEl) nameBoxBridge.focus = null;
});

function onNameFocus(e) {
  nameFocused.value = true;
  nextTick(() => e.target.select());
}
function onNameBlur() {
  nameFocused.value = false;
  nameDraft.value = rangeAddr.value;
}
function onNameKey(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    jumpFromNameBox();
    e.target.blur();
    focusGrid();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    nameDraft.value = rangeAddr.value;
    e.target.blur();
    focusGrid();
  }
}

// ---------- 公式输入 ----------
const formulaInput = ref(null);
const editingHere = computed(() => !!(ui.editing && ui.editing.r === ui.anchor.r && ui.editing.c === ui.anchor.c));
const cellRaw = computed(() => (activeCell.value && activeCell.value.raw) || '');

// 正在本格编辑时显示草稿，否则显示活动单元格原文；失焦时即使别处（表内编辑器）在编辑，也显示原文
const formulaValue = computed(() => {
  if (editingHere.value) return ui.editing.draft;
  return cellRaw.value;
});

function onFormulaInput(e) {
  const v = e.target.value;
  if (editingHere.value) setDraft(v);
  else startEditing(ui.anchor.r, ui.anchor.c, v);
  syncAssist(e.target);
}

// ---------- 公式编辑辅助（补全 / 参数提示 / 括号配对） ----------
function syncAssist(el) {
  if (!el) return;
  const pos = typeof el.selectionStart === 'number' ? el.selectionStart : String(el.value).length;
  attachEditor('bar', el);
  updateAssist(String(el.value), pos, 'bar', el);
}
function onFormulaFocus(e) {
  attachEditor('bar', e.target);
}
function onFormulaKeyup(e) {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Escape') return;
  syncAssist(e.target);
}
function onFormulaClick(e) {
  syncAssist(e.target);
}

function finish(moveR, moveC) {
  closeAssist();
  if (editingHere.value) commitEditing(0);
  if (moveR || moveC) moveSelection(moveR, moveC);
  revealCell(ui.anchor.r, ui.anchor.c);
}

function onFormulaKey(e) {
  if (e.isComposing || e.keyCode === 229) return;
  // 补全列表打开时：上下键选择、Tab / Enter 接受、Esc 收起（由辅助模块处理）
  if (assistKey(e)) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  // F4：切换光标附近引用的绝对 / 相对形式（未在编辑时以原值为草稿进入编辑）
  if (e.key === 'F4' && !e.altKey && !e.ctrlKey && !e.metaKey) {
    const el = e.target;
    const value = String(el.value);
    const pos = typeof el.selectionStart === 'number' ? el.selectionStart : value.length;
    const next = cycleRefAt(value, pos);
    if (!next) return;
    e.preventDefault();
    if (editingHere.value) setDraft(next.text);
    else startEditing(ui.anchor.r, ui.anchor.c, next.text, false);
    nextTick(() => {
      const input = formulaInput.value;
      if (input) input.setSelectionRange(next.end, next.end);
    });
    return;
  }
  // Ctrl+Enter：提交后把活动单元格内容填满整个选区
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    finish(0, 0);
    fillSelectionFromActive();
    revealCell(ui.anchor.r, ui.anchor.c);
    e.target.blur();
    focusGrid();
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    finish(e.shiftKey ? -1 : 1, 0);
    e.target.blur();
    focusGrid();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeAssist();
    cancelEditing();
    e.target.blur();
    focusGrid();
  } else if (e.key === 'Tab') {
    e.preventDefault();
    finish(0, e.shiftKey ? -1 : 1);
    e.target.blur();
    focusGrid();
  }
}

// 离开公式栏（点了别处）时把正在编辑的内容提交掉，和常见表格软件一致
function onFormulaBlur() {
  closeAssist();
  if (editingHere.value) commitEditing(0);
}

// 点击 fx：把光标送到公式栏编辑区并保持在编辑状态（与直接点进输入框等效）。
// 如果此时表格内的行内编辑器正在编辑当前格，聚焦公式栏会让它失焦并提交草稿，
// 所以要在聚焦之后重新以「当前格原文」开始一次编辑，光标落在末尾。
function onFxClick() {
  const input = formulaInput.value;
  if (input) input.focus({ preventScroll: true });
  if (!editingHere.value) startEditing(ui.anchor.r, ui.anchor.c, undefined, false);
  nextTick(() => {
    const el = formulaInput.value;
    if (el) el.setSelectionRange(el.value.length, el.value.length);
  });
}
</script>

<template>
  <div class="formula-bar">
    <input
      ref="nameInput"
      v-model="nameDraft"
      class="name-box"
      title="名称框：输入单元格地址或区域后按回车跳转，如 B2 或 B2:D7"
      aria-label="名称框"
      spellcheck="false"
      autocomplete="off"
      autocapitalize="off"
      @focus="onNameFocus"
      @blur="onNameBlur"
      @keydown="onNameKey"
    />
    <button
      type="button"
      class="fx-mark"
      title="在公式栏编辑当前单元格"
      aria-label="在公式栏编辑当前单元格"
      @mousedown.prevent
      @click="onFxClick"
    >
      <i>fx</i>
    </button>
    <input
      ref="formulaInput"
      class="formula-input"
      :value="formulaValue"
      placeholder="在此输入内容或公式，以 = 开头，如 =SUM(B2:B6)"
      aria-label="公式输入栏"
      spellcheck="false"
      autocomplete="off"
      autocapitalize="off"
      @input="onFormulaInput"
      @keydown="onFormulaKey"
      @keyup="onFormulaKeyup"
      @click="onFormulaClick"
      @focus="onFormulaFocus"
      @blur="onFormulaBlur"
    />
  </div>
</template>
