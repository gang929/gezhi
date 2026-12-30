<script setup>
// 「移动或复制工作表」对话框：把目标工作表移到某个工作表之前 / 末尾，或在其位置建立副本（副本自动命名并切换过去）。
import { reactive, ref, computed, watch, nextTick, onMounted } from 'vue';
import {
  state,
  ui,
  MAX_SHEETS,
  moveSheet,
  copySheet,
  closeSheetMoveDialog,
  toast,
} from '../stores/workbook.js';
import { focusGrid } from '../core/bridge.js';

const rootEl = ref(null);
const form = reactive({ before: '__end__', copy: false });

const source = computed(() => state.sheets.find((s) => s.id === ui.sheetMoveId) || null);
const others = computed(() => state.sheets.filter((s) => s.id !== ui.sheetMoveId));

function loadForm() {
  form.copy = false;
  // 默认放到原表后面一张之前；原表已是最后一张时默认「移至末尾」
  const idx = state.sheets.findIndex((s) => s.id === ui.sheetMoveId);
  const next = idx >= 0 ? state.sheets[idx + 1] : null;
  form.before = next ? next.id : '__end__';
}

watch(
  () => ui.sheetMoveId,
  (id) => {
    if (!id) return;
    loadForm();
    nextTick(() => {
      if (rootEl.value) rootEl.value.focus({ preventScroll: true });
    });
  }
);

onMounted(() => {
  if (ui.sheetMoveId) loadForm();
});

function onOk() {
  const s = source.value;
  if (!s) {
    onCancel();
    return;
  }
  const rest = others.value;
  const at = form.before === '__end__' ? rest.length : Math.max(0, rest.findIndex((x) => x.id === form.before));
  const target = at < 0 ? rest.length : at;
  if (form.copy) {
    if (state.sheets.length >= MAX_SHEETS) {
      toast(`最多 ${MAX_SHEETS} 张工作表`);
      return;
    }
    const made = copySheet(s.id, { index: target });
    if (!made) return;
  } else {
    if (!moveSheet(s.id, target)) {
      closeSheetMoveDialog();
      nextTick(() => focusGrid());
      return;
    }
  }
  closeSheetMoveDialog();
  nextTick(() => focusGrid());
}

function onCancel() {
  closeSheetMoveDialog();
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
  <div v-if="ui.sheetMoveId && source" class="dc-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="dc-dialog sm-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="移动或复制工作表"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <h2 class="dc-title">移动或复制工作表</h2>
      <div class="dv-range">工作表：<b class="sm-name">{{ source.name }}</b></div>

      <label class="dv-row">
        <span class="dv-label">将选定工作表移至</span>
        <select v-model="form.before" class="dv-field sm-before" aria-label="移动位置">
          <option value="__end__">移至末尾</option>
          <option v-for="s in others" :key="s.id" :value="s.id">在「{{ s.name }}」之前</option>
        </select>
      </label>

      <label class="dv-check sm-copy-label">
        <input v-model="form.copy" class="sm-copy" type="checkbox" />
        <span>建立副本（副本名称后加「 (2)」并切换过去）</span>
      </label>
      <p class="dc-note sm-hint">{{ form.copy ? '复制包含数据、格式、冻结、条件格式与数据验证。' : '只调整本机工作簿里的工作表顺序，公式引用不变。' }}</p>

      <footer class="dv-foot">
        <button type="button" class="dv-btn sm-cancel" @click="onCancel">取消</button>
        <button type="button" class="dv-btn dv-ok sm-ok" @click="onOk">确定</button>
      </footer>
    </div>
  </div>
</template>
