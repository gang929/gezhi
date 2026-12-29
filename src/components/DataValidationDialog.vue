<script setup>
// 「数据验证」对话框：整数 / 小数 / 序列 / 文本长度 / 日期 / 时间 / 自定义公式；
// 忽略空值、输入提示、出错警告样式与消息、全部清除、圈释无效数据。
// 确定时交给 saveValidation（一步撤销）；取消 / Esc / 点遮罩关闭且不改动。
import { reactive, ref, computed, watch, nextTick, onMounted } from 'vue';
import {
  ui,
  selBounds,
  closeDataValidationDialog,
  saveValidation,
  clearValidations,
  validationAt,
  toggleCircleInvalid,
  toast,
} from '../stores/workbook.js';
import {
  DV_TYPES,
  DV_OPS,
  DV_TYPE_LABELS,
  DV_OP_LABELS,
  DV_STYLE_LABELS,
  isListRange,
  parseDateSerial,
  parseTimeFraction,
  serialToDateInput,
  fractionToTimeInput,
  normalizeListSource,
  parseListItems,
} from '../core/validation.js';
import { keyOf } from '../core/utils.js';
import { focusGrid } from '../core/bridge.js';

const rootEl = ref(null);

const form = reactive({
  id: '',
  r1: 0,
  c1: 0,
  r2: 0,
  c2: 0,
  type: 'whole',
  op: 'between',
  v1: '',
  v2: '',
  allowBlank: true,
  style: 'stop',
  showInput: true,
  title: '',
  message: '',
  errorTitle: '',
  errorMsg: '',
});

const rangeLabel = computed(() => {
  const a = keyOf(form.r1, form.c1);
  const b = keyOf(form.r2, form.c2);
  return a === b ? a : `${a}:${b}`;
});
const isList = computed(() => form.type === 'list');
const isCustom = computed(() => form.type === 'custom');
const needsOp = computed(() => !isList.value && !isCustom.value);
const isBetween = computed(() => needsOp.value && (form.op === 'between' || form.op === 'notBetween'));

const placeholderOf = computed(() => {
  if (form.type === 'date') return '如 2026-12-01';
  if (form.type === 'time') return '如 09:00 或 18:30';
  if (form.type === 'textLength') return '字符数，如 10';
  if (form.type === 'whole') return '整数，如 1';
  return '数值，如 0.5';
});

function displayBound(rule, key) {
  const v = rule[key];
  if (v === '' || v === undefined || v === null) return '';
  if (rule.type === 'date') return serialToDateInput(v);
  if (rule.type === 'time') return fractionToTimeInput(v);
  return String(v);
}

function loadForm() {
  const b = selBounds.value;
  const existing = validationAt(ui.anchor.r, ui.anchor.c);
  const src = existing || null;
  const range = src ? { r1: src.r1, c1: src.c1, r2: src.r2, c2: src.c2 } : { ...b };
  Object.assign(form, {
    id: src ? src.id : '',
    ...range,
    type: src ? src.type : 'whole',
    op: src && src.op ? src.op : 'between',
    v1: src ? displayBound(src, 'v1') : '',
    v2: src ? displayBound(src, 'v2') : '',
    allowBlank: src ? src.allowBlank !== false : true,
    style: src ? src.style : 'stop',
    showInput: src ? src.showInput !== false : true,
    title: src ? src.title || '' : '',
    message: src ? src.message || '' : '',
    errorTitle: src ? src.errorTitle || '' : '',
    errorMsg: src ? src.errorMsg || '' : '',
  });
}

watch(
  () => ui.dvDialog,
  (open) => {
    if (!open) return;
    loadForm();
    nextTick(() => {
      if (rootEl.value) rootEl.value.focus({ preventScroll: true });
    });
  }
);

onMounted(() => {
  if (ui.dvDialog) loadForm();
});

function onTypeChange() {
  form.v1 = '';
  form.v2 = '';
  form.op = 'between';
}

