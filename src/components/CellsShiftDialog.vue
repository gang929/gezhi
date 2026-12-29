<script setup>
// 「插入单元格 / 删除单元格」对话框：按选区选择移动方向或整行 / 整列操作。
// 插入：活动单元格右移 / 下移 / 整行 / 整列；删除：右侧单元格左移 / 下方单元格上移 / 整行 / 整列。
import { reactive, ref, computed, watch, nextTick, onMounted } from 'vue';
import {
  ui,
  selBounds,
  insertCells,
  deleteCells,
  insertRows,
  deleteRows,
  insertCols,
  deleteCols,
  closeCellsDialog,
} from '../stores/workbook.js';
import { keyOf } from '../core/utils.js';
import { focusGrid } from '../core/bridge.js';

const rootEl = ref(null);
const form = reactive({ choice: 'right' });

const isInsert = computed(() => ui.cellsDialog === 'insert');
const title = computed(() => (isInsert.value ? '插入单元格' : '删除单元格'));

const rangeLabel = computed(() => {
  const b = selBounds.value;
  const a = keyOf(b.r1, b.c1);
  const z = keyOf(b.r2, b.c2);
  return a === z ? a : `${a}:${z}`;
});

const options = computed(() => {
  const b = selBounds.value;
  const h = b.r2 - b.r1 + 1;
  const w = b.c2 - b.c1 + 1;
  if (isInsert.value) {
    return [
      { value: 'right', label: '活动单元格右移' },
      { value: 'down', label: '活动单元格下移' },
      { value: 'row', label: `整行（在上方插入 ${h} 行）` },
      { value: 'col', label: `整列（在左侧插入 ${w} 列）` },
    ];
  }
  return [
    { value: 'left', label: '右侧单元格左移' },
    { value: 'up', label: '下方单元格上移' },
    { value: 'row', label: `整行（删除 ${h} 行）` },
    { value: 'col', label: `整列（删除 ${w} 列）` },
  ];
});

function loadForm() {
  form.choice = isInsert.value ? 'right' : 'left';
}

watch(
  () => ui.cellsDialog,
  (mode) => {
    if (!mode) return;
    loadForm();
    nextTick(() => {
      if (rootEl.value) rootEl.value.focus({ preventScroll: true });
    });
  }
);

onMounted(() => {
  if (ui.cellsDialog) loadForm();
});

function onOk() {
  const b = selBounds.value;
  const h = b.r2 - b.r1 + 1;
  const w = b.c2 - b.c1 + 1;
  let ok = false;
  if (isInsert.value) {
    if (form.choice === 'right' || form.choice === 'down') ok = insertCells(form.choice);
    else if (form.choice === 'row') ok = insertRows(b.r1, h);
    else if (form.choice === 'col') ok = insertCols(b.c1, w);
  } else if (form.choice === 'left' || form.choice === 'up') {
    ok = deleteCells(form.choice);
  } else if (form.choice === 'row') ok = deleteRows(b.r1, h);
  else if (form.choice === 'col') ok = deleteCols(b.c1, w);
  if (!ok) return;
  closeCellsDialog();
  nextTick(() => focusGrid());
}

function onCancel() {
  closeCellsDialog();
  nextTick(() => focusGrid());
}
function onMaskDown(e) {
  if (e.target === e.currentTarget) onCancel();
}
function onKeydown(e) {
  if (e.key === 'Escape') {
    e.stopPropagation();
    onCancel();
  }
}
</script>

<template>
  <div v-if="ui.cellsDialog" class="dc-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="dc-dialog cs-dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <h2 class="dc-title">{{ title }}</h2>
      <div class="dv-range">选区：<b class="cs-range-text">{{ rangeLabel }}</b></div>
      <div class="dv-section">
        <div class="dv-section-title">{{ isInsert ? '插入方式' : '删除后的移动方向' }}</div>
        <label v-for="o in options" :key="o.value" class="dv-check cs-option" :class="`cs-opt-${o.value}`">
          <input v-model="form.choice" class="cs-choice" type="radio" :value="o.value" />
          <span>{{ o.label }}</span>
        </label>
      </div>
      <p class="dc-note">只移动单元格内容与样式（公式不重写）；选区所在行或列包含合并单元格时会被拒绝。</p>
      <footer class="dv-foot">
        <button type="button" class="dv-btn cs-cancel" @click="onCancel">取消</button>
        <button type="button" class="dv-btn dv-ok cs-ok" @click="onOk">确定</button>
      </footer>
    </div>
  </div>
</template>
