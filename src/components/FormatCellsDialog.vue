<script setup>
// 「设置单元格格式」对话框（Ctrl+1 或右键菜单打开）：
// 数字格式、加粗 / 斜体 / 下划线 / 删除线、字号、水平与垂直对齐、自动换行、文字色、填充色、边框。
// 确定时把全部字段合成一条样式补丁与边框模式交给 applyFormatDialog（一步撤销），取消 / Esc 直接关闭。
import { reactive, ref, watch, nextTick } from 'vue';
import {
  ui,
  activeCell,
  closeFormatDialog,
  applyFormatDialog,
  toast,
} from '../stores/workbook.js';
import { isValidFmtCode } from '../core/utils.js';
import { focusGrid } from '../core/bridge.js';

const FORMATS = [
  { id: 'general', label: '常规', sample: '' },
  { id: 'number', label: '数值', sample: '1,234.00' },
  { id: 'integer', label: '整数', sample: '1,235' },
  { id: 'thousands', label: '千位分隔', sample: '1,234.00' },
  { id: 'percent', label: '百分比', sample: '12.3%' },
  { id: 'currency', label: '货币', sample: '¥1,234.00' },
  { id: 'accounting', label: '会计专用', sample: '¥ 1,234.00' },
  { id: 'date', label: '日期', sample: '2026/12/29' },
  { id: 'datetime', label: '日期时间', sample: '2026/12/29 12:00' },
  { id: 'time', label: '时间', sample: '12:00:00' },
  { id: 'fraction', label: '分数', sample: '1 1/2' },
  { id: 'scientific', label: '科学计数', sample: '1.23E+04' },
  { id: 'text', label: '文本', sample: '@' },
];
const FONT_SIZES = [9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 36];
const TEXT_COLORS = ['#1b2a23', '#0e5c46', '#14795c', '#1d4ed8', '#0e7490', '#7c3aed', '#b42318', '#b45309', '#56655c'];
const FILL_COLORS = ['#f2b84b', '#e3efe8', '#d5e8de', '#fdf3d8', '#fde8d7', '#fbe3e3', '#e6e0f8', '#dbeafe', '#f3f5f1', '#e9ede7', '#ffffff'];

const rootEl = ref(null);

const form = reactive({
  fmt: 'general',
  customFmt: '',
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  size: '',
  color: '',
  fill: '',
  align: '',
  valign: '',
  wrap: false,
  border: 'keep', // keep 不变 / none 无 / all 全部框线 / outer 外侧框线
});

function loadFromActive() {
  const st = (activeCell.value && activeCell.value.style) || {};
  const f = st.fmt || 'general';
  const known = FORMATS.some((x) => x.id === f);
  form.fmt = known ? f : '__custom';
  form.customFmt = known ? '' : f;
  form.bold = !!st.bold;
  form.italic = !!st.italic;
  form.underline = !!st.underline;
  form.strike = !!st.strike;
  form.size = st.size ? String(st.size) : '';
  form.color = st.color || '';
  form.fill = st.fill || '';
  form.align = st.align || '';
  form.valign = st.valign || '';
  form.wrap = !!st.wrap;
  form.border = 'keep';
}

watch(
  () => ui.formatDialog,
  (open) => {
    if (!open) return;
    loadFromActive();
    nextTick(() => {
      if (rootEl.value) rootEl.value.focus({ preventScroll: true });
    });
  },
  { immediate: true }
);

function onCancel() {
  closeFormatDialog();
  // 等遮罩从 DOM 移除后再把焦点还给网格（否则移除聚焦元素会把焦点打回 body）
  nextTick(() => focusGrid());
}

function onApply() {
  if (form.fmt === '__custom') {
    const code = form.customFmt.trim();
    if (!code || !isValidFmtCode(code)) {
      toast('请输入有效的自定义数字格式，如 0.00"元"');
      return;
    }
  }
  const fmt = form.fmt === 'general' ? null : form.fmt === '__custom' ? form.customFmt.trim() : form.fmt;
  const patch = {
    fmt,
    bold: form.bold ? true : null,
    italic: form.italic ? true : null,
    underline: form.underline ? true : null,
    strike: form.strike ? true : null,
    size: form.size === '' ? null : Number(form.size),
    color: form.color || null,
    fill: form.fill || null,
    align: form.align || null,
    valign: form.valign || null,
    wrap: form.wrap ? true : null,
  };
  const borderMode = form.border === 'keep' ? null : form.border;
  applyFormatDialog(patch, borderMode);
  nextTick(() => focusGrid());
}
</script>

