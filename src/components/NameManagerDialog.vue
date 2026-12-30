<script setup>
// 「名称管理器」对话框：列出工作簿的定义名称，可新建 / 修改 / 删除，也可从当前选区创建（首行 / 末行 / 左列 / 右列）。
// 编辑在本地草稿里进行，点「确定」时一次性写入（一步撤销，可 Ctrl+Z 还原）。
import { ref, reactive, watch, nextTick } from 'vue';
import { ui, state, transact, validName, createNamesFromSelection, closeNamesDialog, toast } from '../stores/workbook.js';
import { focusGrid } from '../core/bridge.js';

const rootEl = ref(null);
const draft = reactive({ rows: [] });
const side = ref('top');
const SIDE_LABELS = { top: '首行', bottom: '末行', left: '左列', right: '右列' };

function loadDraft() {
  draft.rows = state.names.map((n) => ({ name: n.name, refersTo: n.refersTo }));
}

watch(
  () => ui.namesDialog,
  (open) => {
    if (!open) return;
    loadDraft();
    nextTick(() => {
      const el = rootEl.value && rootEl.value.querySelector('.nm-row-name');
      if (el) el.focus();
      else if (rootEl.value) rootEl.value.focus();
    });
  }
);

function addRow() {
  draft.rows.push({ name: '', refersTo: '' });
  nextTick(() => {
    const els = rootEl.value && rootEl.value.querySelectorAll('.nm-row-name');
    if (els && els.length) els[els.length - 1].focus();
  });
}

function removeRow(i) {
  draft.rows.splice(i, 1);
}

function createFromSelection() {
  const n = createNamesFromSelection(side.value);
  if (n > 0) loadDraft();
}

function onOk() {
  const seen = new Set();
  const next = [];
  for (const r of draft.rows) {
    const name = String(r.name || '').trim();
    const ref = String(r.refersTo || '').trim();
    if (!name && !ref) continue;
    if (!validName(name)) {
      toast(`名称无效：“${name || '空'}”（需以字母、下划线或汉字开头，不含空格，且不能像 A1 这样的地址）`);
      return;
    }
    if (seen.has(name.toLowerCase())) {
      toast(`名称重复：“${name}”`);
      return;
    }
    if (!ref) {
      toast(`请填写名称 “${name}” 引用的区域或公式`);
      return;
    }
    seen.add(name.toLowerCase());
    next.push({ name, refersTo: ref });
  }
  const same =
    next.length === state.names.length &&
    next.every((n, i) => n.name === state.names[i].name && n.refersTo === state.names[i].refersTo);
  if (!same) transact(() => { state.names.splice(0, state.names.length, ...next); });
  closeNamesDialog();
  focusGrid();
}

function onCancel() {
  closeNamesDialog();
  focusGrid();
}

function onKeydown(e) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    onCancel();
    return;
  }
  if (e.key === 'Enter' && e.target && e.target.tagName === 'INPUT' && !e.isComposing) {
    e.preventDefault();
    onOk();
  }
  e.stopPropagation();
}

function onMaskDown(e) {
  if (e.target === e.currentTarget) onCancel();
}
</script>

<template>
  <div v-if="ui.namesDialog" class="dc-mask" @pointerdown="onMaskDown">
    <div
      ref="rootEl"
      class="dc-dialog nm-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="名称管理器"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <h2 class="dc-title">名称管理器</h2>
      <div class="dv-range">在公式、数据验证、条件格式中可直接用名称代替单元格区域或常量。修改后点「确定」生效（可撤销）。</div>

      <div class="nm-list" role="table" aria-label="定义名称列表">
        <div class="nm-head" role="row">
          <span class="nm-col-name">名称</span>
          <span class="nm-col-ref">引用位置</span>
          <span class="nm-col-del"></span>
        </div>
        <div v-if="!draft.rows.length" class="nm-empty">还没有定义名称。可在下方「新建」，或选中带标题的区域后「从所选内容创建」。</div>
        <div v-for="(row, i) in draft.rows" :key="i" class="nm-row" role="row">
          <input
            v-model="row.name"
            class="nm-row-name"
            type="text"
            placeholder="如 单价"
            aria-label="名称"
            spellcheck="false"
            autocomplete="off"
          />
          <input
            v-model="row.refersTo"
            class="nm-row-ref"
            type="text"
            placeholder="如 工作表1!$A$1:$A$10 或 =0.13"
            aria-label="引用位置"
            spellcheck="false"
            autocomplete="off"
          />
          <button type="button" class="nm-row-del" title="删除此名称" aria-label="删除此名称" @click="removeRow(i)">×</button>
        </div>
      </div>

      <div class="dv-section nm-create">
        <div class="dv-section-title">从所选内容创建名称</div>
        <div class="nm-create-row">
          <label class="nm-side-label">
            标题在
            <select v-model="side" class="nm-side" aria-label="标题位置">
              <option v-for="(lab, key) in SIDE_LABELS" :key="key" :value="key">{{ lab }}</option>
            </select>
          </label>
          <button type="button" class="fmt-btn nm-from-sel" @click="createFromSelection">从所选内容创建</button>
          <span class="nm-hint">标题文字作为名称，下方 / 右侧的数据区域作为引用</span>
        </div>
      </div>

      <div class="dc-footer">
        <button type="button" class="fmt-btn nm-add" @click="addRow">新建</button>
        <span class="nm-current">当前 {{ draft.rows.length }} 个名称</span>
        <button type="button" class="fmt-btn nm-ok" @click="onOk">确定</button>
        <button type="button" class="fmt-btn nm-cancel" @click="onCancel">取消</button>
      </div>
    </div>
  </div>
</template>
