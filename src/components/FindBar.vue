<script setup>
// 查找与替换栏：停靠在公式栏下方、网格上方，随应用外壳占据正常布局高度（不遮挡网格）。
// 只负责视图与键盘 / 输入法细节；查询词、替换词、选项、命中与游标都在 store 的 find 状态里。
// 只在 find.open 时由 App.vue 挂载 / 卸载，不存任何业务状态的本地副本。
import { ref, watch, nextTick } from 'vue';
import {
  find,
  findStatus,
  canFind,
  canReplace,
  setFindQuery,
  setFindReplacement,
  setFindOption,
  setFindMode,
  findStep,
  replaceCurrent,
  replaceAllMatches,
  closeFind,
} from '../stores/workbook.js';
import Icon from './Icon.vue';

const queryEl = ref(null);
const replaceEl = ref(null);

// 替换模式切换按钮：只切换模式，不清查询、不改选区与焦点
function toggleReplaceMode() {
  setFindMode(find.mode === 'replace' ? 'find' : 'replace');
}

// ---------- 查找框：单向 :value + 输入法组词处理 ----------
// 组词期间不把拼音 / 中间态写进 find.query（不重算、不闪「未找到」）；确认候选后只更新一次。
function onQueryInput(e) {
  if (find.composing || (e && e.isComposing)) return;
  setFindQuery(e.target.value);
}
function onCompositionStart() {
  find.composing = true;
}
function onCompositionEnd(e) {
  find.composing = false;
  setFindQuery(e.target.value);
}

// 输入法组词中（或 keyCode 229）的按键交给输入法，不当作导航 / 替换 / 关闭
function isComposingKey(e) {
  return find.composing || e.isComposing || e.keyCode === 229;
}

// 查找框：Enter = 下一个，Shift+Enter = 上一个
function onQueryKey(e) {
  if (isComposingKey(e)) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    if (e.shiftKey) findStep(-1);
    else findStep(1);
  }
}

// 替换框：Enter = 替换当前（Shift+Enter 不做定位，避免未定义的语义）
function onReplaceKey(e) {
  if (isComposingKey(e)) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    replaceCurrent();
  }
}

// 栏内 Esc：关闭查找栏并把焦点还给网格；Ctrl+F / Ctrl+H 统一交给 App 的 window 监听
function onBarKeydown(e) {
  if (isComposingKey(e)) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeFind();
  }
}

// 聚焦请求：openFind / 全局快捷键写入 find.focusRequest，这里只负责落到 DOM 上并全选已有文本。
// v-if 首次挂载时 immediate 能接住打开前写入的请求；flush: 'post' 保证在 DOM 更新之后执行。
watch(
  () => find.focusRequest && find.focusRequest.nonce,
  async () => {
    const req = find.focusRequest;
    if (!req || !find.open) return;
    await nextTick();
    if (!find.open) return;
    const useReplace = req.target === 'replace' && find.mode === 'replace';
    const el = (useReplace ? replaceEl.value : queryEl.value) || queryEl.value;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (typeof el.select === 'function') el.select();
  },
  { immediate: true, flush: 'post' }
);
</script>

<template>
  <section
    v-if="find.open"
    class="find-bar"
    :class="{ 'is-replace': find.mode === 'replace' }"
    role="search"
    aria-label="查找与替换"
    @keydown="onBarKeydown"
  >
    <div class="find-row find-row-main">
      <input
        id="find-query"
        ref="queryEl"
        class="find-input find-query"
        type="text"
        aria-label="查找内容"
        placeholder="查找内容"
        :value="find.query"
        autocomplete="off"
        spellcheck="false"
        @input="onQueryInput"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
        @keydown="onQueryKey"
      />

      <div class="find-actions find-actions-nav">
        <button type="button" class="find-btn find-prev" aria-label="上一个" title="上一个（Shift+Enter）" :disabled="!canFind" @click="findStep(-1)">
          <span class="find-arrow find-arrow-up" aria-hidden="true"><Icon name="chevronDown" :size="15" :stroke="2" /></span>
          <span class="find-btn-text">上一个</span>
        </button>
        <button type="button" class="find-btn find-next" aria-label="下一个" title="下一个（Enter）" :disabled="!canFind" @click="findStep(1)">
          <span class="find-arrow find-arrow-down" aria-hidden="true"><Icon name="chevronDown" :size="15" :stroke="2" /></span>
          <span class="find-btn-text">下一个</span>
        </button>
      </div>

      <button
        type="button"
        class="find-btn find-mode-toggle"
        :class="{ 'is-on': find.mode === 'replace' }"
        :aria-expanded="find.mode === 'replace'"
        :aria-label="find.mode === 'replace' ? '收起替换' : '替换'"
        :title="find.mode === 'replace' ? '收起替换行' : '展开替换行（Ctrl+H）'"
        @click="toggleReplaceMode"
      >
        {{ find.mode === 'replace' ? '收起替换' : '替换' }}
      </button>

      <p class="find-status" role="status" aria-live="polite" aria-atomic="true">{{ findStatus }}</p>

      <div class="find-options" role="group" aria-label="查找选项">
        <label class="find-check">
          <input type="checkbox" class="find-case" :checked="find.caseSensitive" @change="setFindOption('caseSensitive', $event.target.checked)" />
          <span>区分大小写</span>
        </label>
        <label class="find-check">
          <input type="checkbox" class="find-whole" :checked="find.wholeCell" @change="setFindOption('wholeCell', $event.target.checked)" />
          <span>匹配整个单元格内容</span>
        </label>
      </div>

      <button type="button" class="find-btn find-close" aria-label="关闭查找栏" title="关闭查找栏（Esc）" @click="closeFind()">
        <Icon name="close" :size="16" />
      </button>
    </div>

    <div v-if="find.mode === 'replace'" class="find-row find-row-replace">
      <input
        id="find-replace"
        ref="replaceEl"
        class="find-input find-replace-input"
        type="text"
        aria-label="替换为"
        placeholder="替换为"
        :value="find.replacement"
        autocomplete="off"
        spellcheck="false"
        @input="setFindReplacement($event.target.value)"
        @keydown="onReplaceKey"
      />
      <div class="find-actions find-actions-replace">
        <button type="button" class="find-btn find-replace-one" :disabled="!canReplace" @click="replaceCurrent()">替换</button>
        <button type="button" class="find-btn find-replace-all" :disabled="!canReplace" @click="replaceAllMatches()">全部替换</button>
      </div>
    </div>

    <p class="find-scope">仅当前工作表 · 仅直接录入内容，不含公式</p>
  </section>
</template>
