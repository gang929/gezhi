<script setup>
// 顶栏：品牌、可重命名的表格标题、本机保存状态
import { ref, computed, watch } from 'vue';
import { state, ui, setTitle, toast } from '../stores/workbook.js';
import { focusGrid } from '../core/bridge.js';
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
      <span v-if="status.text" class="save-status" :class="'is-' + status.tone" role="status" aria-live="polite">
        <i class="save-dot" aria-hidden="true"></i>
        <span class="hidden md:inline">{{ status.text }}</span>
        <span class="md:hidden">{{ status.short }}</span>
      </span>
      <button type="button" class="icon-btn" title="使用提示" aria-label="使用提示" @mousedown.prevent @click="showHelp">
        <Icon name="help" :size="17" />
      </button>
    </div>
  </header>
</template>
