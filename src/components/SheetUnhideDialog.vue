<script setup>
// 「取消隐藏」对话框：列出被隐藏的工作表，选中一张后确定，取消隐藏并切换过去。
import { ref, computed, watch, nextTick, onMounted } from 'vue';
import { state, ui, unhideSheet, closeSheetUnhideDialog } from '../stores/workbook.js';
import { focusGrid } from '../core/bridge.js';

const rootEl = ref(null);
const picked = ref('');

const hiddenSheets = computed(() => state.sheets.filter((s) => s.hidden));

function loadForm() {
  picked.value = hiddenSheets.value.length ? hiddenSheets.value[0].id : '';
}

watch(
  () => ui.sheetUnhide,
  (open) => {
    if (!open) return;
    loadForm();
    nextTick(() => {
      if (rootEl.value) rootEl.value.focus({ preventScroll: true });
    });
  }
);

onMounted(() => {
  if (ui.sheetUnhide) loadForm();
});

function onOk() {
  if (!picked.value) return;
  if (!unhideSheet(picked.value)) return;
  onCancel();
}

function onCancel() {
  closeSheetUnhideDialog();
  nextTick(() => focusGrid());
}
function onMaskDown(e) {
  if (e.target === e.currentTarget) onCancel();
}
function onKeydown(e) {
  if (e.key === 'Escape') {
    e.stopPropagation();
    onCancel();
  } else if (e.key === 'Enter' && picked.value) {
    e.preventDefault();
    onOk();
  }
}
</script>

<template>
  <div v-if="ui.sheetUnhide" class="dc-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="dc-dialog su-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="取消隐藏"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <h2 class="dc-title">取消隐藏</h2>
      <div v-if="!hiddenSheets.length" class="dc-note su-empty">当前没有隐藏的工作表。</div>
      <div v-else class="su-list" role="listbox" aria-label="隐藏的工作表">
        <button
          v-for="s in hiddenSheets"
          :key="s.id"
          type="button"
          class="su-item"
          :class="{ 'is-active': picked === s.id }"
          role="option"
          :aria-selected="picked === s.id"
          @click="picked = s.id"
          @dblclick="picked = s.id; onOk()"
        >
          <span class="su-dot" :style="s.color ? { background: s.color } : null" aria-hidden="true"></span>
          <span class="su-name">{{ s.name }}</span>
        </button>
      </div>
      <footer class="dv-foot">
        <button type="button" class="dv-btn su-cancel" @click="onCancel">取消</button>
        <button type="button" class="dv-btn dv-ok su-ok" :disabled="!picked" @click="onOk">确定</button>
      </footer>
    </div>
  </div>
</template>
