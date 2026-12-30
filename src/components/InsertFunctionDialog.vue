<script setup>
// 「插入函数」对话框：按分类或搜索挑一个内置函数，填好参数后写入活动单元格（=函数名(参数)），可撤销。
import { ref, computed, watch, nextTick } from 'vue';
import { ui, closeFnDialog, insertFunctionFormula } from '../stores/workbook.js';
import { ALL_FUNCTIONS, CATEGORIES, metaOf, canonicalFunction } from '../core/functionMeta.js';
import { COMMON_FUNCTIONS } from '../core/formulaAssist.js';
import { focusGrid } from '../core/bridge.js';

const cat = ref('全部');
const query = ref('');
const selected = ref('SUM');
const argsText = ref('');
const searchEl = ref(null);
const rootEl = ref(null);

const tabs = computed(() => ['全部', ...CATEGORIES]);

const list = computed(() => {
  const raw = query.value.trim();
  const q = raw.toUpperCase();
  if (q) {
    return ALL_FUNCTIONS.filter((f) => f.name.includes(q) || String(f.desc).includes(raw)).slice(0, 80);
  }
  if (cat.value === '全部') return ALL_FUNCTIONS;
  if (cat.value === '常用') {
    const byName = new Map(ALL_FUNCTIONS.map((f) => [f.name, f]));
    return COMMON_FUNCTIONS.map((n) => byName.get(n)).filter(Boolean);
  }
  return ALL_FUNCTIONS.filter((f) => f.cat === cat.value);
});

const meta = computed(() => metaOf(selected.value));
const preview = computed(() => {
  const name = meta.value ? meta.value.name : selected.value;
  return `=${name}(${argsText.value.trim()})`;
});

function pick(name) {
  selected.value = name;
}

function onOk() {
  const canon = canonicalFunction(selected.value);
  if (!canon) return;
  insertFunctionFormula(canon, argsText.value);
  focusGrid();
}

function onCancel() {
  closeFnDialog();
  focusGrid();
}

function onKeydown(e) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    onCancel();
    return;
  }
  if (e.key === 'Enter' && !e.isComposing && e.target && e.target.classList && e.target.classList.contains('fn-args')) {
    e.preventDefault();
    onOk();
    return;
  }
  e.stopPropagation();
}

function onMaskDown(e) {
  if (e.target === e.currentTarget) onCancel();
}

watch(
  () => ui.fnDialog,
  (open) => {
    if (!open) return;
    cat.value = '全部';
    query.value = '';
    argsText.value = '';
    if (!canonicalFunction(selected.value)) selected.value = 'SUM';
    nextTick(() => {
      if (searchEl.value) searchEl.value.focus();
      else if (rootEl.value) rootEl.value.focus();
    });
  }
);
</script>

<template>
  <div v-if="ui.fnDialog" class="dc-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="dc-dialog fn-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="插入函数"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <h2 class="dc-title">插入函数</h2>
      <p class="dc-note">选择函数并填写参数，点「确定」后把公式写入当前单元格；也可以在编辑公式时直接输入函数名，用补全列表选择。</p>

      <div class="fn-filter">
        <select v-model="cat" class="fn-cat" aria-label="函数分类">
          <option v-for="c in tabs" :key="c" :value="c">{{ c }}</option>
        </select>
        <input
          ref="searchEl"
          v-model="query"
          class="fn-search"
          type="text"
          placeholder="搜索函数名或说明，如 求和 / SUM"
          aria-label="搜索函数"
          spellcheck="false"
          autocomplete="off"
        />
      </div>

      <div class="fn-body">
        <div class="fn-list" role="listbox" aria-label="函数列表">
          <button
            v-for="f in list"
            :key="f.name"
            type="button"
            class="fn-item"
            :class="{ 'is-cur': f.name === selected }"
            role="option"
            :aria-selected="f.name === selected"
            :title="f.desc"
            @click="pick(f.name)"
          >
            <span class="fn-item-name">{{ f.name }}</span>
            <span class="fn-item-desc">{{ f.desc }}</span>
          </button>
          <div v-if="!list.length" class="fn-empty">没有匹配的函数</div>
        </div>

        <div class="fn-detail">
          <div class="fn-detail-name">
            <span class="fn-fx" aria-hidden="true">fx</span>
            <span class="fn-name-text">{{ meta ? meta.name : selected }}</span>
            <span class="fn-detail-cat">{{ meta ? meta.cat + '函数' : '' }}</span>
          </div>
          <div class="fn-sig">{{ preview }}</div>
          <p class="fn-desc-text">{{ meta ? meta.desc : '' }}</p>
          <div v-if="meta" class="fn-args-list">
            <span v-for="(a, i) in meta.args" :key="i" class="fn-arg-chip" :class="{ 'is-cur': i === 0 }">{{ a }}</span>
          </div>
          <label class="fn-args-label">
            <span>参数（多个参数用英文逗号分隔，如 A1:A10, 0）</span>
            <input
              v-model="argsText"
              class="fn-args"
              type="text"
              placeholder="留空则插入 =函数名()"
              aria-label="函数参数"
              spellcheck="false"
              autocomplete="off"
            />
          </label>
          <div class="fn-preview"><span class="fn-preview-tag">将插入</span><code>{{ preview }}</code></div>
        </div>
      </div>

      <div class="dc-footer">
        <button type="button" class="fmt-btn fn-cancel" @click="onCancel">取消</button>
        <button type="button" class="fmt-btn fn-ok" @click="onOk">确定</button>
      </div>
    </div>
  </div>
</template>
