<script setup>
// 「逐步求值」对话框：把当前单元格的公式按运算顺序一步步算出中间结果，
// 可单步、全部步进、重新开始（只读，不改动单元格内容）。
import { ref, computed, watch } from 'vue';
import { ui, closeEvalDialog, getEvalSteps } from '../stores/workbook.js';
import { keyOf } from '../core/utils.js';
import { focusGrid } from '../core/bridge.js';

const idx = ref(0);
const steps = computed(() => (ui.evalDialog ? getEvalSteps() : []));
const maxIdx = computed(() => Math.max(0, steps.value.length - 1));
const curIdx = computed(() => Math.min(idx.value, maxIdx.value));
const cur = computed(() => steps.value[curIdx.value] || null);
const history = computed(() => steps.value.slice(0, curIdx.value + 1));
const targetAddr = computed(() => (ui.evalTarget ? keyOf(ui.evalTarget.r, ui.evalTarget.c) : ''));
const atEnd = computed(() => curIdx.value >= maxIdx.value);

watch(
  () => ui.evalDialog,
  (open) => {
    if (open) idx.value = 0;
  }
);

function stepNext() {
  if (idx.value < maxIdx.value) idx.value++;
}
function stepAll() {
  idx.value = maxIdx.value;
}
function restart() {
  idx.value = 0;
}
function onClose() {
  closeEvalDialog();
  focusGrid();
}
function onKeydown(e) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    onClose();
    return;
  }
  e.stopPropagation();
}
function onMaskDown(e) {
  if (e.target === e.currentTarget) onClose();
}
</script>

<template>
  <div v-if="ui.evalDialog" class="dc-mask" @pointerdown="onMaskDown">
    <div class="dc-dialog ev-dialog" role="dialog" aria-modal="true" aria-label="逐步求值" tabindex="-1" @keydown="onKeydown">
      <h2 class="dc-title">逐步求值</h2>
      <div class="ev-target">
        <span class="ev-target-tag">单元格</span>
        <span class="ev-addr">{{ targetAddr }}</span>
        <span class="ev-pos">{{ curIdx + 1 }} / {{ steps.length }} 步</span>
      </div>

      <template v-if="steps.length && cur">
        <div class="ev-current">
          <div class="ev-label">当前公式</div>
          <code class="ev-formula">{{ cur.formula }}</code>
        </div>
        <div class="ev-step-result">
          <span class="ev-label">本步计算</span>
          <code class="ev-expr">{{ cur.expr }}</code>
          <span class="ev-eq">→</span>
          <code class="ev-val" :class="{ 'is-err': String(cur.value).startsWith('#') }">{{ cur.value }}</code>
        </div>

        <div class="ev-history" aria-label="求值过程">
          <div v-for="(s, i) in history" :key="i" class="ev-row" :class="{ 'is-cur': i === curIdx }">
            <span class="ev-row-no">{{ i + 1 }}</span>
            <code class="ev-row-expr">{{ s.expr }}</code>
            <span class="ev-eq">=</span>
            <code class="ev-row-val">{{ s.value }}</code>
          </div>
        </div>
      </template>
      <div v-else class="ev-empty">当前单元格的公式无法解析，或者不是公式。</div>

      <div class="dc-footer ev-footer">
        <button type="button" class="fmt-btn ev-restart" :disabled="curIdx === 0" @click="restart">重新开始</button>
        <button type="button" class="fmt-btn ev-step" :disabled="atEnd" @click="stepNext">单步求值</button>
        <button type="button" class="fmt-btn ev-all" :disabled="atEnd" @click="stepAll">全部步进</button>
        <button type="button" class="fmt-btn ev-close" @click="onClose">关闭</button>
      </div>
    </div>
  </div>
</template>
