<script setup>
// 公式编辑辅助面板（全局只有一个，挂在 App 里，用固定定位贴在当前编辑器下方）：
// 1) 自动补全列表（函数名 / 定义名称，上下键选择，Tab / Enter 或点击接受）；
// 2) 当前函数的参数提示（高亮正在输入的第几个参数）；
// 3) 光标旁括号的配对片段。
import { computed } from 'vue';
import { assist, applyAssist, setAssistIndex } from '../core/assist.js';

const panelStyle = computed(() => {
  if (typeof window === 'undefined') return {};
  const r = assist.rect;
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  const width = Math.max(300, Math.min(560, r && r.width ? r.width : 420));
  const left = Math.max(8, Math.min(r ? r.left : 80, vw - width - 8));
  const rows = assist.completion ? Math.min(6, assist.completion.items.length) : 0;
  const estH = 16 + rows * 30 + (assist.hint ? 54 : 0) + (assist.bracket ? 30 : 0);
  let top = (r ? r.bottom : 88) + 4;
  if (top + estH > vh - 8) top = Math.max(8, (r ? r.top : 90) - estH - 4);
  return { left: left + 'px', top: top + 'px', width: width + 'px' };
});

const curItem = computed(() => (assist.completion ? assist.completion.items[assist.index] || null : null));

const bracketText = computed(() => {
  const b = assist.bracket;
  if (!b) return '';
  if (b.unmatched) return '( … 未找到配对的括号';
  return `( ${b.inner}${b.truncated ? '…' : ''} )`;
});
</script>

<template>
  <div
    v-if="assist.visible"
    class="fa-panel"
    :class="'fa-' + assist.kind"
    :style="panelStyle"
    role="listbox"
    aria-label="公式编辑辅助"
    @mousedown.prevent
  >
    <div v-if="assist.completion" class="fa-completion" role="group" aria-label="补全候选">
      <button
        v-for="(it, i) in assist.completion.items"
        :key="it.kind + ':' + it.label"
        type="button"
        class="fa-item"
        :class="{ 'is-cur': i === assist.index }"
        role="option"
        :aria-selected="i === assist.index"
        :title="it.desc"
        @mousedown.prevent="applyAssist(it)"
        @mouseenter="setAssistIndex(i)"
      >
        <span class="fa-item-kind" :class="'is-' + it.kind" aria-hidden="true">{{ it.kind === 'fn' ? 'fx' : '名' }}</span>
        <span class="fa-item-body">
          <span class="fa-item-label">{{ it.label }}</span>
          <span class="fa-item-sig">{{ it.sig }}</span>
        </span>
        <span class="fa-item-cat">{{ it.cat }}</span>
      </button>
    </div>

    <div v-if="assist.hint" class="fa-hint" aria-live="polite">
      <div class="fa-sig">
        <span class="fa-fn">{{ assist.hint.name }}</span>(<template v-for="(a, i) in assist.hint.args" :key="i"><span v-if="i" class="fa-sep">, </span><span class="fa-arg" :class="{ 'is-cur': i === assist.hint.index }">{{ a }}</span></template>)
      </div>
      <div class="fa-desc">
        {{ assist.hint.desc }}<span class="fa-cat"> · {{ assist.hint.cat }}函数</span>
      </div>
    </div>

    <div v-if="assist.bracket" class="fa-bracket" :class="{ 'is-unmatched': assist.bracket.unmatched }">
      <span class="fa-bracket-tag">{{ assist.bracket.unmatched ? '括号未配对' : '括号配对' }}</span>
      <span class="fa-bracket-text">{{ bracketText }}</span>
    </div>

    <div v-if="assist.completion" class="fa-tip">
      <span>↑↓ 选择</span><span>Tab / Enter 接受</span><span>Esc 收起</span>
      <span v-if="curItem && curItem.kind === 'fn'" class="fa-tip-desc">{{ curItem.desc }}</span>
    </div>
  </div>
</template>
