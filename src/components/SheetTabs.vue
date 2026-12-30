<script setup>
// 底部工作表标签栏：切换、双击重命名、新增 / 删除、右键菜单（移动或复制、标签颜色、隐藏 / 取消隐藏）、
// 按住标签左右拖动调整顺序（隐藏的工作表不出现在标签栏里）。
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue';
import {
  state,
  MAX_SHEETS,
  SHEET_NAME_MAX,
  addSheet,
  setActiveSheet,
  renameSheet,
  deleteSheet,
  setSheetColor,
  moveSheet,
  hideSheet,
  openSheetMoveDialog,
  openSheetUnhideDialog,
  toast,
} from '../stores/workbook.js';
import { focusGrid } from '../core/bridge.js';
import Icon from './Icon.vue';
import ContextMenu from './ContextMenu.vue';

// 工作表标签颜色调色板
const SHEET_COLORS = ['#b42318', '#d97706', '#0f9d58', '#0e5c46', '#0e7490', '#1d4ed8', '#7c3aed', '#be185d', '#56655c', '#1b2a23'];

const rootEl = ref(null);
const editingId = ref(null); // 正在重命名的工作表 id
const draft = ref('');

const visibleSheets = computed(() => state.sheets.filter((s) => !s.hidden));
const visibleCount = computed(() => visibleSheets.value.length);
const hasHidden = computed(() => state.sheets.some((s) => s.hidden));

// ---------- 拖动排序 ----------
// 拖动时 displaySheets 实时按目标位置重排标签（预览），松手后换算成 state.sheets 里的目标下标调用 moveSheet。
const drag = ref(null); // { id, startX, active, slot, rects: [{ id, center }] }
let suppressClickId = '';

const displaySheets = computed(() => {
  const vis = visibleSheets.value;
  const d = drag.value;
  if (!d || !d.active) return vis;
  const moving = vis.find((s) => s.id === d.id);
  if (!moving) return vis;
  const others = vis.filter((s) => s.id !== d.id);
  const at = Math.max(0, Math.min(others.length, d.slot));
  return [...others.slice(0, at), moving, ...others.slice(at)];
});

function onTabPointerDown(s, e) {
  if (editingId.value || e.button !== 0) return;
  if (e.target && e.target.closest && e.target.closest('.sheet-tab-del')) return;
  const tabs = rootEl.value ? [...rootEl.value.querySelectorAll('.sheet-tab')] : [];
  const rects = tabs.map((el) => {
    const r = el.getBoundingClientRect();
    return { id: el.dataset.sheetId, center: r.left + r.width / 2 };
  });
  drag.value = { id: s.id, startX: e.clientX, active: false, slot: 0, rects };
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragEnd);
  window.addEventListener('pointercancel', onDragEnd);
}

function onDragMove(e) {
  const d = drag.value;
  if (!d) return;
  if (!d.active) {
    if (Math.abs(e.clientX - d.startX) < 5) return;
    d.active = true;
    closeCtx();
    closeColorPop();
  }
  e.preventDefault();
  // 目标插入位置 = 中心点在指针左侧的其他标签个数
  let slot = 0;
  for (const r of d.rects) {
    if (!r.id || r.id === d.id) continue;
    if (r.center < e.clientX) slot++;
  }
  d.slot = slot;
}

function endDragListeners() {
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragEnd);
  window.removeEventListener('pointercancel', onDragEnd);
}

function onDragEnd() {
  endDragListeners();
  const d = drag.value;
  drag.value = null;
  if (!d || !d.active) return;
  // 拖完后浏览器还会给原标签派发一次 click，不让它把标签切成当前表
  suppressClickId = d.id;
  setTimeout(() => {
    if (suppressClickId === d.id) suppressClickId = '';
  }, 0);
  const vis = visibleSheets.value;
  const moving = vis.find((s) => s.id === d.id);
  if (!moving) return;
  const others = vis.filter((s) => s.id !== d.id);
  const at = Math.max(0, Math.min(others.length, d.slot));
  const finalVis = [...others.slice(0, at), moving, ...others.slice(at)];
  const pos = finalVis.findIndex((s) => s.id === d.id);
  const nextId = finalVis[pos + 1] ? finalVis[pos + 1].id : null;
  // 换算成完整工作表数组（含隐藏表）里的插入位置：放在最终顺序里下一张可见表之前；没有下一张就放末尾
  const fullOthers = state.sheets.filter((s) => s.id !== d.id);
  let target = fullOthers.length;
  if (nextId) {
    const k = fullOthers.findIndex((s) => s.id === nextId);
    if (k >= 0) target = k;
  }
  const curIdx = state.sheets.findIndex((s) => s.id === d.id);
  if (target !== curIdx) moveSheet(d.id, target);
  focusGrid();
}

onUnmounted(() => {
  endDragListeners();
  window.removeEventListener('pointerdown', onDocPointerDown, true);
  window.removeEventListener('keydown', onDocKey);
});

// ---------- 切换与重命名 ----------
function onTabClick(s) {
  if (editingId.value) return;
  if (suppressClickId === s.id) return;
  if (s.id === state.activeSheetId) return;
  setActiveSheet(s.id);
  focusGrid();
}

