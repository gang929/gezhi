<script setup>
// 底部工作表标签栏：切换、双击重命名、新增工作表、删除当前工作表
import { ref, nextTick } from 'vue';
import { state, MAX_SHEETS, SHEET_NAME_MAX, addSheet, setActiveSheet, renameSheet, deleteSheet, toast } from '../stores/workbook.js';
import { focusGrid } from '../core/bridge.js';
import Icon from './Icon.vue';
import ContextMenu from './ContextMenu.vue';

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

// ---------- 工作表标签右键菜单 ----------
const ctxMenu = ref(null);
let ctxSeq = 0;

function onTabContext(s, e) {
  const x = e && Number.isFinite(e.clientX) ? e.clientX : 120;
  const y = e && Number.isFinite(e.clientY) ? e.clientY : 120;
  ctxSeq += 1;
  ctxMenu.value = {
    key: ctxSeq,
    sheetId: s.id,
    x,
    y,
    items: [
      { id: 'rename', label: '重命名', icon: 'sheetRename' },
      { id: 'add', label: '新增工作表', icon: 'sheetAdd', disabled: state.sheets.length >= MAX_SHEETS },
      { id: 'delete', label: '删除工作表', icon: 'sheetDelete', danger: true, disabled: state.sheets.length <= 1 },
    ],
  };
}

function closeCtx() {
  ctxMenu.value = null;
}

function onCtxSelect(id) {
  const m = ctxMenu.value;
  ctxMenu.value = null;
  if (!m) return;
  const s = state.sheets.find((x) => x.id === m.sheetId);
  if (id === 'rename') {
    if (s) startRename(s);
    return;
  }
  if (id === 'add') {
    onAdd();
    return;
  }
  if (id === 'delete') {
    if (!s || state.sheets.length <= 1) return;
    if (editingId.value === s.id) editingId.value = null;
    if (s.id !== state.activeSheetId) setActiveSheet(s.id);
    deleteSheet(s.id);
    focusGrid();
  }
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
        @contextmenu.prevent.stop="onTabContext(s, $event)"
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

    <ContextMenu
      v-if="ctxMenu"
      :key="ctxMenu.key"
      :x="ctxMenu.x"
      :y="ctxMenu.y"
      label="工作表操作"
      :items="ctxMenu.items"
      @select="onCtxSelect"
      @close="closeCtx"
    />
  </div>
</template>
