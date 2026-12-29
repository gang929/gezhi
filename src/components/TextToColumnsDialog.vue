<script setup>
// 「分列」对话框：分隔符（Tab / 分号 / 逗号 / 空格 / 其他）或固定宽度（每段结束位置），带前几行预览。
// 确定时交给 textToColumns（一步撤销）；取消 / Esc / 点遮罩关闭且不改动。
import { reactive, ref, computed, watch, nextTick, onMounted } from 'vue';
import {
  ui,
  t2cTargetRange,
  displayText,
  textToColumns,
  closeTextToColumnsDialog,
} from '../stores/workbook.js';
import { keyOf } from '../core/utils.js';
import {
  T2C_DELIM_LABELS,
  parseT2CConfig,
  previewT2C,
} from '../core/dataclean.js';
import { focusGrid } from '../core/bridge.js';

const rootEl = ref(null);

const form = reactive({
  mode: 'delimiter',
  delimiters: { tab: true, semicolon: false, comma: false, space: false, other: false },
  other: '',
  widths: '',
});

const range = computed(() => t2cTargetRange());
const rangeLabel = computed(() => {
  const b = range.value;
  const a = keyOf(b.r1, b.c1);
  const z = keyOf(b.r2, b.c2);
  return a === z ? a : `${a}:${z}`;
});
const isFixed = computed(() => form.mode === 'fixed');

const texts = computed(() => {
  const b = range.value;
  const out = [];
  for (let r = b.r1; r <= b.r2; r++) out.push(displayText(keyOf(r, b.c1)));
  return out;
});

const parsed = computed(() =>
  parseT2CConfig({
    mode: form.mode,
    delimiters: { ...form.delimiters },
    other: form.other,
    widths: form.widths,
  })
);
const preview = computed(() => (parsed.value.ok ? previewT2C(texts.value, parsed.value.config, 4) : []));

function loadForm() {
  form.mode = 'delimiter';
  form.delimiters = { tab: true, semicolon: false, comma: false, space: false, other: false };
  form.other = '';
  form.widths = '';
}

watch(
  () => ui.t2cDialog,
  (open) => {
    if (!open) return;
    loadForm();
    nextTick(() => {
      if (rootEl.value) rootEl.value.focus({ preventScroll: true });
    });
  }
);

onMounted(() => {
  if (ui.t2cDialog) loadForm();
});

function onOk() {
  const ok = textToColumns({
    mode: form.mode,
    delimiters: { ...form.delimiters },
    other: form.other,
    widths: form.widths,
  });
  if (!ok) return;
  closeTextToColumnsDialog();
  nextTick(() => focusGrid());
}

function onCancel() {
  closeTextToColumnsDialog();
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
  <div v-if="ui.t2cDialog" class="dc-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="dc-dialog t2c-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="分列"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <h2 class="dc-title">分列</h2>
      <div class="dv-range">源数据：<b class="t2c-range-text">{{ rangeLabel }}</b>（按显示文本拆分，结果写入右侧列）</div>

      <div class="dv-section">
        <div class="dv-section-title">拆分方式</div>
        <label class="dv-check">
          <input v-model="form.mode" class="t2c-mode t2c-mode-delim" type="radio" value="delimiter" />
          <span>分隔符号</span>
        </label>
        <div v-if="!isFixed" class="t2c-delims" role="group" aria-label="分隔符">
          <label v-for="d in ['tab', 'semicolon', 'comma', 'space', 'other']" :key="d" class="dv-check t2c-delim-check">
            <input
              v-model="form.delimiters[d]"
              class="t2c-delim"
              type="checkbox"
              :class="`t2c-delim-${d}`"
              :data-d="d"
            />
            <span>{{ T2C_DELIM_LABELS[d] }}</span>
            <input
              v-if="d === 'other'"
              v-model="form.other"
              class="dv-field t2c-other"
              type="text"
              maxlength="20"
              placeholder="如 | 或 、"
              aria-label="其他分隔符"
            />
          </label>
        </div>
        <label class="dv-check">
          <input v-model="form.mode" class="t2c-mode t2c-mode-fixed" type="radio" value="fixed" />
          <span>固定宽度</span>
        </label>
        <label v-if="isFixed" class="dv-row">
          <span class="dv-label">列宽位置</span>
          <input
            v-model="form.widths"
            class="dv-field t2c-widths"
            type="text"
            placeholder="每段结束的字符位置，如 3,7"
            aria-label="固定宽度位置"
          />
        </label>
        <p v-if="!isFixed" class="dc-note">连续的分隔符会留出空列；连续空格视为一个分隔符。</p>
        <p v-else class="dc-note">按字符计数，从第 1 个字符起依次写到这些位置为止，如 3,7 拆成 1..3、4..7、8 起三段。</p>
      </div>

      <div class="dv-section">
        <div class="dv-section-title">预览（前 4 行）</div>
        <p v-if="!parsed.ok" class="dc-error t2c-error">{{ parsed.error }}</p>
        <p v-else-if="!preview.length" class="dc-note t2c-no-data">没有可分列的数据</p>
        <div v-else class="t2c-preview">
          <div v-for="(row, i) in preview" :key="i" class="t2c-prev-row">
            <span class="t2c-prev-src">{{ row.text }}</span>
            <span class="t2c-prev-arrow" aria-hidden="true">→</span>
            <span class="t2c-prev-parts">
              <span v-for="(p, j) in row.parts" :key="j" class="t2c-part">{{ p === '' ? '（空）' : p }}</span>
            </span>
          </div>
        </div>
      </div>

      <footer class="dv-foot">
        <button type="button" class="dv-btn t2c-cancel" @click="onCancel">取消</button>
        <button type="button" class="dv-btn dv-ok t2c-ok" @click="onOk">确定</button>
      </footer>
    </div>
  </div>
</template>
