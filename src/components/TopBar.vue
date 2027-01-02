<script setup>
// 顶栏：品牌、可重命名的表格标题、文件菜单（导入导出 CSV / .xlsx）、本机保存状态
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { state, ui, setTitle, toast, exportCSV, exportXLSX, importCSV, importXLSX, newWorkbook, resetDemoWorkbook, openWorkbookXLSX, requestWorkbookConfirm, cancelWorkbookConfirm } from '../stores/workbook.js';
import { focusGrid, registerPanelCloser } from '../core/bridge.js';
import { downloadBlob } from '../core/download.js';
import Icon from './Icon.vue';

const titleDraft = ref(state.title);
watch(
  () => state.title,
  (t) => {
    titleDraft.value = t;
  }
);

function commitTitle() {
  const next = titleDraft.value.trim();
  if (!next) {
    titleDraft.value = state.title; // 不允许空标题，恢复原名
    return;
  }
  setTitle(next);
  titleDraft.value = state.title;
}

function onTitleKey(e) {
  if (e.key === 'Enter') {
    e.preventDefault();
    e.target.blur();
  } else if (e.key === 'Escape') {
    titleDraft.value = state.title;
    e.target.blur();
  }
}

const savedTime = computed(() => {
  if (!ui.savedAt) return '';
  const d = new Date(ui.savedAt);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
});

const status = computed(() => {
  if (ui.saveError) return { tone: 'error', text: '保存失败：浏览器存储不可用或已满', short: '未保存' };
  if (ui.saving) return { tone: 'busy', text: '正在保存…', short: '保存中…' };
  if (ui.savedAt) return { tone: 'ok', text: `已保存到本机 ${savedTime.value}`, short: `已保存 ${savedTime.value}` };
  return { tone: 'idle', text: '', short: '' };
});

function showHelp() {
  toast('双击或按 F2 编辑；以 = 开头输入公式；Ctrl+C / V 复制粘贴；Delete 清空内容', 3200);
  focusGrid();
}

// ---------- 文件菜单：导入 CSV / .xlsx，导出当前表 CSV / 整个工作簿 .xlsx ----------
const menuOpen = ref(false);
const menuWrap = ref(null);
const csvInput = ref(null);
const xlsxInput = ref(null);
const xlsxOpenInput = ref(null);

function closeMenu() {
  menuOpen.value = false;
}

// ---------- 工作簿级确认：新建空白 / 重置示例 / 打开整本 .xlsx 替换 ----------
const confirmInfo = computed(() => {
  const kind = ui.wbConfirm;
  if (kind === 'new') {
    return {
      title: '新建空白工作簿',
      message: '将清空当前工作簿的全部内容，新建一个只有空白工作表的「未命名表格」。新建后不能撤销回当前内容。',
      ok: '新建空白工作簿',
      icon: 'fileNew',
    };
  }
  if (kind === 'demo') {
    return {
      title: '重置为示例工作簿',
      message: '将用示例「家庭预算」替换当前工作簿的全部内容，重置后不能撤销回当前内容。',
      ok: '重置为示例',
      icon: 'refresh',
    };
  }
  if (kind === 'open') {
    return {
      title: '打开工作簿',
      message: '将用所选 .xlsx 文件替换当前工作簿的全部内容（不是追加为工作表），打开后不能撤销回当前内容。',
      ok: '选择 .xlsx 文件…',
      icon: 'folderOpen',
    };
  }
  return null;
});

function startConfirm(kind) {
  closeMenu();
  requestWorkbookConfirm(kind);
}

function onConfirmCancel() {
  cancelWorkbookConfirm();
  focusGrid();
}

function onConfirmOk() {
  const kind = ui.wbConfirm;
  cancelWorkbookConfirm();
  if (kind === 'new') {
    newWorkbook();
    toast('已新建空白工作簿');
    focusGrid();
  } else if (kind === 'demo') {
    resetDemoWorkbook();
    toast('已重置为示例工作簿');
    focusGrid();
  } else if (kind === 'open') {
    const input = xlsxOpenInput.value;
    if (!input) return;
    input.value = '';
    input.click();
  }
}

function onConfirmMaskDown(e) {
  if (e.target === e.currentTarget) onConfirmCancel();
}

