<script setup>
// 底部工作表标签栏：切换、双击重命名、新增工作表、删除当前工作表
import { ref, nextTick } from 'vue';
import { state, MAX_SHEETS, SHEET_NAME_MAX, addSheet, setActiveSheet, renameSheet, deleteSheet, toast } from '../stores/workbook.js';
import { focusGrid } from '../core/bridge.js';
import Icon from './Icon.vue';

const rootEl = ref(null);
const editingId = ref(null); // 正在重命名的工作表 id
const draft = ref('');

function onTabClick(s) {
  if (editingId.value) return;
  if (s.id === state.activeSheetId) return;
  setActiveSheet(s.id);
  focusGrid();
}

// 双击标签进入重命名：输入框出现后自动聚焦并全选
function startRename(s) {
  if (editingId.value) return;
  editingId.value = s.id;
  draft.value = s.name;
  nextTick(() => {
    const el = rootEl.value && rootEl.value.querySelector('.sheet-tab-input');
    if (el) {
      el.focus();
      el.select();
    }
  });
}

// 失焦或回车提交；空名或与其他工作表重名时放弃修改并提示
function commitRename(s) {
  if (editingId.value !== s.id) return;
  editingId.value = null;
  const next = draft.value.trim().slice(0, SHEET_NAME_MAX);
  if (next && next !== s.name && !renameSheet(s.id, next)) {
    toast(`已有名为「${next}」的工作表`);
  }
  focusGrid();
}

function onRenameKey(e, s) {
  if (e.key === 'Enter') {
    e.preventDefault();
    e.target.blur(); // 触发 @blur → commitRename
  } else if (e.key === 'Escape') {
    e.preventDefault();
    editingId.value = null;
    focusGrid();
  }
}

function onAdd() {
  if (!addSheet()) return;
  focusGrid();
}

function onDelete(s, e) {
  e.stopPropagation();
  if (editingId.value === s.id) editingId.value = null;
  deleteSheet(s.id);
  focusGrid();
}
</script>

<template>
  <div ref="rootEl" class="sheet-tabs" role="tablist" aria-label="工作表">
    <div class="sheet-tabs-scroll">
      <div
        v-for="s in state.sheets"
        :key="s.id"
        class="sheet-tab"
        :class="{ 'is-active': s.id === state.activeSheetId, 'is-editing': editingId === s.id }"
      >
        <input
          v-if="editingId === s.id"
          v-model="draft"
          class="sheet-tab-input"
          :maxlength="SHEET_NAME_MAX"
          aria-label="工作表名称"
          spellcheck="false"
          autocomplete="off"
          @blur="commitRename(s)"
          @keydown="onRenameKey($event, s)"
        />
        <button
          v-else
          type="button"
          class="sheet-tab-btn"
          role="tab"
          :aria-selected="s.id === state.activeSheetId"
          :title="'双击重命名：' + s.name"
          @click="onTabClick(s)"
          @dblclick="startRename(s)"
        >
          {{ s.name }}
        </button>
        <button
          v-if="s.id === state.activeSheetId && state.sheets.length > 1 && editingId !== s.id"
          type="button"
          class="sheet-tab-del"
          :title="'删除工作表：' + s.name"
          :aria-label="'删除工作表 ' + s.name"
          @click="onDelete(s, $event)"
        >
          <Icon name="close" :size="11" :stroke="2.4" />
        </button>
      </div>
      <!-- 「+」紧跟在工作表名字后面（Excel 习惯），标签多时随标签一起横向滚动 -->
      <button
        type="button"
        class="sheet-add"
        title="新增工作表"
        aria-label="新增工作表"
        :disabled="state.sheets.length >= MAX_SHEETS"
        @click="onAdd"
      >
        <Icon name="plus" :size="15" :stroke="2" />
      </button>
    </div>
  </div>
</template>
