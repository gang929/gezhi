<script setup>
// 「排序」对话框：多条件排序（最多 8 级），可按数值 / 填充颜色 / 字体颜色 / 自定义序列，支持按行排序与包含标题。
// 确定后由 applySort 一次性重排（一步撤销），取消 / Esc / 点遮罩关闭。
import { reactive, ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import {
  ui,
  state,
  selBounds,
  closeSortDialog,
  applySort,
  detectHeader,
  currentActionRange,
  addCustomList,
  removeCustomList,
  toast,
} from '../stores/workbook.js';
import { CUSTOM_LISTS, MAX_SORT_KEYS } from '../core/sort.js';
import { colName, keyOf } from '../core/utils.js';
import { focusGrid } from '../core/bridge.js';

const rootEl = ref(null);

const SORT_ONS = [
  { id: 'value', label: '数值' },
  { id: 'fill', label: '填充颜色' },
  { id: 'font', label: '字体颜色' },
  { id: 'custom', label: '自定义序列' },
];
const PALETTE = [
  '#f2b84b', '#e3efe8', '#d5e8de', '#fdf3d8', '#fde8d7', '#fbe3e3',
  '#e6e0f8', '#dbeafe', '#1b2a23', '#0e5c46', '#b42318', '#1d4ed8',
];

const form = reactive({
  byRow: false,
  hasHeader: true,
  keys: [],
});
const customText = ref('');
const range = ref({ r1: 0, c1: 0, r2: 0, c2: 0 });

function defaultIndex(byRow, r) {
  if (byRow) return Math.min(Math.max(ui.anchor.r, r.r1), r.r2);
  return Math.min(Math.max(ui.anchor.c, r.c1), r.c2);
}

function newKey(byRow, r, first) {
  return {
    index: first ? defaultIndex(byRow, r) : byRow ? r.r1 : r.c1,
    on: 'value',
    order: 'asc',
    listId: CUSTOM_LISTS[0].id,
    color: '',
  };
}

function loadForm() {
  const r = currentActionRange();
  range.value = r ? { ...r } : { r1: selBounds.value.r1, c1: selBounds.value.c1, r2: selBounds.value.r2, c2: selBounds.value.c2 };
  form.byRow = false;
  form.hasHeader = detectHeader(range.value, false);
  form.keys = [newKey(false, range.value, true)];
  customText.value = '';
}

watch(
  () => ui.sortDialog,
  (open) => {
    if (!open) return;
    loadForm();
    nextTick(() => {
      if (rootEl.value) rootEl.value.focus({ preventScroll: true });
    });
  }
);

// 排序依据选项：按列排序列 A..；按行排序第 1 行..
const indexOptions = computed(() => {
  const r = range.value;
  const out = [];
  if (form.byRow) {
    for (let i = r.r1; i <= r.r2; i++) {
      out.push({ value: i, label: `第 ${i + 1} 行` + (form.hasHeader && i === r.r1 ? '（标题行）' : '') });
    }
  } else {
    for (let i = r.c1; i <= r.c2; i++) {
      out.push({ value: i, label: colName(i) + ' 列' + (form.hasHeader && i === r.c1 ? '' : '') });
    }
  }
  return out;
});

const rangeLabel = computed(() => {
  const r = range.value;
  if (r.r1 === r.r2 && r.c1 === r.c2) return keyOf(r.r1, r.c1);
  return `${keyOf(r.r1, r.c1)}:${keyOf(r.r2, r.c2)}`;
});

const customLists = computed(() => [
  ...CUSTOM_LISTS.map((l) => ({ id: l.id, label: l.label, custom: false })),
  ...state.customLists.map((items, i) => ({ id: 'custom:' + i, label: `自定义序列 ${i + 1}：${items.join('、')}`, custom: true })),
]);

function addKey() {
  if (form.keys.length >= MAX_SORT_KEYS) {
    toast(`最多添加 ${MAX_SORT_KEYS} 个排序条件`);
    return;
  }
  form.keys.push(newKey(form.byRow, range.value, false));
}
function removeKey(i) {
  if (form.keys.length <= 1) return;
  form.keys.splice(i, 1);
}

// 切换按行排序时把各条件的行 / 列号重新夹到范围内
watch(
  () => form.byRow,
  (byRow) => {
    const r = range.value;
    for (const k of form.keys) {
      k.index = byRow ? Math.min(Math.max(ui.anchor.r, r.r1), r.r2) : Math.min(Math.max(ui.anchor.c, r.c1), r.c2);
    }
  }
);
function onAddCustom() {
  const idx = addCustomList(customText.value);
  if (idx < 0) {
    toast('自定义序列至少需要两项，用逗号分隔，如：低,中,高');
    return;
  }
  const target = form.keys.find((k) => k.on === 'custom');
  if (target) target.listId = 'custom:' + idx;
  customText.value = '';
}
function onRemoveCustom(id) {
  const m = /^custom:(\d+)$/.exec(id);
  const i = m ? Number(m[1]) : -1;
  if (i < 0) return;
  removeCustomList(i);
  for (const k of form.keys) {
    if (k.listId === id) k.listId = CUSTOM_LISTS[0].id;
  }
}

function onOk() {
  const keys = form.keys.map((k) => ({
    on: k.on,
    order: k.order,
    listId: k.listId,
    color: k.color,
    ...(form.byRow ? { row: k.index } : { col: k.index }),
  }));
  const ok = applySort({ keys, byRow: form.byRow, hasHeader: form.hasHeader, range: range.value });
  if (!ok) return;
  closeSortDialog();
  nextTick(() => focusGrid());
}
function onCancel() {
  closeSortDialog();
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
  if (ui.sortDialog) loadForm();
});
onUnmounted(() => {});
</script>