function onConfirmKey(e) {
  if (e.key === 'Escape') {
    e.stopPropagation();
    onConfirmCancel();
  }
}

function onDocPointerDown(e) {
  if (menuOpen.value && menuWrap.value && !menuWrap.value.contains(e.target)) menuOpen.value = false;
}
// 文件菜单打开时第一次 Esc 只关菜单：阻止继续传播，避免同一次按键把查找栏也一起关掉
function onDocKey(e) {
  if (e.key === 'Escape' && ui.wbConfirm) {
    cancelWorkbookConfirm();
    e.stopImmediatePropagation();
    return;
  }
  if (e.key === 'Escape' && menuOpen.value) {
    menuOpen.value = false;
    e.stopImmediatePropagation();
  }
}
// 向 bridge 登记“关闭文件菜单”：打开查找栏（按钮 / Ctrl+F / Ctrl+H）前由 dismissPanels() 调用
let unregisterPanelCloser = null;
onMounted(() => {
  window.addEventListener('pointerdown', onDocPointerDown, true);
  window.addEventListener('keydown', onDocKey);
  unregisterPanelCloser = registerPanelCloser(() => {
    if (!menuOpen.value) return false;
    menuOpen.value = false;
    return true;
  });
});
onUnmounted(() => {
  window.removeEventListener('pointerdown', onDocPointerDown, true);
  window.removeEventListener('keydown', onDocKey);
  if (unregisterPanelCloser) {
    unregisterPanelCloser();
    unregisterPanelCloser = null;
  }
});

function runExport(kind) {
  closeMenu();
  try {
    if (kind === 'csv') {
      const out = exportCSV();
      if (!out) return;
      downloadBlob(out.filename, out.content, 'text/csv;charset=utf-8');
      toast(`已导出 ${out.filename}`);
    } else {
      const out = exportXLSX();
      downloadBlob(out.filename, out.bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      toast(`已导出 ${out.filename}`);
    }
  } catch {
    toast(kind === 'csv' ? '导出 CSV 失败' : '导出 .xlsx 失败');
  }
  focusGrid();
}

// 先清空 input 的旧值，这样连续两次选同一个文件也能触发 change
function pickFile(kind) {
  closeMenu();
  const input = kind === 'csv' ? csvInput.value : kind === 'xlsx' ? xlsxInput.value : xlsxOpenInput.value;
  if (!input) return;
  input.value = '';
  input.click();
}

async function onCsvFile(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    importCSV(await file.text(), file.name);
  } catch {
    toast('读取 CSV 文件失败');
  }
  focusGrid();
}

async function onXlsxFile(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    importXLSX(await file.arrayBuffer(), file.name);
  } catch {
    toast('读取 .xlsx 文件失败');
  }
  focusGrid();
}

// 打开整本 .xlsx：替换当前工作簿
async function onXlsxOpenFile(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const n = openWorkbookXLSX(await file.arrayBuffer(), file.name);
    if (n) toast(`已打开「${state.title}」，共 ${n} 张工作表`);
  } catch {
    toast('读取 .xlsx 文件失败');
  }
  focusGrid();
}
</script>