// 解析条件值：返回数字（日期 / 时间换算成序列号 / 比例）；不合法时给出提示并返回 null
function parseBound(kind, text, isSecond) {
  const raw = String(text ?? '').trim();
  const label = isSecond ? '最大值' : isBetween.value ? '最小值' : '值';
  if (raw === '') {
    toast(`请填写${label}`);
    return null;
  }
  if (kind === 'whole') {
    if (!/^[+-]?\d+$/.test(raw)) {
      toast(`${label}必须是整数`);
      return null;
    }
    return Number(raw);
  }
  if (kind === 'decimal') {
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      toast(`${label}必须是数值`);
      return null;
    }
    return n;
  }
  if (kind === 'textLength') {
    if (!/^\d+$/.test(raw)) {
      toast(`${label}必须是非负整数`);
      return null;
    }
    return Number(raw);
  }
  if (kind === 'date') {
    const serial = parseDateSerial(raw);
    if (serial === null) {
      toast(`${label}不是有效日期，请输入如 2026-12-01`);
      return null;
    }
    return serial;
  }
  if (kind === 'time') {
    const frac = parseTimeFraction(raw);
    if (frac === null) {
      toast(`${label}不是有效时间，请输入如 09:00 或 18:30`);
      return null;
    }
    return frac;
  }
  return null;
}

function onOk() {
  const payload = {
    id: form.id || undefined,
    r1: form.r1,
    c1: form.c1,
    r2: form.r2,
    c2: form.c2,
    type: form.type,
    op: form.op,
    v1: form.v1,
    v2: form.v2,
    allowBlank: form.allowBlank,
    style: form.style,
    showInput: form.showInput,
    title: form.title,
    message: form.message,
    errorTitle: form.errorTitle,
    errorMsg: form.errorMsg,
  };

  if (form.type === 'list') {
    const source = normalizeListSource(form.v1);
    if (!source) {
      toast('请填写序列来源，如 红,黄,绿 或 A1:A5');
      return;
    }
    if (isListRange(source)) {
      // 交给 store 的 sanitize 校验区域是否在表格范围内
      payload.v1 = source;
    } else {
      const items = parseListItems(source);
      if (!items.length) {
        toast('序列至少需要一个选项（用逗号分隔）');
        return;
      }
      payload.v1 = items.join(',');
    }
  } else if (form.type === 'custom') {
    const formula = String(form.v1 || '').trim().replace(/^=+/, '').trim();
    if (!formula) {
      toast('请填写自定义公式，如 A1>0');
      return;
    }
    payload.v1 = formula;
  } else {
    const a = parseBound(form.type, form.v1, false);
    if (a === null) return;
    payload.v1 = a;
    if (isBetween.value) {
      const b = parseBound(form.type, form.v2, true);
      if (b === null) return;
      if (a > b) {
        toast('最小值不能大于最大值');
        return;
      }
      payload.v2 = b;
    } else {
      payload.v2 = '';
    }
  }

  if (!saveValidation(payload)) return;
  closeDataValidationDialog();
  nextTick(() => focusGrid());
}

function onCancel() {
  closeDataValidationDialog();
  nextTick(() => focusGrid());
}

function onClear() {
  if (!clearValidations()) toast('当前工作表没有数据验证');
  closeDataValidationDialog();
  nextTick(() => focusGrid());
}

