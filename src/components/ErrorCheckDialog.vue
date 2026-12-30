<script setup>
// 「错误检查」对话框：开关错误检查规则，列出当前工作表中公式结果为错误值的单元格，点一条跳到该格。
import { ref, computed, watch, nextTick } from 'vue';
import { ui, errorIssues, closeErrCheckDialog, gotoIssue, setErrorRule } from '../stores/workbook.js';
import { focusGrid } from '../core/bridge.js';

const rootEl = ref(null);
const ruleErrors = computed(() => !!ui.errorRules.errors);

function toggleRule(e) {
  setErrorRule('errors', !!e.target.checked);
}
function onClose() {
  closeErrCheckDialog();
  focusGrid();
}
function onRow(key) {
  gotoIssue(key);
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

watch(
  () => ui.errCheckDialog,
  (open) => {
    if (!open) return;
    nextTick(() => {
      if (rootEl.value) rootEl.value.focus();
    });
  }
);
</script>

<template>
  <div v-if="ui.errCheckDialog" class="dc-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="dc-dialog ec-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="错误检查"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <h2 class="dc-title">错误检查</h2>
      <p class="dc-note">规则开启后，当前工作表中结果为错误值的公式格右上角会显示绿色小三角。点下面的条目可跳到对应单元格。</p>

      <label class="ec-rule">
        <input class="ec-rule-errors" type="checkbox" :checked="ruleErrors" @change="toggleRule" />
        <span>公式结果为错误值（#DIV/0!、#VALUE!、#REF!、#NAME?、#CIRC! 等）</span>
      </label>

      <template v-if="ruleErrors">
        <div class="ec-summary">
          {{ errorIssues.length ? `当前工作表发现 ${errorIssues.length} 处错误` : '当前工作表没有错误值' }}
        </div>
        <div v-if="errorIssues.length" class="ec-list" role="list">
          <button v-for="it in errorIssues" :key="it.key" type="button" class="ec-row" role="listitem" :title="'跳到 ' + it.key" @click="onRow(it.key)">
            <span class="ec-addr">{{ it.key }}</span>
            <span class="ec-err">{{ it.error }}</span>
            <code class="ec-formula">{{ it.raw }}</code>
          </button>
        </div>
      </template>
      <div v-else class="ec-empty">错误检查已关闭，公式错误不会再标记，也不会在此列出。</div>

      <div class="dc-footer">
        <button type="button" class="fmt-btn ec-close" @click="onClose">关闭</button>
      </div>
    </div>
  </div>
</template>
