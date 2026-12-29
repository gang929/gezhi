<script setup>
// 列筛选下拉（自动筛选表头上的漏斗按钮打开）：
// 值列表（搜索、全选、勾选）与条件筛选（文本 / 数字 / 日期 / 前 10 项）两种方式；确定后设置该列条件，可清除此列筛选。
import { ref, reactive, computed, nextTick, onMounted, onUnmounted, watch } from 'vue';
import { state, filterColumnValues, setFilterCriterion, clearFilterColumn, toast } from '../stores/workbook.js';
import { colName } from '../core/utils.js';

const props = defineProps({
  col: { type: Number, required: true },
  x: { type: Number, default: 0 },
  y: { type: Number, default: 0 },
});
const emit = defineEmits(['close']);

const rootEl = ref(null);
const tab = ref('values'); // values | condition
const search = ref('');
const selected = ref(new Set());
const cond = reactive({
  type: 'text', // text | number | date | top10
  op: 'contains',
  text: '',
  v1: '',
  v2: '',
  n: 10,
  percent: false,
  bottom: false,
});

const TXT_OPS = [
  ['contains', '包含'],
  ['notContains', '不包含'],
  ['startsWith', '开头是'],
  ['endsWith', '结尾是'],
  ['equals', '等于'],
  ['notEquals', '不等于'],
  ['empty', '为空'],
  ['notEmpty', '不为空'],
];
const NUM_OPS = [
  ['eq', '等于'],
  ['ne', '不等于'],
  ['gt', '大于'],
  ['ge', '大于等于'],
  ['lt', '小于'],
  ['le', '小于等于'],
  ['between', '介于'],
  ['notBetween', '不介于'],
];

const values = computed(() => filterColumnValues(props.col));
const current = computed(() => {
  const f = state.filter;
  if (!f || f.kind !== 'auto' || !f.criteria) return null;
  return f.criteria[props.col] || null;
});
const activeCriteria = computed(() => !!(current.value));

function initFromCurrent() {
  const crit = current.value;
  selected.value = new Set();
  if (crit && crit.type === 'values') {
    for (const v of crit.values || []) selected.value.add(v);
    tab.value = 'values';
  } else {
    for (const item of values.value) selected.value.add(item.value);
    if (crit) tab.value = 'condition';
  }
  if (crit && crit.type === 'text') {
    cond.type = 'text';
    cond.op = crit.op;
    cond.text = crit.text || '';
  } else if (crit && crit.type === 'number') {
    cond.type = 'number';
    cond.op = crit.op;
    cond.v1 = String(crit.v1 ?? '');
    cond.v2 = crit.v2 !== undefined ? String(crit.v2) : '';
  } else if (crit && crit.type === 'date') {
    cond.type = 'date';
    cond.op = crit.op;
    cond.v1 = toDashDate(crit.v1);
    cond.v2 = toDashDate(crit.v2);
  } else if (crit && crit.type === 'top10') {
    cond.type = 'top10';
    cond.n = crit.n;
    cond.percent = !!crit.percent;
    cond.bottom = !!crit.bottom;
  }
}

function isChecked(v) {
  return selected.value.has(v);
}

const shownValues = computed(() => {
  const q = search.value.trim().toLowerCase();
  if (!q) return values.value;
  return values.value.filter((v) => v.value.toLowerCase().includes(q));
});

const allChecked = computed(() => {
  const list = shownValues.value;
  if (!list.length) return false;
  return list.every((v) => isChecked(v.value));
});

function toggleValue(v, checked) {
  const next = new Set(selected.value);
  if (checked) next.add(v);
  else next.delete(v);
  selected.value = next;
}

function toggleAll(checked) {
  const next = new Set(selected.value);
  for (const item of shownValues.value) {
    if (checked) next.add(item.value);
    else next.delete(item.value);
  }
  selected.value = next;
}

function onSearchChange() {
  // 搜索框只过滤显示，不改变勾选状态
}

function applyValues() {
  const all = values.value;
  const allowed = all.filter((v) => selected.value.has(v.value)).map((v) => v.value);
  if (allowed.length === all.length) clearFilterColumn(props.col);
  else setFilterCriterion(props.col, { type: 'values', values: allowed });
  emit('close');
}