<template>
  <div v-if="ui.sortDialog" class="sort-dialog-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="sort-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="排序"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <div class="sort-dialog-title">排序</div>
      <div class="sort-range">排序区域：<b>{{ rangeLabel }}</b></div>

      <div class="sort-options">
        <label class="sort-check">
          <input v-model="form.hasHeader" class="sort-has-header" type="checkbox" />
          <span>数据包含标题</span>
        </label>
        <label class="sort-check">
          <input v-model="form.byRow" class="sort-by-row" type="checkbox" />
          <span>按行排序（从左到右）</span>
        </label>
      </div>

      <div class="sort-keys">
        <div v-for="(k, i) in form.keys" :key="i" class="sort-key" :data-key="i">
          <div class="sort-key-row">
            <span class="sort-key-lead">{{ i === 0 ? '主要关键字' : '次要关键字' }}</span>
            <select v-model.number="k.index" class="sort-key-index" aria-label="排序依据列">
              <option v-for="o in indexOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
            <select v-model="k.on" class="sort-key-on" aria-label="排序方式">
              <option v-for="o in SORT_ONS" :key="o.id" :value="o.id">{{ o.label }}</option>
            </select>
            <select v-model="k.order" class="sort-key-order" aria-label="次序">
              <option value="asc">{{ k.on === 'fill' || k.on === 'font' ? '升序（在前）' : k.on === 'custom' ? '升序' : '升序（A→Z）' }}</option>
              <option value="desc">{{ k.on === 'fill' || k.on === 'font' ? '降序（在后）' : k.on === 'custom' ? '降序' : '降序（Z→A）' }}</option>
            </select>
            <button
              type="button"
              class="sort-key-del"
              :disabled="form.keys.length <= 1"
              aria-label="删除此排序条件"
              @click="removeKey(i)"
            >×</button>
          </div>
          <div v-if="k.on === 'custom'" class="sort-key-row sort-key-extra">
            <span class="sort-key-lead">序列</span>
            <select v-model="k.listId" class="sort-key-list" aria-label="自定义序列">
              <option v-for="l in customLists" :key="l.id" :value="l.id">{{ l.label }}</option>
            </select>
            <button
              v-if="String(k.listId).startsWith('custom:')"
              type="button"
              class="sort-custom-del"
              @click="onRemoveCustom(k.listId)"
            >删除序列</button>
          </div>
          <div v-if="k.on === 'fill' || k.on === 'font'" class="sort-key-row sort-key-extra">
            <span class="sort-key-lead">颜色</span>
            <select v-model="k.color" class="sort-key-color" aria-label="按指定颜色">
              <option value="">任意颜色（有颜色在前）</option>
              <option v-for="c in PALETTE" :key="c" :value="c">{{ c }}</option>
            </select>
            <span class="sort-color-dot" :style="{ background: k.color || 'transparent' }" aria-hidden="true"></span>
          </div>
        </div>
      </div>

      <div class="sort-actions">
        <button type="button" class="sort-key-add" :disabled="form.keys.length >= MAX_SORT_KEYS" @click="addKey">＋ 添加条件</button>
        <span class="flex-1"></span>
        <input v-model="customText" class="sort-custom-input" type="text" placeholder="自定义序列：低,中,高" aria-label="新自定义序列" @keydown.enter.prevent="onAddCustom" />
        <button type="button" class="sort-custom-add" @click="onAddCustom">保存序列</button>
      </div>

      <div class="sort-dialog-foot">
        <button type="button" class="sort-cancel" @click="onCancel">取消</button>
        <button type="button" class="sort-ok" @click="onOk">确定</button>
      </div>
    </div>
  </div>
</template>
