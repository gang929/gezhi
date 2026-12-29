<script setup>
// 「序列」对话框：按行 / 按列，等差 / 等比 / 日期（日 / 工作日 / 月 / 年）/ 自动填充，步长值与可选终止值。
// 初始值取选区起始处的连续数值；确定时交给 applySeries（一步撤销）。
import { reactive, ref, computed, watch, nextTick, onMounted } from 'vue';
import {
  ui,
  selBounds,
  applySeries,
  closeSeriesDialog,
  toast,
} from '../stores/workbook.js';
import { keyOf } from '../core/utils.js';
import {
  SERIES_TYPES,
  SERIES_TYPE_LABELS,
  DATE_UNITS,
  DATE_UNIT_LABELS,
  sanitizeSeriesConfig,
} from '../core/dataclean.js';
import { parseDateSerial } from '../core/validation.js';
import { focusGrid } from '../core/bridge.js';

const rootEl = ref(null);

const form = reactive({
  seriesIn: 'cols',
  type: 'linear',
  step: '1',
  stop: '',
  dateUnit: 'day',
});

const isDate = computed(() => form.type === 'date');
const rangeLabel = computed(() => {
  const b = selBounds.value;
  const a = keyOf(b.r1, b.c1);
  const z = keyOf(b.r2, b.c2);
  return a === z ? a : `${a}:${z}`;
});
const stepHint = computed(() => {
  if (form.type === 'growth') return '公比，如 2 表示每格乘 2';
  if (form.type === 'date') return '每次前进的步数，可为负';
  if (form.type === 'auto') return '仅 1 个初始值时使用；有 2 个及以上按差值外推';
  return '相邻两格的差，可为负';
});

function loadForm() {
  const b = selBounds.value;
  form.seriesIn = b.r2 === b.r1 && b.c2 > b.c1 ? 'rows' : 'cols';
  form.type = 'linear';
  form.step = '1';
  form.stop = '';
  form.dateUnit = 'day';
}

function onTypeChange() {
  form.step = form.type === 'growth' ? '2' : '1';
  form.stop = '';
}

watch(
  () => ui.seriesDialog,
  (open) => {
    if (!open) return;
    loadForm();
    nextTick(() => {
      if (rootEl.value) rootEl.value.focus({ preventScroll: true });
    });
  }
);

onMounted(() => {
  if (ui.seriesDialog) loadForm();
});

function onOk() {
  let stop = form.stop;
  if (isDate.value) {
    const raw = String(form.stop ?? '').trim();
    if (raw !== '') {
      const serial = parseDateSerial(raw);
      if (serial === null) {
        toast('终止值不是有效日期，请输入如 2026-12-31');
        return;
      }
      stop = serial;
    } else {
      stop = '';
    }
  } else if (String(form.stop ?? '').trim() === '') {
    stop = '';
  }
  const payload = {
    seriesIn: form.seriesIn,
    type: form.type,
    step: form.step,
    stop,
    dateUnit: form.dateUnit,
  };
  const check = sanitizeSeriesConfig(payload);
  if (!check.ok) {
    toast(check.error);
    return;
  }
  const ok = applySeries(payload);
  if (!ok) return;
  closeSeriesDialog();
  nextTick(() => focusGrid());
}

function onCancel() {
  closeSeriesDialog();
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
  <div v-if="ui.seriesDialog" class="dc-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="dc-dialog sr-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="序列"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <h2 class="dc-title">序列</h2>
      <div class="dv-range">选区：<b class="sr-range-text">{{ rangeLabel }}</b>（起始处连续的数值作为初始值）</div>

      <div class="dv-section">
        <div class="dv-section-title">序列产生在</div>
        <div class="sr-in-row">
          <label class="dv-check">
            <input v-model="form.seriesIn" class="sr-in sr-in-cols" type="radio" value="cols" />
            <span>列（向下填充）</span>
          </label>
          <label class="dv-check">
            <input v-model="form.seriesIn" class="sr-in sr-in-rows" type="radio" value="rows" />
            <span>行（向右填充）</span>
          </label>
        </div>
      </div>

      <label class="dv-row">
        <span class="dv-label">类型</span>
        <select v-model="form.type" class="dv-field sr-type" aria-label="序列类型" @change="onTypeChange">
          <option v-for="t in SERIES_TYPES" :key="t" :value="t">{{ SERIES_TYPE_LABELS[t] }}</option>
        </select>
      </label>

      <label class="dv-row">
        <span class="dv-label sr-step-label">{{ isDate ? '步长值' : form.type === 'growth' ? '公比' : '步长值' }}</span>
        <input v-model="form.step" class="dv-field sr-step" type="text" aria-label="步长值" />
      </label>
      <p class="dc-note sr-step-hint">{{ stepHint }}</p>

      <label v-if="isDate" class="dv-row">
        <span class="dv-label">日期单位</span>
        <select v-model="form.dateUnit" class="dv-field sr-unit" aria-label="日期单位">
          <option v-for="u in DATE_UNITS" :key="u" :value="u">{{ DATE_UNIT_LABELS[u] }}</option>
        </select>
      </label>

      <label class="dv-row">
        <span class="dv-label">终止值</span>
        <input
          v-model="form.stop"
          class="dv-field sr-stop"
          type="text"
          :placeholder="isDate ? '可选，如 2026-12-31' : '可选，达到后停止'"
          aria-label="终止值"
          @keydown.enter.prevent="onOk"
        />
      </label>
      <p class="dc-note">等比序列要求公比不为 0；终止值可留空；超出表格范围或数据验证拒绝的格子会被跳过并提示。</p>

      <footer class="dv-foot">
        <button type="button" class="dv-btn sr-cancel" @click="onCancel">取消</button>
        <button type="button" class="dv-btn dv-ok sr-ok" @click="onOk">确定</button>
      </footer>
    </div>
  </div>
</template>