function onCircle() {
  closeDataValidationDialog();
  nextTick(() => {
    toggleCircleInvalid();
    focusGrid();
  });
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
  <div v-if="ui.dvDialog" class="dv-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="dv-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="数据验证"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <h2 class="dv-title">数据验证</h2>
      <div class="dv-range">应用于：<b class="dv-range-text">{{ rangeLabel }}</b></div>

      <label class="dv-row">
        <span class="dv-label">允许</span>
        <select v-model="form.type" class="dv-field dv-type" aria-label="验证类型" @change="onTypeChange">
          <option v-for="t in DV_TYPES" :key="t" :value="t">{{ DV_TYPE_LABELS[t] }}</option>
        </select>
      </label>

      <template v-if="needsOp">
        <label class="dv-row">
          <span class="dv-label">数据</span>
          <select v-model="form.op" class="dv-field dv-op" aria-label="条件">
            <option v-for="op in DV_OPS" :key="op" :value="op">{{ DV_OP_LABELS[op] }}</option>
          </select>
        </label>
        <div class="dv-grid2">
          <label class="dv-row">
            <span class="dv-label dv-v1-label">{{ isBetween ? '最小值' : '值' }}</span>
            <input
              v-model="form.v1"
              class="dv-field dv-v1"
              type="text"
              :placeholder="placeholderOf"
              :aria-label="isBetween ? '最小值' : '值'"
              @keydown.enter.prevent="onOk"
            />
          </label>
          <label v-if="isBetween" class="dv-row">
            <span class="dv-label dv-v2-label">最大值</span>
            <input
              v-model="form.v2"
              class="dv-field dv-v2"
              type="text"
              :placeholder="placeholderOf"
              aria-label="最大值"
              @keydown.enter.prevent="onOk"
            />
          </label>
        </div>
      </template>

      <label v-if="isList" class="dv-row">
        <span class="dv-label">来源</span>
        <input
          v-model="form.v1"
          class="dv-field dv-list"
          type="text"
          placeholder="红,黄,绿 或 =A1:A5"
          aria-label="序列来源"
          @keydown.enter.prevent="onOk"
        />
      </label>

      <label v-if="isCustom" class="dv-row">
        <span class="dv-label">公式</span>
        <input
          v-model="form.v1"
          class="dv-field dv-formula"
          type="text"
          placeholder="如 A1>0（以区域左上角为相对基准）"
          aria-label="自定义公式"
          @keydown.enter.prevent="onOk"
        />
      </label>

      <label class="dv-check">
        <input v-model="form.allowBlank" class="dv-allow-blank" type="checkbox" />
        <span>忽略空值</span>
      </label>

      <section class="dv-section">
        <div class="dv-section-title">输入提示</div>
        <label class="dv-check">
          <input v-model="form.showInput" class="dv-show-input" type="checkbox" />
          <span>选定单元格时显示输入提示</span>
        </label>
        <label class="dv-row">
          <span class="dv-label">标题</span>
          <input v-model="form.title" class="dv-field dv-input-title" type="text" placeholder="可选" aria-label="输入提示标题" />
        </label>
        <label class="dv-row">
          <span class="dv-label">提示消息</span>
          <input v-model="form.message" class="dv-field dv-input-msg" type="text" placeholder="可选" aria-label="输入提示消息" />
        </label>
      </section>

      <section class="dv-section">
        <div class="dv-section-title">出错警告</div>
        <label class="dv-row">
          <span class="dv-label">样式</span>
          <select v-model="form.style" class="dv-field dv-style" aria-label="出错警告样式">
            <option v-for="s in ['stop', 'warning', 'info']" :key="s" :value="s">{{ DV_STYLE_LABELS[s] }}</option>
          </select>
        </label>
        <label class="dv-row">
          <span class="dv-label">标题</span>
          <input v-model="form.errorTitle" class="dv-field dv-error-title" type="text" placeholder="默认：输入值无效" aria-label="错误标题" />
        </label>
        <label class="dv-row">
          <span class="dv-label">错误消息</span>
          <input v-model="form.errorMsg" class="dv-field dv-error-msg" type="text" placeholder="默认按验证条件生成" aria-label="错误消息" />
        </label>
      </section>

      <footer class="dv-foot">
        <button type="button" class="dv-btn dv-danger dv-clear" @click="onClear">全部清除</button>
        <button type="button" class="dv-btn dv-circle" @click="onCircle">圈释无效数据</button>
        <button type="button" class="dv-btn dv-cancel" @click="onCancel">取消</button>
        <button type="button" class="dv-btn dv-ok" @click="onOk">确定</button>
      </footer>
    </div>
  </div>
</template>