function toDashDate(v) {
  if (!v) return '';
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(String(v).trim());
  if (!m) return '';
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

function applyCondition() {
  let crit = null;
  if (cond.type === 'text') {
    crit = { type: 'text', op: cond.op, text: cond.text };
  } else if (cond.type === 'number') {
    if (cond.v1 === '' || !Number.isFinite(Number(cond.v1))) {
      toast('请输入有效的数值');
      return;
    }
    crit = { type: 'number', op: cond.op, v1: Number(cond.v1) };
    if (cond.op === 'between' || cond.op === 'notBetween') {
      if (cond.v2 === '' || !Number.isFinite(Number(cond.v2))) {
        toast('请输入有效的结束数值');
        return;
      }
      crit.v2 = Number(cond.v2);
    }
  } else if (cond.type === 'date') {
    if (!cond.v1) {
      toast('请选择日期');
      return;
    }
    crit = { type: 'date', op: cond.op, v1: cond.v1 };
    if (cond.op === 'between' || cond.op === 'notBetween') {
      if (!cond.v2) {
        toast('请选择结束日期');
        return;
      }
      crit.v2 = cond.v2;
    }
  } else if (cond.type === 'top10') {
    const n = Math.trunc(Number(cond.n));
    if (!Number.isFinite(n) || n < 1) {
      toast('请输入大于 0 的项数');
      return;
    }
    crit = { type: 'top10', n, percent: cond.percent, bottom: cond.bottom };
  }
  if (!setFilterCriterion(props.col, crit)) {
    toast('筛选条件无效');
    return;
  }
  emit('close');
}

function doClear() {
  clearFilterColumn(props.col);
  emit('close');
}

function close() {
  emit('close');
}

function onDocPointer(e) {
  const t = e.target;
  // 点表头上的漏斗按钮由网格负责开关切换，这里不抢先关闭
  if (t && typeof t.closest === 'function' && t.closest('.filter-btn')) return;
  if (rootEl.value && !rootEl.value.contains(t)) close();
}
function onDocScroll(e) {
  if (rootEl.value && e.target && rootEl.value.contains(e.target)) return;
  close();
}
function onResize() {
  close();
}

watch(
  () => cond.type,
  (t) => {
    if (t === 'text') cond.op = 'contains';
    else if (t === 'number' || t === 'date') cond.op = 'gt';
  }
);

const style = computed(() => {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const h = typeof window !== 'undefined' ? window.innerHeight : 800;
  const W = 300;
  const H = 400;
  const left = Math.max(8, Math.min(props.x, w - W - 8));
  const top = Math.max(8, Math.min(props.y, h - H - 8));
  return { left: left + 'px', top: top + 'px', width: W + 'px' };
});

onMounted(() => {
  initFromCurrent();
  nextTick(() => {
    if (rootEl.value) rootEl.value.focus({ preventScroll: true });
  });
  window.addEventListener('pointerdown', onDocPointer, true);
  window.addEventListener('scroll', onDocScroll, true);
  window.addEventListener('resize', onResize);
});
onUnmounted(() => {
  window.removeEventListener('pointerdown', onDocPointer, true);
  window.removeEventListener('scroll', onDocScroll, true);
  window.removeEventListener('resize', onResize);
});
</script>

<template>
  <div
    ref="rootEl"
    class="filter-menu"
    role="dialog"
    :aria-label="'筛选 ' + colName(col) + ' 列'"
    tabindex="-1"
    :style="style"
    @keydown.esc.stop.prevent="close"
  >
    <div class="filter-menu-head">
      <span class="filter-menu-title">筛选 · {{ colName(col) }} 列</span>
      <button type="button" class="filter-menu-x" aria-label="关闭筛选面板" @click="close">×</button>
    </div>
    <div class="filter-menu-tabs" role="tablist">
      <button
        type="button"
        role="tab"
        class="filter-tab filter-tab-values"
        :class="{ 'is-on': tab === 'values' }"
        :aria-selected="tab === 'values'"
        @click="tab = 'values'"
      >按值筛选</button>
      <button
        type="button"
        role="tab"
        class="filter-tab filter-tab-cond"
        :class="{ 'is-on': tab === 'condition' }"
        :aria-selected="tab === 'condition'"
        @click="tab = 'condition'"
      >按条件筛选</button>
    </div>

    <div v-if="tab === 'values'" class="filter-menu-body">
      <input
        v-model="search"
        class="filter-search"
        type="search"
        placeholder="搜索值"
        aria-label="搜索筛选值"
        @input="onSearchChange"
        @keydown.esc.stop.prevent="close"
      />
      <label class="filter-all">
        <input type="checkbox" class="filter-all-check" :checked="allChecked" @change="toggleAll($event.target.checked)" />
        <span>（全选）</span>
        <span class="filter-all-count">{{ shownValues.length }} 项</span>
      </label>
      <div class="filter-values" role="group" aria-label="可选值">
        <label v-for="v in shownValues" :key="'v-' + v.value" class="filter-value">
          <input
            type="checkbox"
            class="filter-value-check"
            :data-value="v.value"
            :checked="isChecked(v.value)"
            @change="toggleValue(v.value, $event.target.checked)"
          />
          <span class="filter-value-text">{{ v.value === '' ? '（空白）' : v.value }}</span>
          <span class="filter-value-count">{{ v.count }}</span>
        </label>
        <div v-if="!shownValues.length" class="filter-empty">没有匹配的值</div>
      </div>
    </div>

    <div v-else class="filter-menu-body filter-cond">
      <label class="filter-row">
        <span class="filter-label">条件类型</span>
        <select v-model="cond.type" class="filter-cond-type" aria-label="条件类型">
          <option value="text">文本</option>
          <option value="number">数字</option>
          <option value="date">日期</option>
          <option value="top10">前 10 项</option>
        </select>
      </label>

      <template v-if="cond.type === 'text'">
        <label class="filter-row">
          <span class="filter-label">条件</span>
          <select v-model="cond.op" class="filter-cond-op" aria-label="文本条件">
            <option v-for="[id, label] in TXT_OPS" :key="id" :value="id">{{ label }}</option>
          </select>
        </label>
        <label v-if="cond.op !== 'empty' && cond.op !== 'notEmpty'" class="filter-row">
          <span class="filter-label">内容</span>
          <input v-model="cond.text" class="filter-cond-text" type="text" placeholder="输入文本" aria-label="条件文本" @keydown.enter.prevent="applyCondition" />
        </label>
      </template>

      <template v-else-if="cond.type === 'number'">
        <label class="filter-row">
          <span class="filter-label">条件</span>
          <select v-model="cond.op" class="filter-cond-op" aria-label="数字条件">
            <option v-for="[id, label] in NUM_OPS" :key="id" :value="id">{{ label }}</option>
          </select>
        </label>
        <label class="filter-row">
          <span class="filter-label">{{ cond.op === 'between' || cond.op === 'notBetween' ? '较小值' : '数值' }}</span>
          <input v-model="cond.v1" class="filter-cond-v1" type="number" aria-label="数值" @keydown.enter.prevent="applyCondition" />
        </label>
        <label v-if="cond.op === 'between' || cond.op === 'notBetween'" class="filter-row">
          <span class="filter-label">较大值</span>
          <input v-model="cond.v2" class="filter-cond-v2" type="number" aria-label="较大值" @keydown.enter.prevent="applyCondition" />
        </label>
      </template>

      <template v-else-if="cond.type === 'date'">
        <label class="filter-row">
          <span class="filter-label">条件</span>
          <select v-model="cond.op" class="filter-cond-op" aria-label="日期条件">
            <option v-for="[id, label] in NUM_OPS" :key="id" :value="id">{{ label }}</option>
          </select>
        </label>
        <label class="filter-row">
          <span class="filter-label">{{ cond.op === 'between' || cond.op === 'notBetween' ? '较早日期' : '日期' }}</span>
          <input v-model="cond.v1" class="filter-cond-v1" type="date" aria-label="日期" />
        </label>
        <label v-if="cond.op === 'between' || cond.op === 'notBetween'" class="filter-row">
          <span class="filter-label">较晚日期</span>
          <input v-model="cond.v2" class="filter-cond-v2" type="date" aria-label="较晚日期" />
        </label>
      </template>

      <template v-else>
        <label class="filter-row">
          <span class="filter-label">显示</span>
          <select v-model="cond.bottom" class="filter-top-mode" aria-label="前或后">
            <option :value="false">最大的项</option>
            <option :value="true">最小的项</option>
          </select>
        </label>
        <label class="filter-row">
          <span class="filter-label">项数</span>
          <input v-model="cond.n" class="filter-top-n" type="number" min="1" max="10000" aria-label="项数" @keydown.enter.prevent="applyCondition" />
        </label>
        <label class="filter-row filter-check-row">
          <input v-model="cond.percent" class="filter-top-percent" type="checkbox" />
          <span>使用百分比（%）</span>
        </label>
      </template>
    </div>

    <div class="filter-menu-foot">
      <button type="button" class="filter-btn-clear" :disabled="!activeCriteria" @click="doClear">清除此列筛选</button>
      <span class="flex-1"></span>
      <button type="button" class="filter-btn-cancel" @click="close">取消</button>
      <button v-if="tab === 'values'" type="button" class="filter-btn-ok" @click="applyValues">确定</button>
      <button v-else type="button" class="filter-btn-ok filter-btn-apply" @click="applyCondition">确定</button>
    </div>
  </div>
</template>