<template>
  <div
    v-if="ui.formatDialog"
    ref="rootEl"
    class="fmt-dialog-mask"
    tabindex="-1"
    @click.self="onCancel"
    @keydown.esc.stop.prevent="onCancel"
  >
    <div class="fmt-dialog" role="dialog" aria-modal="true" aria-label="设置单元格格式">
      <header class="fmt-dialog-head">
        <h2 class="fmt-dialog-title">设置单元格格式</h2>
        <button type="button" class="fmt-dialog-x" aria-label="关闭" @click="onCancel">×</button>
      </header>

      <div class="fmt-dialog-body">
        <label class="fmt-field">
          <span class="fmt-field-label">数字格式</span>
          <select v-model="form.fmt" class="fmt-select fmt-dialog-fmt" aria-label="数字格式">
            <option v-for="f in FORMATS" :key="f.id" :value="f.id">
              {{ f.label }}<template v-if="f.sample">（{{ f.sample }}）</template>
            </option>
            <option v-if="form.customFmt" value="__custom">自定义（{{ form.customFmt }}）</option>
          </select>
        </label>
        <label v-if="form.fmt === '__custom'" class="fmt-field">
          <span class="fmt-field-label">自定义代码</span>
          <input
            v-model="form.customFmt"
            class="fmt-input fmt-dialog-custom-fmt"
            maxlength="80"
            placeholder='如 0.00"元" 或 #,##0'
            aria-label="自定义数字格式代码"
            spellcheck="false"
            autocomplete="off"
          />
        </label>

        <div class="fmt-field">
          <span class="fmt-field-label">字形</span>
          <div class="fmt-toggle-row" role="group" aria-label="字形">
            <button
              type="button"
              class="fmt-toggle fmt-dialog-bold"
              :class="{ 'is-on': form.bold }"
              :aria-pressed="form.bold ? 'true' : 'false'"
              @click="form.bold = !form.bold"
            >
              加粗
            </button>
            <button
              type="button"
              class="fmt-toggle fmt-dialog-italic"
              :class="{ 'is-on': form.italic }"
              :aria-pressed="form.italic ? 'true' : 'false'"
              @click="form.italic = !form.italic"
            >
              斜体
            </button>
            <button
              type="button"
              class="fmt-toggle fmt-dialog-underline"
              :class="{ 'is-on': form.underline }"
              :aria-pressed="form.underline ? 'true' : 'false'"
              @click="form.underline = !form.underline"
            >
              下划线
            </button>
            <button
              type="button"
              class="fmt-toggle fmt-dialog-strike"
              :class="{ 'is-on': form.strike }"
              :aria-pressed="form.strike ? 'true' : 'false'"
              @click="form.strike = !form.strike"
            >
              删除线
            </button>
          </div>
        </div>

        <div class="fmt-field">
          <span class="fmt-field-label">字号</span>
          <select v-model="form.size" class="fmt-select fmt-dialog-size" aria-label="字号">
            <option value="">默认</option>
            <option v-for="n in FONT_SIZES" :key="n" :value="String(n)">{{ n }}</option>
          </select>
        </div>

        <div class="fmt-field">
          <span class="fmt-field-label">文字色</span>
          <div class="fmt-swatches" role="group" aria-label="文字色">
            <button
              type="button"
              class="fmt-swatch swatch-none fmt-dialog-color-none"
              :class="{ 'is-on': form.color === '' }"
              title="自动"
              aria-label="文字色：自动"
              @click="form.color = ''"
            >
              自动
            </button>
            <button
              v-for="c in TEXT_COLORS"
              :key="'t' + c"
              type="button"
              class="fmt-swatch fmt-dialog-color"
              :class="{ 'is-on': form.color === c }"
              :style="{ background: c }"
              :data-color="c"
              :title="'文字色 ' + c"
              :aria-label="'文字色 ' + c"
              @click="form.color = c"
            ></button>
          </div>
        </div>

        <div class="fmt-field">
          <span class="fmt-field-label">填充色</span>
          <div class="fmt-swatches" role="group" aria-label="填充色">
            <button
              type="button"
              class="fmt-swatch swatch-none fmt-dialog-fill-none"
              :class="{ 'is-on': form.fill === '' }"
              title="无填充"
              aria-label="填充色：无填充"
              @click="form.fill = ''"
            >
              无
            </button>
            <button
              v-for="c in FILL_COLORS"
              :key="'f' + c"
              type="button"
              class="fmt-swatch fmt-dialog-fill"
              :class="{ 'is-on': form.fill === c }"
              :style="{ background: c }"
              :data-color="c"
              :title="'填充色 ' + c"
              :aria-label="'填充色 ' + c"
              @click="form.fill = c"
            ></button>
          </div>
        </div>

        <div class="fmt-field fmt-field-pair">
          <label class="fmt-subfield">
            <span class="fmt-field-label">水平对齐</span>
            <select v-model="form.align" class="fmt-select fmt-dialog-align" aria-label="水平对齐">
              <option value="">默认</option>
              <option value="left">左对齐</option>
              <option value="center">居中</option>
              <option value="right">右对齐</option>
            </select>
          </label>
          <label class="fmt-subfield">
            <span class="fmt-field-label">垂直对齐</span>
            <select v-model="form.valign" class="fmt-select fmt-dialog-valign" aria-label="垂直对齐">
              <option value="">默认</option>
              <option value="top">靠上</option>
              <option value="middle">居中</option>
              <option value="bottom">靠下</option>
            </select>
          </label>
        </div>

        <div class="fmt-field fmt-field-pair">
          <label class="fmt-subfield">
            <span class="fmt-field-label">边框</span>
            <select v-model="form.border" class="fmt-select fmt-dialog-border" aria-label="边框">
              <option value="keep">不变</option>
              <option value="none">无边框</option>
              <option value="all">全部框线</option>
              <option value="outer">外侧框线</option>
            </select>
          </label>
          <label class="fmt-check">
            <input v-model="form.wrap" class="fmt-dialog-wrap" type="checkbox" />
            <span>自动换行</span>
          </label>
        </div>
      </div>

      <footer class="fmt-dialog-foot">
        <button type="button" class="fmt-dialog-cancel" @click="onCancel">取消</button>
        <button type="button" class="fmt-dialog-ok" @click="onApply">确定</button>
      </footer>
    </div>
  </div>
</template>
