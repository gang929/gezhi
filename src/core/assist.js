// 公式编辑辅助的运行时：把「公式栏 / 行内编辑器」和「辅助面板」连起来。
// 分析逻辑在 formulaAssist.js（纯函数），这里只保留当前编辑器元素、最近一次分析结果和补全选中项。
import { reactive } from 'vue';
import { analyzeFormula } from './formulaAssist.js';
import { state } from '../stores/workbook.js';

export const assist = reactive({
  visible: false, // 面板是否显示
  kind: '', // 'bar'（公式栏）| 'grid'（行内编辑器）
  rect: null, // 编辑器在视口中的位置 { left, top, bottom, width }
  text: '',
  caret: 0,
  hint: null, // { name, index, args, desc, cat }
  bracket: null, // { open, close, inner, truncated } | { unmatched, open, close }
  completion: null, // { start, prefix, items: [...] }
  index: 0, // 当前高亮的补全项
  inString: false,
});

let editorEl = null;

function rectOf(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return null;
  const r = el.getBoundingClientRect();
  if (!r || (!r.width && !r.height)) return null;
  return { left: r.left, top: r.top, bottom: r.bottom, width: r.width };
}

// 重新分析编辑器当前文本与光标位置，更新面板内容
export function updateAssist(text, caret, kind = null, el = null) {
  if (el) {
    editorEl = el;
    if (kind) assist.kind = kind;
  }
  const src = String(text ?? '');
  const pos = Math.max(0, Math.min(typeof caret === 'number' ? caret : src.length, src.length));
  const r = analyzeFormula(src, pos, state.names || []);
  assist.text = src;
  assist.caret = pos;
  assist.inString = r.inString;
  assist.bracket = r.bracket;
  assist.hint = r.inString ? null : r.hint;
  const prev = assist.completion;
  assist.completion = r.completion;
  if (!r.completion) {
    assist.index = 0;
  } else if (
    !prev ||
    prev.start !== r.completion.start ||
    prev.prefix !== r.completion.prefix ||
    prev.items.length !== r.completion.items.length ||
    prev.items[0].label !== r.completion.items[0].label
  ) {
    assist.index = 0;
  } else if (assist.index >= r.completion.items.length) {
    assist.index = 0;
  }
  assist.rect = rectOf(editorEl);
  assist.visible = !!(assist.completion || assist.hint || assist.bracket);
  return r;
}

// 记录当前正在编辑的元素（获得焦点 / 点击公式栏时调用）；还没输入内容时面板不显示
export function attachEditor(kind, el) {
  editorEl = el || null;
  if (kind) assist.kind = kind;
  assist.rect = rectOf(editorEl);
}

// 关闭面板并清空本次分析结果（编辑器失焦、提交编辑、取消编辑时调用）
export function closeAssist() {
  assist.visible = false;
  assist.hint = null;
  assist.bracket = null;
  assist.completion = null;
  assist.index = 0;
  assist.inString = false;
}

export function detachEditor(el) {
  if (el && editorEl && editorEl !== el) return;
  editorEl = null;
  closeAssist();
}

export function resetAssist() {
  editorEl = null;
  assist.visible = false;
  assist.kind = '';
  assist.rect = null;
  assist.text = '';
  assist.caret = 0;
  closeAssist();
}

// 移动补全高亮项（鼠标悬停 / 上下方向键）
export function setAssistIndex(i) {
  const comp = assist.completion;
  if (!comp || !comp.items.length) return false;
  const n = comp.items.length;
  assist.index = ((i % n) + n) % n;
  return true;
}

// 接受补全：把前缀替换成候选内容，写回编辑器并触发 input 事件（让 v-model / 草稿同步更新）
export function applyAssist(item = null) {
  const comp = assist.completion;
  const it = item || (comp && comp.items[assist.index]);
  if (!comp || !it) return false;
  const src = assist.text;
  const start = Math.max(0, Math.min(comp.start, src.length));
  const caret = Math.max(start, Math.min(assist.caret, src.length));
  const next = src.slice(0, start) + it.insert + src.slice(caret);
  const nextCaret = start + it.insert.length;
  const el = editorEl;
  if (el && 'value' in el) {
    try {
      el.focus({ preventScroll: true });
    } catch (e) {
      /* 忽略：元素已不在文档里 */
    }
    el.value = next;
    try {
      el.setSelectionRange(nextCaret, nextCaret);
    } catch (e) {
      /* 某些输入类型不支持 setSelectionRange */
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  updateAssist(next, nextCaret);
  return true;
}

// 编辑器中处理辅助面板的按键：返回 true 表示已处理（调用方应 preventDefault 并停止后续编辑快捷键）
export function assistKey(e) {
  if (!assist.visible) return false;
  const comp = assist.completion;
  if (comp && comp.items.length) {
    if (e.key === 'ArrowDown' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      setAssistIndex(assist.index + 1);
      return true;
    }
    if (e.key === 'ArrowUp' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      setAssistIndex(assist.index - 1);
      return true;
    }
    // Tab / Enter：接受当前高亮的补全项（补全列表只在正在输入名称时出现）
    if ((e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) || (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey)) {
      return applyAssist();
    }
    // Esc：先收起补全列表，不退出编辑
    if (e.key === 'Escape') {
      assist.completion = null;
      assist.index = 0;
      if (!assist.hint && !assist.bracket) assist.visible = false;
      return true;
    }
  }
  return false;
}
