<script setup>
// 「删除重复项」对话框：选择比较列与是否包含标题；确定时交给 removeDuplicates（一步撤销）。
// 取消 / Esc / 点遮罩关闭且不改动。
import { reactive, ref, computed, watch, nextTick, onMounted } from 'vue';
import {
  ui,
  state,
  results,
  currentActionRange as actionRange,
  detectHeader,
  removeDuplicates,
  closeRemoveDuplicatesDialog,
  toast,
} from '../stores/workbook.js';
import { keyOf, colName, displayOf } from '../core/utils.js';
import { focusGrid } from '../core/bridge.js';

const rootEl = ref(null);

const form = reactive({
  r1: 0,
  c1: 0,
  r2: 0,
  c2: 0,
  hasHeader: false,
  picked: {},
});

const dataRange = computed(() => actionRange());

const rangeLabel = computed(() => {
  const a = keyOf(form.r1, form.c1);
  const b = keyOf(form.r2, form.c2);
  return a === b ? a : `${a}:${b}`;
});

const columns = computed(() => {
  const out = [];
  for (let c = form.c1; c <= form.c2; c++) {
    let label = colName(c);
    if (form.hasHeader) {
      const text = headerText(form.r1, c);
      if (text) label = `${colName(c)}（${text}）`;
    }
    out.push({ c, label });
  }
  return out;
});

function headerText(r, c) {
  const key = keyOf(r, c);
  const cell = state.cells[key];
  const fmt = cell && cell.style ? cell.style.fmt : undefined;
  return displayOf(results.value[key], fmt).text.trim();
}

const rowCount = computed(() => {
  const n = form.r2 - form.r1 + 1;
  if (form.hasHeader) return Math.max(0, n - 1);
  return Math.max(0, n);
});

function loadForm() {
  const b = dataRange.value || { r1: 0, c1: 0, r2: 0, c2: 0 };
  const header = detectHeader(b, false);
  form.r1 = b.r1;
  form.c1 = b.c1;
  form.r2 = b.r2;
  form.c2 = b.c2;
  form.hasHeader = header;
  const picked = {};
  for (let c = b.c1; c <= b.c2; c++) picked[c] = true;
  form.picked = picked;
}

watch(
  () => ui.dupDialog,
  (open) => {
    if (!open) return;
    loadForm();
    nextTick(() => {
      if (rootEl.value) rootEl.value.focus({ preventScroll: true });
    });
  }
);

onMounted(() => {
  if (ui.dupDialog) loadForm();
});

function onOk() {
  const cols = columns.value.filter((x) => form.picked[x.c]).map((x) => x.c);
  if (!cols.length) {
    toast('请至少勾选一列作为比较依据');
    return;
  }
  const ok = removeDuplicates({
    range: { r1: form.r1, c1: form.c1, r2: form.r2, c2: form.c2 },
    columns: cols,
    hasHeader: form.hasHeader,
  });
  if (!ok) return;
  closeRemoveDuplicatesDialog();
  nextTick(() => focusGrid());
}

function onCancel() {
  closeRemoveDuplicatesDialog();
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
  <div v-if="ui.dupDialog" class="dc-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="dc-dialog rd-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="删除重复项"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <h2 class="dc-title">删除重复项</h2>
      <div class="dv-range">数据区域：<b class="rd-range-text">{{ rangeLabel }}</b>（共 {{ rowCount }} 行数据）</div>
      <div class="dv-section">
        <div class="dv-section-title">要比较的列（勾选的列完全相同即视为重复，保留第一条）</div>
        <div class="rd-cols" role="group" aria-label="比较列">
          <label v-for="col in columns" :key="col.c" class="dv-check rd-col">
            <input
              v-model="form.picked[col.c]"
              class="rd-col-check"
              type="checkbox"
              :data-c="col.c"
            />
            <span>{{ col.label }}</span>
          </label>
        </div>
      </div>
      <label class="dv-check">
        <input v-model="form.hasHeader" class="rd-header" type="checkbox" />
        <span>数据包含标题</span>
      </label>
      <p class="dc-note">比较时忽略首尾空格与英文大小写；保留的行连同样式一起上移，其余行清空。</p>
      <footer class="dv-foot">
        <button type="button" class="dv-btn rd-cancel" @click="onCancel">取消</button>
        <button type="button" class="dv-btn dv-ok rd-ok" @click="onOk">确定</button>
      </footer>
    </div>
  </div>
</template>
