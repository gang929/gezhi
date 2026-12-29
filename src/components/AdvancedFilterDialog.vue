<script setup>
// 「高级筛选」对话框：条件区域（首行字段名，下面每行一组 AND 条件、行间 OR）+ 可选「复制到」目标单元格。
// 不填「复制到」时在原数据区域隐藏不匹配的行；填了则把表头与匹配行复制过去（不隐藏原区域）。
import { reactive, ref, computed, watch, nextTick, onMounted } from 'vue';
import {
  ui,
  state,
  closeAdvancedFilterDialog,
  applyAdvancedFilter,
  currentActionRange,
} from '../stores/workbook.js';
import { keyOf } from '../core/utils.js';
import { parseRangeRef } from '../core/sort.js';
import { ROWS, COLS } from '../stores/workbook.js';
import { focusGrid } from '../core/bridge.js';

const rootEl = ref(null);
const form = reactive({ criteriaRange: '', copyTo: '' });

const dataLabel = computed(() => {
  const r = currentActionRange();
  if (!r) return '（未选中数据）';
  return r.r1 === r.r2 && r.c1 === r.c2 ? keyOf(r.r1, r.c1) : `${keyOf(r.r1, r.c1)}:${keyOf(r.r2, r.c2)}`;
});

const currentAdv = computed(() => {
  const f = state.filter;
  return f && f.kind === 'advanced' ? f : null;
});

function loadForm() {
  const f = currentAdv.value;
  form.criteriaRange = f ? `${keyOf(f.cr1, f.cc1)}:${keyOf(f.cr2, f.cc2)}` : '';
  form.copyTo = '';
}

watch(
  () => ui.advFilterDialog,
  (open) => {
    if (!open) return;
    loadForm();
    nextTick(() => {
      if (rootEl.value) rootEl.value.focus({ preventScroll: true });
    });
  }
);

function onOk() {
  const cr = parseRangeRef(form.criteriaRange, ROWS, COLS);
  if (!cr) {
    // 交给 store 统一提示（空 / 非法地址）
    applyAdvancedFilter({ criteriaRange: form.criteriaRange, copyTo: form.copyTo });
    return;
  }
  const ok = applyAdvancedFilter({ criteriaRange: form.criteriaRange, copyTo: form.copyTo });
  if (!ok) return;
  closeAdvancedFilterDialog();
  nextTick(() => focusGrid());
}

function onCancel() {
  closeAdvancedFilterDialog();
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

onMounted(() => {
  if (ui.advFilterDialog) loadForm();
});
</script>

<template>
  <div v-if="ui.advFilterDialog" class="advf-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="advf-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="高级筛选"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <div class="advf-title">高级筛选</div>
      <div class="advf-info">
        <p>数据区域：<b>{{ dataLabel }}</b>（选中含标题的数据区域；单格时自动取所在数据块）</p>
        <p>条件区域首行写字段名（与表头一致），下面每行是一组条件：同一行内各列同时满足（AND），多行之间满足任意一行（OR）。条件前可加 <code>&gt;</code> <code>&gt;=</code> <code>&lt;</code> <code>&lt;=</code> <code>&lt;&gt;</code> <code>=</code>，文本支持 <code>*</code> / <code>?</code> 通配符。</p>
      </div>
      <label class="advf-field">
        <span class="advf-label">条件区域</span>
        <input
          v-model="form.criteriaRange"
          class="advf-criteria"
          type="text"
          placeholder="如 A10:C11（含字段名行）"
          aria-label="条件区域"
          @keydown.enter.prevent="onOk"
        />
      </label>
      <label class="advf-field">
        <span class="advf-label">复制到</span>
        <input
          v-model="form.copyTo"
          class="advf-copy"
          type="text"
          placeholder="可选，如 H1；留空则在原区域筛选"
          aria-label="复制到"
          @keydown.enter.prevent="onOk"
        />
      </label>
      <div class="advf-foot">
        <button type="button" class="advf-cancel" @click="onCancel">取消</button>
        <button type="button" class="advf-ok" @click="onOk">确定</button>
      </div>
    </div>
  </div>
</template>