// 双击标签进入重命名：输入框出现后自动聚焦并全选
function startRename(s) {
  if (editingId.value || suppressClickId) return;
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

function sheetMenuItems(sheetId) {
  const s = state.sheets.find((x) => x.id === sheetId);
  if (!s) return [];
  return [
    { id: 'rename', label: '重命名', icon: 'sheetRename' },
    { id: 'add', label: '新增工作表', icon: 'sheetAdd', disabled: state.sheets.length >= MAX_SHEETS },
    { id: 'delete', label: '删除工作表', icon: 'sheetDelete', danger: true, disabled: state.sheets.length <= 1 },
    { separator: true },
    { id: 'movecopy', label: '移动或复制…', icon: 'sheetMove' },
    { id: 'color', label: '工作表标签颜色', icon: 'paint' },
    { separator: true },
    { id: 'hide', label: '隐藏工作表', icon: 'sheetHide', disabled: visibleCount.value <= 1 },
    { id: 'unhide', label: '取消隐藏…', icon: 'sheetUnhide', disabled: !hasHidden.value },
  ];
}

function openCtxAt(sheetId, e) {
  closeColorPop();
  const x = e && Number.isFinite(e.clientX) ? e.clientX : 120;
  const y = e && Number.isFinite(e.clientY) ? e.clientY : 120;
  ctxSeq += 1;
  ctxMenu.value = {
    key: ctxSeq,
    sheetId,
    x,
    y,
    items: sheetMenuItems(sheetId),
  };
}

function onTabContext(s, e) {
  openCtxAt(s.id, e);
}

// 右键点标签栏空白处：只有新增工作表 / 取消隐藏
function onBarContext(e) {
  if (editingId.value) return;
  closeColorPop();
  const x = e && Number.isFinite(e.clientX) ? e.clientX : 120;
  const y = e && Number.isFinite(e.clientY) ? e.clientY : 120;
  ctxSeq += 1;
  ctxMenu.value = {
    key: ctxSeq,
    sheetId: '',
    x,
    y,
    items: [
      { id: 'add', label: '新增工作表', icon: 'sheetAdd', disabled: state.sheets.length >= MAX_SHEETS },
      { id: 'unhide', label: '取消隐藏…', icon: 'sheetUnhide', disabled: !hasHidden.value },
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
    return;
  }
  if (id === 'movecopy') {
    if (s) openSheetMoveDialog(s.id);
    return;
  }
  if (id === 'color') {
    if (s) openColorPop(s, m.x, m.y);
    return;
  }
  if (id === 'hide') {
    if (s) hideSheet(s.id);
    focusGrid();
    return;
  }
  if (id === 'unhide') {
    openSheetUnhideDialog();
  }
}

// ---------- 标签颜色小面板 ----------
const colorPop = ref(null); // { sheetId, x, y }

function openColorPop(s, x, y) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const left = Math.max(6, Math.min(x, vw - 176));
  const top = Math.max(6, Math.min(y, vh - 136));
  colorPop.value = { sheetId: s.id, x: left, y: top };
}

function closeColorPop() {
  colorPop.value = null;
}

const colorPopSheet = computed(() => {
  const p = colorPop.value;
  return p ? state.sheets.find((s) => s.id === p.sheetId) || null : null;
});

function pickColor(c) {
  const p = colorPop.value;
  if (!p) return;
  setSheetColor(p.sheetId, c);
  closeColorPop();
  focusGrid();
}

function onDocPointerDown(e) {
  if (!colorPop.value) return;
  if (e.target && e.target.closest && e.target.closest('.sheet-color-pop')) return;
  closeColorPop();
}

function onDocKey(e) {
  if (e.key === 'Escape' && colorPop.value) {
    colorPop.value = null;
    e.stopImmediatePropagation();
  }
}

onMounted(() => {
  window.addEventListener('pointerdown', onDocPointerDown, true);
  window.addEventListener('keydown', onDocKey);
});
</script>

<template>
  <div ref="rootEl" class="sheet-tabs" role="tablist" aria-label="工作表" @contextmenu.prevent.self="onBarContext">
    <div
      class="sheet-tabs-scroll"
      :class="{ 'is-dragging': drag && drag.active }"
      @contextmenu.prevent.self="onBarContext"
    >
      <div
        v-for="s in displaySheets"
        :key="s.id"
        class="sheet-tab"
        :class="{
          'is-active': s.id === state.activeSheetId,
          'is-editing': editingId === s.id,
          'is-dragging': drag && drag.active && drag.id === s.id,
          'has-color': !!s.color,
        }"
        :style="s.color ? { '--tab-color': s.color } : null"
        :data-sheet-id="s.id"
        @contextmenu.prevent.stop="onTabContext(s, $event)"
        @pointerdown="onTabPointerDown(s, $event)"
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
          :title="'双击重命名，按住拖动调整顺序：' + s.name"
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

    <div
      v-if="colorPop && colorPopSheet"
      class="sheet-color-pop"
      :style="{ left: colorPop.x + 'px', top: colorPop.y + 'px' }"
      role="group"
      aria-label="工作表标签颜色"
      @contextmenu.prevent
    >
      <div class="swatch-grid">
        <button
          v-for="c in SHEET_COLORS"
          :key="c"
          type="button"
          class="swatch sheet-color-swatch"
          :style="{ background: c }"
          :title="c"
          :aria-label="'标签颜色 ' + c"
          @click="pickColor(c)"
        >
          <Icon v-if="colorPopSheet.color === c" name="check" :size="12" :stroke="2.6" :style="{ color: '#fff' }" />
        </button>
      </div>
      <div class="tb-panel-rule" aria-hidden="true"></div>
      <button type="button" class="swatch swatch-none sheet-color-none" title="无颜色" aria-label="无颜色" @click="pickColor('')">
        <span class="swatch-none-glyph" aria-hidden="true"></span>
        <span>无颜色</span>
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
