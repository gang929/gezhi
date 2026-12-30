<script setup>
// 查找与替换栏：停靠在公式栏下方、网格上方，随应用外壳占据正常布局高度（不遮挡网格）。
// 只负责视图与键盘 / 输入法细节；查询词、替换词、选项、范围、内容类型、命中与游标都在 store 的 find 状态里。
// 只在 find.open 时由 App.vue 挂载 / 卸载，不存任何业务状态的本地副本。
import { ref, computed, watch, nextTick } from 'vue';
import {
  find,
  findStatus,
  findHits,
  findResults,
  findAlt,
  canFind,
  canReplace,
  setFindQuery,
  setFindReplacement,
  setFindOption,
  setFindScope,
  setFindContent,
  setFindMode,
  findStep,
  jumpFindHit,
  replaceCurrent,
  replaceAllMatches,
  closeFind,
  recordFindHistory,
  useFindHistory,
  clearFindHistory,
  toggleFindList,
  toggleFindHistory,
  useFindAlt,
} from '../stores/workbook.js';
import { colName } from '../core/utils.js';
import Icon from './Icon.vue';

const queryEl = ref(null);
const replaceEl = ref(null);

// 范围 / 内容提示文案：默认值与首版完全一致（仅当前工作表 · 仅直接录入内容，不含公式）
const SCOPE_TEXT = { sheet: '仅当前工作表', selection: '仅所选范围', workbook: '整个工作簿' };
const CONTENT_TEXT = {
  values: '仅直接录入内容，不含公式',
  formulas: '仅公式原文（以 = 开头）',
  results: '公式与数值的显示结果',
};
// 当前内容类型下 0 命中时，提示其他内容类型里的命中数（点击切换）
const ALT_TEXT = { results: '结果内容', formulas: '公式原文', values: '值' };
const scopeText = computed(() => {
  let scope = SCOPE_TEXT[find.scope] || SCOPE_TEXT.sheet;
  if (find.scope === 'selection' && find.range) {
    scope += ` ${colName(find.range.c1)}${find.range.r1 + 1}:${colName(find.range.c2)}${find.range.r2 + 1}`;
  }
  const content = CONTENT_TEXT[find.content] || CONTENT_TEXT.values;
  return `${scope} · ${content}`;
});

// 替换模式切换按钮：只切换模式，不清查询、不改选区与焦点
function toggleReplaceMode() {
  setFindMode(find.mode === 'replace' ? 'find' : 'replace');
}

// 通配符 / 正则按钮：互斥开关
function togglePattern(key) {
  setFindOption(key, !find[key]);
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

// 查找框：Enter = 下一个，Shift+Enter = 上一个（Enter 时把当前查询记入历史，即使没有命中）
function onQueryKey(e) {
  if (isComposingKey(e)) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    recordFindHistory();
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

      <button
        v-if="findAlt"
        type="button"
        class="find-btn find-alt"
        :title="`当前「内容」类型下没有匹配，「${ALT_TEXT[findAlt.content]}」里有 ${findAlt.count} 个，点击切换并定位第一个`"
        @click="useFindAlt()"
      >
        <Icon name="search" :size="14" :stroke="2" />
        <span>{{ ALT_TEXT[findAlt.content] }}中有 {{ findAlt.count }} 个匹配，点击定位</span>
      </button>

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

    <div class="find-row find-row-tools">
      <div class="find-patterns" role="group" aria-label="匹配模式">
        <button
          type="button"
          class="find-chip find-wildcard"
          :class="{ 'is-on': find.wildcard }"
          :aria-pressed="find.wildcard ? 'true' : 'false'"
          title="通配符：* 任意多个字符、? 单个字符、~ 转义下一个字符"
          @click="togglePattern('wildcard')"
        >
          通配符
        </button>
        <button
          type="button"
          class="find-chip find-regex"
          :class="{ 'is-on': find.regex }"
          :aria-pressed="find.regex ? 'true' : 'false'"
          title="正则：JavaScript 正则表达式（与通配符互斥）"
          @click="togglePattern('regex')"
        >
          正则
        </button>
      </div>

      <label class="find-select-wrap">
        <span class="find-select-label">范围</span>
        <select class="find-select find-scope-select" aria-label="查找范围" :value="find.scope" @change="setFindScope($event.target.value)">
          <option value="sheet">当前工作表</option>
          <option value="selection">所选范围</option>
          <option value="workbook">整个工作簿</option>
        </select>
      </label>

      <label class="find-select-wrap">
        <span class="find-select-label">内容</span>
        <select class="find-select find-content-select" aria-label="查找内容类型" :value="find.content" @change="setFindContent($event.target.value)">
          <option value="values">值（常量原文）</option>
          <option value="formulas">公式原文</option>
          <option value="results">结果内容</option>
        </select>
      </label>

      <button
        type="button"
        class="find-btn find-list-toggle"
        :class="{ 'is-on': find.showList }"
        :aria-expanded="find.showList ? 'true' : 'false'"
        title="展开 / 收起查找结果列表"
        @click="toggleFindList()"
      >
        结果列表<span v-if="findHits.length" class="find-count">{{ findHits.length }}</span>
      </button>

      <button
        type="button"
        class="find-btn find-history-toggle"
        :class="{ 'is-on': find.showHistory }"
        :aria-expanded="find.showHistory ? 'true' : 'false'"
        title="展开 / 收起查找历史"
        @click="toggleFindHistory()"
      >
        历史<span v-if="find.history.length" class="find-count">{{ find.history.length }}</span>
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

    <p class="find-scope">{{ scopeText }}</p>

    <div v-if="find.showHistory" class="find-history" role="group" aria-label="查找历史">
      <p v-if="!find.history.length" class="find-history-empty">暂无查找历史</p>
      <template v-else>
        <button
          v-for="(item, i) in find.history"
          :key="'fh-' + i"
          type="button"
          class="find-history-item"
          @click="useFindHistory(item)"
        >
          {{ item }}
        </button>
        <button type="button" class="find-history-clear" @click="clearFindHistory()">清空历史</button>
      </template>
    </div>

    <div v-if="find.showList" class="find-list" role="listbox" aria-label="查找结果">
      <p v-if="!findResults.items.length" class="find-list-empty">暂无匹配项</p>
      <template v-else>
        <button
          v-for="item in findResults.items"
          :key="item.sheetId + '!' + item.key"
          type="button"
          class="find-result"
          :class="{ 'is-current': item.current }"
          role="option"
          :aria-selected="item.current ? 'true' : 'false'"
          @click="jumpFindHit(item.index)"
        >
          <span class="find-result-addr">{{ item.sheetName }}!{{ item.address }}</span>
          <span class="find-result-text">{{ item.text }}</span>
          <span v-if="item.count > 1" class="find-result-count">×{{ item.count }}</span>
        </button>
        <p v-if="findResults.truncated" class="find-list-more">
          仅显示前 {{ findResults.items.length }} 项，共 {{ findResults.total }} 个单元格
        </p>
      </template>
    </div>
  </section>
</template>