<template>
  <header class="topbar">
    <div class="flex items-center gap-9px min-w-0 flex-1">
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18">
          <path d="M4 4h16v16H4z" fill="none" stroke="currentColor" stroke-width="1.8" />
          <path d="M4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16" stroke="currentColor" stroke-width="1.2" />
          <rect x="4" y="4" width="5.3" height="5.3" fill="#f2b84b" />
        </svg>
      </span>
      <span class="brand-name">格纸</span>
      <span class="hidden sm:block w-1px h-18px bg-line shrink-0" aria-hidden="true"></span>
      <input
        v-model="titleDraft"
        class="title-input"
        maxlength="60"
        aria-label="表格标题"
        spellcheck="false"
        autocomplete="off"
        @blur="commitTitle"
        @keydown="onTitleKey"
      />
    </div>

    <div class="flex items-center gap-4px shrink-0">
      <div ref="menuWrap" class="relative">
        <button
          type="button"
          class="icon-btn file-btn"
          :class="{ 'is-open': menuOpen }"
          title="导入或导出文件"
          aria-label="文件"
          aria-haspopup="menu"
          :aria-expanded="menuOpen"
          @mousedown.prevent
          @click="menuOpen = !menuOpen"
        >
          <Icon name="file" :size="17" />
          <span class="file-btn-label">文件</span>
        </button>
        <div v-if="menuOpen" class="top-panel min-w-224px" role="menu" aria-label="导入导出">
          <button type="button" class="fmt-item wb-menu-new" role="menuitem" @mousedown.prevent @click="startConfirm('new')">
            <span class="w-16px inline-flex justify-center text-accent"><Icon name="fileNew" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">新建空白工作簿…</span>
          </button>
          <button type="button" class="fmt-item wb-menu-demo" role="menuitem" @mousedown.prevent @click="startConfirm('demo')">
            <span class="w-16px inline-flex justify-center text-accent"><Icon name="refresh" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">重置为示例工作簿…</span>
          </button>
          <button type="button" class="fmt-item wb-menu-open" role="menuitem" @mousedown.prevent @click="startConfirm('open')">
            <span class="w-16px inline-flex justify-center text-accent"><Icon name="folderOpen" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">打开工作簿 (.xlsx)…</span>
            <span class="text-11px text-ink-3">替换当前</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="fmt-item" role="menuitem" @mousedown.prevent @click="pickFile('csv')">
            <span class="w-16px inline-flex justify-center text-accent"><Icon name="upload" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">导入 CSV…</span>
            <span class="text-11px text-ink-3">新建工作表</span>
          </button>
          <button type="button" class="fmt-item" role="menuitem" @mousedown.prevent @click="pickFile('xlsx')">
            <span class="w-16px inline-flex justify-center text-accent"><Icon name="upload" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">导入 Excel (.xlsx)…</span>
            <span class="text-11px text-ink-3">新建工作表</span>
          </button>
          <div class="tb-panel-rule" aria-hidden="true"></div>
          <button type="button" class="fmt-item" role="menuitem" @mousedown.prevent @click="runExport('csv')">
            <span class="w-16px inline-flex justify-center text-accent"><Icon name="download" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">导出当前工作表 CSV</span>
          </button>
          <button type="button" class="fmt-item" role="menuitem" @mousedown.prevent @click="runExport('xlsx')">
            <span class="w-16px inline-flex justify-center text-accent"><Icon name="download" :size="16" :stroke="1.8" /></span>
            <span class="flex-1 text-left">导出工作簿 .xlsx</span>
          </button>
        </div>
        <input ref="csvInput" type="file" accept=".csv,text/csv,text/plain" class="hidden" data-testid="csv-input" @change="onCsvFile" />
        <input ref="xlsxInput" type="file" accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroEnabled.12" class="hidden" data-testid="xlsx-input" @change="onXlsxFile" />
        <input ref="xlsxOpenInput" type="file" accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroEnabled.12" class="hidden" data-testid="xlsx-open-input" @change="onXlsxOpenFile" />
      </div>

      <span v-if="status.text" class="save-status" :class="'is-' + status.tone" role="status" aria-live="polite">
        <i class="save-dot" aria-hidden="true"></i>
        <span class="hidden md:inline">{{ status.text }}</span>
        <span class="md:hidden">{{ status.short }}</span>
      </span>
      <button type="button" class="icon-btn" title="使用提示" aria-label="使用提示" @mousedown.prevent @click="showHelp">
        <Icon name="help" :size="17" />
      </button>
    </div>

    <div v-if="confirmInfo" class="dc-mask" @pointerdown="onConfirmMaskDown">
      <div
        class="dc-dialog wb-confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label="确认操作"
        tabindex="-1"
        @keydown="onConfirmKey"
      >
        <h2 class="dc-title wb-confirm-title">
          <span class="wb-confirm-ico" aria-hidden="true"><Icon :name="confirmInfo.icon" :size="17" /></span>
          {{ confirmInfo.title }}
        </h2>
        <p class="dc-note wb-confirm-msg">{{ confirmInfo.message }}</p>
        <footer class="dv-foot">
          <button type="button" class="dv-btn wb-confirm-cancel" @click="onConfirmCancel">取消</button>
          <button type="button" class="dv-btn dv-ok wb-confirm-ok" @click="onConfirmOk">{{ confirmInfo.ok }}</button>
        </footer>
      </div>
    </div>
  </header>
</template>
