// @vitest-environment happy-dom
// 查找与替换：FindBar / Toolbar / App 的组件与键盘测试（happy-dom）。
// 必须静态 import 同一份 Vue 与 store（不能 vi.resetModules()），每个用例用内存 localStorage + initWorkbook 重置 store。
// 需求依据：docs/iterations/find-replace/01-requirements.md（R1/R2/R3/R4/R6/R8/R10/R11 可测部分）。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import * as S from '../src/stores/workbook.js';
import FindBar from '../src/components/FindBar.vue';
import Toolbar from '../src/components/Toolbar.vue';
import App from '../src/App.vue';

function makeStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    clear: () => map.clear(),
  };
}

function freshStore() {
  Object.defineProperty(globalThis, 'localStorage', { value: makeStorage(), configurable: true, writable: true });
  S.initWorkbook();
}

const mounted = [];

function mountComp(comp, { before } = {}) {
  freshStore();
  if (before) before();
  const wrapper = mount(comp, { attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
}

function mountApp(before) {
  return mountComp(App, { before });
}

// 等待 Vue 更新与 nextTick 链（focusRequest / closeFind 的 focusGrid 都在 nextTick 里）
async function settle(times = 4) {
  for (let i = 0; i < times; i++) await nextTick();
}

// 在元素上派发真实可取消的 keydown（冒泡到 window），返回事件本身以便检查 defaultPrevented
function press(el, init) {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(ev);
  return ev;
}

const statusText = (w) => w.find('.find-status').text();

beforeEach(() => {
  document.body.innerHTML = '';
  for (const [prop, value] of [
    ['clientWidth', 800],
    ['clientHeight', 500],
  ]) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
});

afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
  document.body.innerHTML = '';
  delete globalThis.localStorage;
});

// =====================================================================
// 一、入口、结构与无障碍（R1 / R2 / R11）
// =====================================================================
describe('工具栏入口与查找栏结构', () => {
  it('App：工具栏「查找与替换」按钮可开关查找栏，aria-pressed 同步，关闭后焦点回网格', async () => {
    const w = mountApp();
    await settle();
    const toggle = w.find('.toolbar .find-toggle');
    expect(toggle.exists()).toBe(true);
    expect(toggle.attributes('type')).toBe('button');
    expect(toggle.attributes('aria-label')).toBe('查找与替换');
    expect(toggle.attributes('title')).toContain('Ctrl+F');
    expect(toggle.attributes('title')).toContain('Ctrl+H');
    expect(toggle.attributes('aria-pressed')).toBe('false');
    expect(w.find('.find-bar').exists()).toBe(false);

    await toggle.trigger('click');
    await settle();
    expect(S.find.open).toBe(true);
    expect(toggle.attributes('aria-pressed')).toBe('true');
    expect(w.find('.find-bar').exists()).toBe(true);
    expect(document.activeElement).toBe(w.find('#find-query').element);

    await toggle.trigger('click');
    await settle();
    expect(S.find.open).toBe(false);
    expect(toggle.attributes('aria-pressed')).toBe('false');
    expect(w.find('.find-bar').exists()).toBe(false);
    expect(document.activeElement).toBe(w.find('.grid-scroll').element);
    // 开关查找栏不写单元格，也不产生历史
    expect(S.history.canUndo).toBe(false);
    expect(S.state.cells.A1.raw).toBe('项目');
  });

  it('App：查找栏紧跟在公式栏之后、网格之前（DOM 结构顺序）', async () => {
    const w = mountApp(() => S.openFind('find'));
    await settle();
    const fb = w.find('.formula-bar').element;
    const find = w.find('.find-bar').element;
    const grid = w.find('.grid-wrap').element;
    expect(find.previousElementSibling).toBe(fb);
    expect(find.nextElementSibling).toBe(grid);
    expect(fb.compareDocumentPosition(find) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(find.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // 不引入第二条查找栏
    expect(w.findAll('.find-bar')).toHaveLength(1);
    expect(w.find('.find-bar').attributes('role')).toBe('search');
    expect(w.find('.find-bar').attributes('aria-label')).toBe('查找与替换');
  });

  it('App：打开查找栏前收起工具栏下拉面板；查找栏打开后仍可再打开面板（互不关闭）', async () => {
    const w = mountApp();
    await settle();
    const cellsBtn = w.find('.toolbar button[aria-label="插入或删除行列"]');
    await cellsBtn.trigger('click');
    expect(w.find('.toolbar .tb-panel').exists()).toBe(true);

    // 面板开着时点「查找与替换」：面板收起、查找栏打开
    await w.find('.toolbar .find-toggle').trigger('click');
    await settle();
    expect(w.find('.toolbar .tb-panel').exists()).toBe(false);
    expect(S.find.open).toBe(true);

    // 查找栏开着时打开工具栏面板：查找栏不关闭
    await cellsBtn.trigger('click');
    await settle();
    expect(w.find('.toolbar .tb-panel').exists()).toBe(true);
    expect(S.find.open).toBe(true);
    expect(w.find('.find-bar').exists()).toBe(true);
  });

  it('Toolbar 单独挂载：打开下拉面板后点查找按钮，面板收起、查找栏打开；按钮状态反映 find.open', async () => {
    const w = mountComp(Toolbar);
    await settle();
    const toggle = w.find('.find-toggle');
    expect(toggle.attributes('aria-pressed')).toBe('false');
    await w.find('button[aria-label="插入或删除行列"]').trigger('click');
    expect(w.find('.tb-panel').exists()).toBe(true);
    await toggle.trigger('click');
    await settle();
    expect(S.find.open).toBe(true);
    expect(w.find('.tb-panel').exists()).toBe(false);
    expect(toggle.attributes('aria-pressed')).toBe('true');
    await toggle.trigger('click');
    await settle();
    expect(S.find.open).toBe(false);
    expect(toggle.attributes('aria-pressed')).toBe('false');
  });

  it('FindBar：五个控件有可读名称，按钮均为 type=button，状态区始终在 DOM，范围提示可见', async () => {
    const w = mountComp(FindBar, { before: () => S.openFind('find') });
    await settle();
    expect(w.find('input[aria-label="查找内容"]').exists()).toBe(true);
    expect(w.find('#find-query').attributes('placeholder')).toBe('查找内容');
    expect(w.find('button[aria-label="上一个"]').attributes('type')).toBe('button');
    expect(w.find('button[aria-label="下一个"]').attributes('type')).toBe('button');
    const modeBtn = w.find('.find-mode-toggle');
    expect(modeBtn.attributes('aria-label')).toBe('替换');
    expect(modeBtn.attributes('aria-expanded')).toBe('false');
    expect(modeBtn.attributes('type')).toBe('button');
    expect(w.find('button[aria-label="关闭查找栏"]').attributes('type')).toBe('button');
    // 两个复选框的可读名称来自 label 文本
    expect(w.find('label.find-check:has(.find-case)').text()).toContain('区分大小写');
    expect(w.find('label.find-check:has(.find-whole)').text()).toContain('匹配整个单元格内容');
    const checks = w.findAll('.find-options input[type="checkbox"]');
    expect(checks).toHaveLength(2);
    expect(checks[0].element.checked).toBe(false);
    expect(checks[1].element.checked).toBe(false);
    // 状态区：role=status 持久存在，空查询时为空文本，不是「未找到」
    const status = w.find('.find-status');
    expect(status.exists()).toBe(true);
    expect(status.attributes('role')).toBe('status');
    expect(status.text()).toBe('');
    // 范围提示：默认按「结果内容」查找
    expect(w.find('.find-content-select').element.value).toBe('results');
    expect(w.find('.find-scope').text()).toBe('仅当前工作表 · 公式与数值的显示结果');
    // 查找模式不显示替换行
    expect(w.find('.find-row-replace').exists()).toBe(false);
    expect(w.find('#find-replace').exists()).toBe(false);
    expect(w.text()).not.toContain('全部替换');
  });

  it('FindBar：空查询 / 无命中时按钮禁用；有命中时上/下一个启用；替换按钮只在替换模式且命中时启用', async () => {
    const w = mountComp(FindBar, { before: () => S.openFind('find') });
    await settle();
    const prev = () => w.find('.find-prev');
    const next = () => w.find('.find-next');
    expect(prev().attributes('disabled')).toBeDefined();
    expect(next().attributes('disabled')).toBeDefined();

    // 无命中
    await w.find('#find-query').setValue('不存在的词');
    await nextTick();
    expect(statusText(w)).toBe('未找到匹配项');
    expect(prev().attributes('disabled')).toBeDefined();
    expect(next().attributes('disabled')).toBeDefined();
    // 无命中时按 Enter 不移动选区、不报错
    const before = { ...S.ui.anchor };
    await w.find('#find-query').trigger('keydown', { key: 'Enter' });
    expect(S.ui.anchor).toEqual(before);

    // 有命中（示例表「预算」出现在 B1 与 F2 两个常量格）
    await w.find('#find-query').setValue('预算');
    await nextTick();
    expect(statusText(w)).toBe('共 2 个单元格');
    expect(prev().attributes('disabled')).toBeUndefined();
    expect(next().attributes('disabled')).toBeUndefined();

    // 展开替换行：两个替换按钮可读、启用
    await w.find('.find-mode-toggle').trigger('click');
    await nextTick();
    expect(w.find('#find-replace').exists()).toBe(true);
    expect(w.find('#find-replace').attributes('aria-label')).toBe('替换为');
    const one = w.find('.find-replace-one');
    const all = w.find('.find-replace-all');
    expect(one.text()).toBe('替换');
    expect(all.text()).toBe('全部替换');
    expect(one.attributes('type')).toBe('button');
    expect(all.attributes('type')).toBe('button');
    expect(one.attributes('disabled')).toBeUndefined();
    expect(all.attributes('disabled')).toBeUndefined();

    // 改成无命中：替换按钮禁用，状态区仍为「未找到匹配项」
    await w.find('#find-query').setValue('xyz');
    await nextTick();
    expect(statusText(w)).toBe('未找到匹配项');
    expect(one.attributes('disabled')).toBeDefined();
    expect(all.attributes('disabled')).toBeDefined();
  });

  it('FindBar：查找/替换模式切换只显隐替换行，不改查询词、替换词、选项、反馈与状态文案', async () => {
    const w = mountComp(FindBar, {
      before: () => {
        S.openFind('find');
        S.setFindQuery('预算');
        S.setFindReplacement('开支');
        S.setFindOption('caseSensitive', true);
      },
    });
    await settle();
    expect(statusText(w)).toBe('共 2 个单元格');
    const modeBtn = w.find('.find-mode-toggle');
    await modeBtn.trigger('click');
    await nextTick();
    expect(modeBtn.attributes('aria-expanded')).toBe('true');
    expect(modeBtn.attributes('aria-label')).toBe('收起替换');
    expect(w.find('#find-replace').element.value).toBe('开支');
    expect(statusText(w)).toBe('共 2 个单元格');
    expect(w.find('.find-case').element.checked).toBe(true);
    expect(w.find('#find-query').element.value).toBe('预算');

    // 收起替换行
    await modeBtn.trigger('click');
    await nextTick();
    expect(modeBtn.attributes('aria-expanded')).toBe('false');
    expect(modeBtn.attributes('aria-label')).toBe('替换');
    expect(w.find('.find-row-replace').exists()).toBe(false);
    expect(w.find('#find-query').element.value).toBe('预算');
    expect(statusText(w)).toBe('共 2 个单元格');

    // 替换后的动作反馈在模式切换往返时保持不变
    S.setFindMode('replace');
    await nextTick();
    S.selectCell(5, 0);
    S.replaceCurrent(); // A? 参考点在第 6 行 → 第一个命中 B1 被替换为「开支 (¥)」
    await nextTick();
    expect(statusText(w)).toBe('已替换 1 个单元格（1 处）');
    await w.find('.find-mode-toggle').trigger('click'); // 收起
    await nextTick();
    expect(statusText(w)).toBe('已替换 1 个单元格（1 处）');
    await w.find('.find-mode-toggle').trigger('click'); // 再展开
    await nextTick();
    expect(statusText(w)).toBe('已替换 1 个单元格（1 处）');
    expect(w.find('#find-query').element.value).toBe('预算');
    expect(w.find('#find-replace').element.value).toBe('开支');
  });

  it('FindBar：区分大小写与整格匹配复选框把选项写回 store 并立即重算', async () => {
    const w = mountComp(FindBar, {
      before: () => {
        S.openFind('find');
        S.setFindQuery('alpha');
        const demo = S.state.cells;
        S.setRaw(20, 0, 'Alpha');
        S.setRaw(21, 0, 'alpha');
        S.setRaw(22, 0, 'alpha 2');
        void demo;
      },
    });
    await settle();
    expect(statusText(w)).toBe('共 3 个单元格');
    await w.find('.find-case').setValue(true);
    await nextTick();
    expect(S.find.caseSensitive).toBe(true);
    expect(statusText(w)).toBe('共 2 个单元格');
    await w.find('.find-whole').setValue(true);
    await nextTick();
    expect(S.find.wholeCell).toBe(true);
    expect(statusText(w)).toBe('共 1 个单元格');
    await w.find('.find-case').setValue(false);
    await nextTick();
    expect(statusText(w)).toBe('共 2 个单元格'); // alpha、Alpha 都整格相等
  });

  it('FindBar：focusRequest 聚焦并全选已有文本（查找框 / 替换框）', async () => {
    freshStore();
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    S.openFind('find', 'query');
    const w = mount(FindBar, { attachTo: document.body });
    mounted.push(w);
    await settle();
    const query = w.find('#find-query').element;
    expect(document.activeElement).toBe(query);
    expect([query.selectionStart, query.selectionEnd]).toEqual([0, 2]);

    // 关闭后 Ctrl+H 风格：打开替换模式并聚焦 / 全选替换框
    S.closeFind();
    await settle();
    S.openFind('replace', 'replace');
    await settle();
    const rep = w.find('#find-replace').element;
    expect(document.activeElement).toBe(rep);
    expect([rep.selectionStart, rep.selectionEnd]).toEqual([0, 2]);
    expect(w.find('.find-mode-toggle').attributes('aria-expanded')).toBe('true');

    // 在替换模式请求 query：焦点回到查找框并全选（关闭再打开后输入框是重新挂载的节点）
    S.openFind('replace', 'query');
    await settle();
    const queryAgain = w.find('#find-query').element;
    expect(document.activeElement).toBe(queryAgain);
    expect([queryAgain.selectionStart, queryAgain.selectionEnd]).toEqual([0, 2]);

    // 查找模式请求 replace：替换行不可用，焦点仍落在查找框
    S.openFind('find', 'replace');
    await settle();
    expect(S.find.mode).toBe('find');
    expect(document.activeElement).toBe(queryAgain);
    expect([queryAgain.selectionStart, queryAgain.selectionEnd]).toEqual([0, 2]);
  });
});

// =====================================================================
// 二、输入、Enter 与输入法组词（R3 / R5 / R8）
// =====================================================================
describe('查找栏内输入与键盘', () => {
  it('查找框输入实时统计；Enter 下一个、Shift+Enter 上一个并阻止默认行为', async () => {
    const w = mountComp(FindBar, {
      before: () => {
        S.openFind('find');
        S.selectCell(5, 0); // 参考点放在所有命中之前
      },
    });
    await settle();
    const input = w.find('#find-query');
    await input.setValue('预算');
    await nextTick();
    expect(statusText(w)).toBe('共 2 个单元格');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B1', 'F2']);

    let ev = press(input.element, { key: 'Enter' });
    await nextTick();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.ui.anchor).toEqual({ r: 0, c: 1 });
    expect(statusText(w)).toBe('第 1 / 2 个');

    ev = press(input.element, { key: 'Enter', shiftKey: true });
    await nextTick();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.ui.anchor).toEqual({ r: 1, c: 5 });
    expect(statusText(w)).toBe('第 2 / 2 个');

    ev = press(input.element, { key: 'Enter' });
    await nextTick();
    expect(S.ui.anchor).toEqual({ r: 0, c: 1 }); // 首尾循环
    expect(statusText(w)).toBe('第 1 / 2 个');
    // 焦点仍在查找框，不产生历史
    expect(document.activeElement).toBe(input.element);
    expect(S.history.canUndo).toBe(false);
  });

  it('替换框 Enter 触发单个替换（不移动选区之外的光标焦点），并阻止默认行为', async () => {
    const w = mountComp(FindBar, {
      before: () => {
        S.openFind('replace');
        S.setFindQuery('预算');
        S.setFindReplacement('开支');
        S.selectCell(5, 0);
      },
    });
    await settle();
    const rep = w.find('#find-replace');
    rep.element.focus();
    const ev = press(rep.element, { key: 'Enter' });
    await nextTick();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.state.cells.B1.raw).toBe('开支 (¥)');
    expect(S.state.cells.B1.style).toMatchObject({ bold: true });
    expect(S.ui.anchor).toEqual({ r: 1, c: 5 }); // 下一命中 F2
    expect(statusText(w)).toBe('已替换 1 个单元格（1 处）');
    expect(document.activeElement).toBe(rep.element);
    expect(S.history.canUndo).toBe(true);

    // Shift+Enter 在替换框同样只触发替换，不具备「上一个」语义（设计第 7 节）
    const ev2 = press(rep.element, { key: 'Enter', shiftKey: true });
    await nextTick();
    expect(ev2.defaultPrevented).toBe(true);
    expect(S.state.cells.F2.raw).toBe('开支使用率'); // 当前唯一命中 F2 被替换
    expect(S.findHits.value).toEqual([]);
    expect(S.ui.anchor).toEqual({ r: 1, c: 5 }); // 没有命中时选区不动，而不是跳到上一个
    expect(statusText(w)).toBe('已替换 1 个单元格（1 处）');
    expect(S.history.canUndo).toBe(true);
  });

  it('输入法组词期间（compositionstart → input → compositionend）不重算、不闪「未找到」，Enter 不触发定位', async () => {
    const w = mountComp(FindBar, { before: () => S.openFind('find') });
    await settle();
    const input = w.find('#find-query');
    expect(statusText(w)).toBe('');

    // 组词开始：拼音中间态只进 DOM，不进 find.query
    await input.trigger('compositionstart');
    expect(S.find.composing).toBe(true);
    input.element.value = 'yusuan';
    await input.trigger('input');
    await nextTick();
    expect(S.find.query).toBe('');
    expect(statusText(w)).toBe(''); // 不出现「未找到匹配项」
    expect(w.find('.find-status').text()).not.toContain('未找到');
    // 组词中按 Enter：不阻止（交给输入法确认候选）、不定位
    let ev = press(input.element, { key: 'Enter', isComposing: true });
    expect(ev.defaultPrevented).toBe(false);
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    ev = press(input.element, { key: 'Enter' }); // 即使事件没带 isComposing，composing 标记仍在
    expect(ev.defaultPrevented).toBe(false);
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });

    // 确认候选：compositionend 用最终文本重算一次
    input.element.value = '预算';
    await input.trigger('compositionend');
    await nextTick();
    expect(S.find.composing).toBe(false);
    expect(S.find.query).toBe('预算');
    expect(statusText(w)).toBe('共 2 个单元格');
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 }); // 组词回车没有移动选区

    // 已有查询词时再次组词：旧计数保持，不闪「未找到」
    await input.trigger('compositionstart');
    input.element.value = 'kai';
    await input.trigger('input');
    await nextTick();
    expect(S.find.query).toBe('预算');
    expect(statusText(w)).toBe('共 2 个单元格');
    input.element.value = '开支';
    await input.trigger('compositionend');
    await nextTick();
    expect(S.find.query).toBe('开支');
    await input.setValue('开支');
    await nextTick();
    expect(statusText(w)).toBe('未找到匹配项'); // 确认后才显示无命中

    // 组词结束后的 Enter 正常定位
    input.element.value = '预算';
    await input.setValue('预算');
    await nextTick();
    ev = press(input.element, { key: 'Enter' });
    await nextTick();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.ui.anchor).toEqual({ r: 0, c: 1 });
  });
});

// =====================================================================
// 三、全局快捷键（R1 / R2 / R8）
// =====================================================================
describe('全局快捷键 Ctrl/Cmd+F、Ctrl+H、Esc', () => {
  it('网格焦点下 Ctrl+F 打开查找模式并聚焦查找框，阻止浏览器默认行为；重复按不产生第二条栏', async () => {
    const w = mountApp();
    await settle();
    const grid = w.find('.grid-scroll').element;
    grid.focus();
    expect(document.activeElement).toBe(grid);

    const ev = press(grid, { key: 'f', ctrlKey: true });
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.find.open).toBe(true);
    expect(S.find.mode).toBe('find');
    expect(w.findAll('.find-bar')).toHaveLength(1);
    expect(document.activeElement).toBe(w.find('#find-query').element);
    expect(w.find('.find-row-replace').exists()).toBe(false);

    // 输入查询词后再次 Ctrl+F（焦点在查找框）：全选查询词、不重建第二条栏
    await w.find('#find-query').setValue('预算');
    await nextTick();
    const ev2 = press(w.find('#find-query').element, { key: 'f', ctrlKey: true });
    await settle();
    expect(ev2.defaultPrevented).toBe(true);
    expect(w.findAll('.find-bar')).toHaveLength(1);
    const input = w.find('#find-query').element;
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2]);
    expect(statusText(w)).toBe('共 2 个单元格');
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 }); // 打开查找不主动改选区
  });

  it('网格焦点下 Ctrl+H 打开替换模式并聚焦查找框；再次 Ctrl+H 展开替换行并全选替换框', async () => {
    const w = mountApp();
    await settle();
    const grid = w.find('.grid-scroll').element;
    grid.focus();

    const ev = press(grid, { key: 'h', ctrlKey: true });
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.find.open).toBe(true);
    expect(S.find.mode).toBe('replace');
    expect(w.find('.find-row-replace').exists()).toBe(true);
    expect(w.find('.find-mode-toggle').attributes('aria-expanded')).toBe('true');
    // 首次打开 Ctrl+H：焦点进入「查找内容」
    expect(document.activeElement).toBe(w.find('#find-query').element);

    // 焦点在查找框时再按 Ctrl+H：聚焦并全选「替换为」
    S.setFindReplacement('开支');
    await nextTick();
    const ev2 = press(w.find('#find-query').element, { key: 'h', ctrlKey: true });
    await settle();
    expect(ev2.defaultPrevented).toBe(true);
    const rep = w.find('#find-replace').element;
    expect(document.activeElement).toBe(rep);
    expect([rep.selectionStart, rep.selectionEnd]).toEqual([0, 2]);

    // 焦点在替换框时 Ctrl+F：切回查找模式并全选查询词
    S.setFindQuery('预算');
    await nextTick();
    const ev3 = press(rep, { key: 'f', ctrlKey: true });
    await settle();
    expect(ev3.defaultPrevented).toBe(true);
    expect(S.find.mode).toBe('find');
    expect(w.find('.find-row-replace').exists()).toBe(false);
    const query = w.find('#find-query').element;
    expect(document.activeElement).toBe(query);
    expect([query.selectionStart, query.selectionEnd]).toEqual([0, 2]);

    // 焦点在替换框时 Ctrl+H：全选替换词（查找模式收起替换行后重新挂载了输入框）
    S.setFindMode('replace');
    await nextTick();
    const repAgain = w.find('#find-replace').element;
    repAgain.focus();
    repAgain.setSelectionRange(0, 0);
    const ev4 = press(repAgain, { key: 'h', ctrlKey: true });
    await settle();
    expect(ev4.defaultPrevented).toBe(true);
    expect(S.find.mode).toBe('replace');
    expect(document.activeElement).toBe(repAgain);
    expect([repAgain.selectionStart, repAgain.selectionEnd]).toEqual([0, 2]);
  });

  it('Cmd+F 打开查找；Cmd+H、Ctrl+Shift+F/H、Alt+Ctrl+F 不拦截', async () => {
    const w = mountApp();
    await settle();
    const grid = w.find('.grid-scroll').element;

    // Cmd+H 不绑定（macOS 隐藏窗口），不 preventDefault、不打开
    let ev = press(grid, { key: 'h', metaKey: true });
    await settle();
    expect(ev.defaultPrevented).toBe(false);
    expect(S.find.open).toBe(false);

    // Ctrl+Shift+H / Ctrl+Shift+F 不处理
    ev = press(grid, { key: 'H', ctrlKey: true, shiftKey: true });
    await settle();
    expect(ev.defaultPrevented).toBe(false);
    expect(S.find.open).toBe(false);
    ev = press(grid, { key: 'F', ctrlKey: true, shiftKey: true });
    await settle();
    expect(ev.defaultPrevented).toBe(false);
    expect(S.find.open).toBe(false);

    // Alt+Ctrl+F 不处理
    ev = press(grid, { key: 'f', ctrlKey: true, altKey: true });
    await settle();
    expect(ev.defaultPrevented).toBe(false);
    expect(S.find.open).toBe(false);

    // 大写 F + Ctrl（CapsLock 场景）仍识别；Cmd+F 识别
    ev = press(grid, { key: 'F', ctrlKey: true });
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.find.open).toBe(true);
    expect(S.find.mode).toBe('find');
    S.closeFind();
    await settle();

    grid.focus();
    ev = press(grid, { key: 'f', metaKey: true });
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.find.open).toBe(true);
    expect(S.find.mode).toBe('find');
  });

  it('焦点在工具栏按钮上时 Ctrl+F / Ctrl+H 仍生效并 preventDefault', async () => {
    const w = mountApp();
    await settle();
    const btn = w.find('.toolbar button[aria-label="插入或删除行列"]').element;
    btn.focus();
    expect(document.activeElement).toBe(btn);

    let ev = press(btn, { key: 'f', ctrlKey: true });
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.find.open).toBe(true);
    expect(S.find.mode).toBe('find');
    expect(document.activeElement).toBe(w.find('#find-query').element);

    S.closeFind();
    await settle();
    btn.focus();
    ev = press(btn, { key: 'h', ctrlKey: true });
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.find.open).toBe(true);
    expect(S.find.mode).toBe('replace');
  });

  it('IME 组词中的按键（isComposing / keyCode 229）不触发全局快捷键', async () => {
    const w = mountApp();
    await settle();
    const grid = w.find('.grid-scroll').element;
    grid.focus();
    let ev = press(grid, { key: 'f', ctrlKey: true, isComposing: true });
    await settle();
    expect(ev.defaultPrevented).toBe(false);
    expect(S.find.open).toBe(false);
    ev = press(grid, { key: 'h', ctrlKey: true, keyCode: 229 });
    await settle();
    expect(ev.defaultPrevented).toBe(false);
    expect(S.find.open).toBe(false);
  });

  it('标题输入框、公式栏输入框：Ctrl+F / Ctrl+H 不拦截、不 preventDefault、不打开查找栏，内容与焦点不变', async () => {
    const w = mountApp();
    await settle();
    const title = w.find('.title-input');
    title.element.focus();
    title.element.value = '我的标题草稿';
    const before = S.state.title;

    let ev = press(title.element, { key: 'f', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    ev = press(title.element, { key: 'h', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    await settle();
    expect(S.find.open).toBe(false);
    expect(document.activeElement).toBe(title.element);
    expect(title.element.value).toBe('我的标题草稿');
    expect(S.state.title).toBe(before); // 未提交、未改动

    // 公式栏输入框
    const formula = w.find('.formula-input');
    formula.element.focus();
    await formula.setValue('=SUM(1,2)');
    ev = press(formula.element, { key: 'f', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    ev = press(formula.element, { key: 'h', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    await settle();
    expect(S.find.open).toBe(false);
    expect(document.activeElement).toBe(formula.element);
    expect(formula.element.value).toBe('=SUM(1,2)');
    expect(S.ui.editing).toMatchObject({ r: 0, c: 0, draft: '=SUM(1,2)' });
    expect(S.state.cells.A1.raw).toBe('项目'); // 草稿未提交
  });

  it('工作表重命名输入框：Ctrl+F 不拦截、不打开查找栏', async () => {
    const w = mountApp();
    await settle();
    await w.find('.sheet-tab-btn').trigger('dblclick');
    await nextTick();
    const rename = w.find('.sheet-tab-input');
    expect(rename.exists()).toBe(true);
    rename.element.focus();
    const ev = press(rename.element, { key: 'f', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    await settle();
    expect(S.find.open).toBe(false);
    expect(document.activeElement).toBe(rename.element);
  });

  it('行内编辑器：Ctrl+F / Ctrl+H 不拦截、不打开查找栏、不提交或取消草稿', async () => {
    const w = mountApp();
    await settle();
    S.startEditing(0, 0, '编辑中的草稿', true);
    await settle();
    const editor = w.find('.cell-editor');
    expect(editor.exists()).toBe(true);
    expect(document.activeElement).toBe(editor.element);

    let ev = press(editor.element, { key: 'f', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    ev = press(editor.element, { key: 'h', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    await settle();
    expect(S.find.open).toBe(false);
    expect(S.ui.editing).toMatchObject({ r: 0, c: 0, draft: '编辑中的草稿' });
    expect(S.state.cells.A1.raw).toBe('项目'); // 未提交
    expect(document.activeElement).toBe(editor.element);
  });

  it('查找栏已打开且正在行内编辑时：Ctrl+F/H 不拦截，Esc 只取消编辑、不关闭查找栏', async () => {
    const w = mountApp(() => S.openFind('find'));
    await settle();
    expect(w.find('.find-bar').exists()).toBe(true);

    S.startEditing(0, 0, '草稿', true);
    await settle();
    const editor = w.find('.cell-editor');
    expect(document.activeElement).toBe(editor.element);

    let ev = press(editor.element, { key: 'f', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    ev = press(editor.element, { key: 'h', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    await settle();
    expect(S.find.open).toBe(true);
    expect(S.find.mode).toBe('find');
    expect(S.ui.editing).toMatchObject({ draft: '草稿' });

    ev = press(editor.element, { key: 'Escape' });
    expect(ev.defaultPrevented).toBe(true); // 由编辑器处理
    await settle();
    expect(S.ui.editing).toBeNull(); // 仅取消编辑
    expect(S.state.cells.A1.raw).toBe('项目');
    expect(S.find.open).toBe(true); // 查找栏保留
    expect(w.find('.find-bar').exists()).toBe(true);
    expect(document.activeElement).toBe(w.find('.grid-scroll').element);
  });

  it('查找栏已打开且焦点在公式栏时：Ctrl+F/H 不拦截，Esc 取消编辑、不关闭查找栏', async () => {
    const w = mountApp(() => S.openFind('replace'));
    await settle();
    const formula = w.find('.formula-input');
    formula.element.focus();
    await formula.setValue('=1+1');

    let ev = press(formula.element, { key: 'f', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    ev = press(formula.element, { key: 'h', ctrlKey: true });
    expect(ev.defaultPrevented).toBe(false);
    await settle();
    expect(S.find.open).toBe(true);
    expect(S.find.mode).toBe('replace');
    expect(S.ui.editing).toMatchObject({ draft: '=1+1' });

    ev = press(formula.element, { key: 'Escape' });
    expect(ev.defaultPrevented).toBe(true);
    await settle();
    expect(S.ui.editing).toBeNull();
    expect(S.state.cells.A1.raw).toBe('项目');
    expect(S.find.open).toBe(true);
    expect(w.find('.find-bar').exists()).toBe(true);
  });

  it('Esc 在查找栏内（查找框或替换框）关闭查找栏并归还网格焦点，保留查询词', async () => {
    const w = mountApp();
    await settle();
    press(w.find('.grid-scroll').element, { key: 'f', ctrlKey: true });
    await settle();
    await w.find('#find-query').setValue('预算');
    await nextTick();

    const query = w.find('#find-query').element;
    query.focus();
    let ev = press(query, { key: 'Escape' });
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.find.open).toBe(false);
    expect(w.find('.find-bar').exists()).toBe(false);
    expect(document.activeElement).toBe(w.find('.grid-scroll').element);
    expect(S.find.query).toBe('预算');

    // 重新打开并聚焦替换框后按 Esc
    press(w.find('.grid-scroll').element, { key: 'h', ctrlKey: true });
    await settle();
    S.openFind('replace', 'replace');
    await settle();
    const rep = w.find('#find-replace').element;
    expect(document.activeElement).toBe(rep);
    ev = press(rep, { key: 'Escape' });
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.find.open).toBe(false);
    expect(document.activeElement).toBe(w.find('.grid-scroll').element);
  });

  it('Esc 在网格上关闭查找栏；焦点在已打开的工具栏面板时第一次 Esc 只关面板', async () => {
    const w = mountApp(() => S.openFind('find'));
    await settle();
    const grid = w.find('.grid-scroll').element;
    grid.focus();
    let ev = press(grid, { key: 'Escape' });
    await settle();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.find.open).toBe(false);
    expect(document.activeElement).toBe(grid);

    // 再打开查找栏和工具栏面板：Esc 在面板上先关面板
    S.openFind('find');
    await settle();
    const cellsBtn = w.find('.toolbar button[aria-label="插入或删除行列"]');
    await cellsBtn.trigger('click');
    await nextTick();
    expect(w.find('.toolbar .tb-panel').exists()).toBe(true);
    const item = w.find('.toolbar .tb-panel .fmt-item');
    item.element.focus();
    ev = press(item.element, { key: 'Escape' });
    await settle();
    expect(w.find('.toolbar .tb-panel').exists()).toBe(false);
    expect(S.find.open).toBe(true); // 第一次 Esc 不关查找栏
    expect(w.find('.find-bar').exists()).toBe(true);
    expect(document.activeElement).toBe(grid);

    // 面板已关，再按 Esc（焦点在网格）才关闭查找栏
    ev = press(grid, { key: 'Escape' });
    await settle();
    expect(S.find.open).toBe(false);
  });

  it('行内编辑中点工具栏「查找与替换」：草稿提交后打开查找栏，不丢内容', async () => {
    const w = mountApp();
    await settle();
    S.startEditing(0, 0, '项目（改）', true);
    await settle();
    expect(w.find('.cell-editor').exists()).toBe(true);
    await w.find('.find-toggle').trigger('click');
    await settle();
    expect(S.find.open).toBe(true);
    expect(S.ui.editing).toBeNull();
    expect(S.state.cells.A1.raw).toBe('项目（改）');
    expect(w.find('.cell-editor').exists()).toBe(false);
  });
});

// =====================================================================
// 四、端到端组件流程：替换 / 撤销 / 关闭重开 / 切换工作表（R4 / R6 / R7 / R9 / R10）
// =====================================================================
describe('App 内查找 / 替换闭环', () => {
  it('Ctrl+H 单个替换 → 反馈、下一命中、Ctrl+Z 撤销、工具栏按钮重做', async () => {
    const w = mountApp();
    await settle();
    press(w.find('.grid-scroll').element, { key: 'h', ctrlKey: true });
    await settle();
    await w.find('#find-query').setValue('预算');
    await w.find('#find-replace').setValue('开支');
    await nextTick();
    expect(statusText(w)).toBe('共 2 个单元格');

    // 点「替换」按钮：示例表参考点 A1，第一个命中是 B1
    await w.find('.find-replace-one').trigger('click');
    await nextTick();
    expect(S.state.cells.B1.raw).toBe('开支 (¥)');
    expect(S.ui.anchor).toEqual({ r: 1, c: 5 }); // 下一命中 F2 被选中
    expect(statusText(w)).toBe('已替换 1 个单元格（1 处）');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['F2']);

    // 网格上 Ctrl+Z 撤销（Grid 自带撤销快捷键）
    const grid = w.find('.grid-scroll').element;
    grid.focus();
    const ev = press(grid, { key: 'z', ctrlKey: true });
    await nextTick();
    expect(ev.defaultPrevented).toBe(true);
    expect(S.state.cells.B1.raw).toBe('预算 (¥)');
    expect(statusText(w)).toBe('第 2 / 2 个'); // 反馈清除，选区 F2 是第 2 个命中
    expect(w.find('button[aria-label="重做"]').attributes('disabled')).toBeUndefined();

    // 工具栏「重做」按钮
    await w.find('.toolbar button[aria-label="重做"]').trigger('click');
    await nextTick();
    expect(S.state.cells.B1.raw).toBe('开支 (¥)');
    expect(statusText(w)).toBe('第 1 / 1 个'); // 选区仍在 F2，它是唯一命中
    expect(S.find.query).toBe('预算'); // 撤销 / 重做不清查找条件
    expect(w.find('#find-query').element.value).toBe('预算');
  });

  it('全部替换多格数据：反馈 X 格 Y 处、按钮按 N 禁用、一步撤销还原', async () => {
    const w = mountApp();
    await settle();
    S.addSheet('数据');
    S.setRaw(0, 0, '预算');
    S.setRaw(0, 1, '预算预算');
    S.setRaw(1, 1, '本月预算');
    S.setRaw(2, 2, '其他');
    await settle();
    press(w.find('.grid-scroll').element, { key: 'h', ctrlKey: true });
    await settle();
    await w.find('#find-query').setValue('预算');
    await w.find('#find-replace').setValue('开支');
    await nextTick();
    expect(statusText(w)).toBe('共 3 个单元格');

    await w.find('.find-replace-all').trigger('click');
    await nextTick();
    expect(S.state.cells.A1.raw).toBe('开支');
    expect(S.state.cells.B1.raw).toBe('开支开支');
    expect(S.state.cells.B2.raw).toBe('本月开支');
    expect(S.state.cells.C3.raw).toBe('其他');
    expect(statusText(w)).toBe('已替换 3 个单元格（4 处）');
    // N=0：上/下一个、替换、全部替换都禁用，但动作反馈仍显示
    expect(w.find('.find-prev').attributes('disabled')).toBeDefined();
    expect(w.find('.find-next').attributes('disabled')).toBeDefined();
    expect(w.find('.find-replace-one').attributes('disabled')).toBeDefined();
    expect(w.find('.find-replace-all').attributes('disabled')).toBeDefined();
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 }); // 全部替换不改选区

    // Ctrl+Z 一步撤销全部 3 格
    const grid = w.find('.grid-scroll').element;
    grid.focus();
    press(grid, { key: 'z', ctrlKey: true });
    await nextTick();
    expect(S.state.cells.A1.raw).toBe('预算');
    expect(S.state.cells.B1.raw).toBe('预算预算');
    expect(S.state.cells.B2.raw).toBe('本月预算');
    expect(statusText(w)).toBe('第 1 / 3 个'); // A1 是命中格，成为游标
    expect(S.history.canUndo).toBe(true); // 新增工作表的记录还在
  });

  it('a→aa：同一轮全部替换不递归；再点一次全部替换只处理当时的匹配', async () => {
    const w = mountApp();
    await settle();
    S.addSheet('数据');
    S.setRaw(0, 0, 'a');
    S.setRaw(0, 1, 'a');
    await settle();
    press(w.find('.grid-scroll').element, { key: 'h', ctrlKey: true });
    await settle();
    await w.find('#find-query').setValue('a');
    await w.find('#find-replace').setValue('aa');
    await nextTick();
    expect(statusText(w)).toBe('共 2 个单元格');
    await w.find('.find-replace-all').trigger('click');
    await nextTick();
    expect(S.state.cells.A1.raw).toBe('aa');
    expect(S.state.cells.B1.raw).toBe('aa');
    expect(statusText(w)).toBe('已替换 2 个单元格（2 处）');
    expect(w.find('.find-replace-all').attributes('disabled')).toBeUndefined(); // 'aa' 仍是命中

    await w.find('.find-replace-all').trigger('click');
    await nextTick();
    expect(S.state.cells.A1.raw).toBe('aaaa');
    expect(S.state.cells.B1.raw).toBe('aaaa');
    expect(statusText(w)).toBe('已替换 2 个单元格（4 处）');
    expect(S.state.cells.A1.raw.length).toBeLessThan(10); // 没有失控增长
  });

  it('无命中：状态显示「未找到匹配项」，四个操作按钮禁用', async () => {
    const w = mountApp();
    await settle();
    press(w.find('.grid-scroll').element, { key: 'h', ctrlKey: true });
    await settle();
    await w.find('#find-query').setValue('没有这个词');
    await nextTick();
    expect(statusText(w)).toBe('未找到匹配项');
    for (const sel of ['.find-prev', '.find-next', '.find-replace-one', '.find-replace-all']) {
      expect(w.find(sel).attributes('disabled'), sel).toBeDefined();
    }
    // 空查询：状态为空，不显示「未找到」
    await w.find('#find-query').setValue('');
    await nextTick();
    expect(statusText(w)).toBe('');
  });

  it('关闭再重开：保留查询词、替换词、选项与模式；清掉动作反馈；查询词重新全选', async () => {
    const w = mountApp();
    await settle();
    press(w.find('.grid-scroll').element, { key: 'f', ctrlKey: true });
    await settle();
    await w.find('#find-query').setValue('预算');
    await w.find('.find-case').setValue(true);
    await nextTick();
    // 切换替换模式并替换第一个命中
    await w.find('.find-mode-toggle').trigger('click');
    await nextTick();
    await w.find('#find-replace').setValue('开支');
    S.selectCell(5, 0);
    await nextTick();
    await w.find('.find-replace-one').trigger('click');
    await nextTick();
    expect(statusText(w)).toBe('已替换 1 个单元格（1 处）');
    expect(S.state.cells.B1.raw).toBe('开支 (¥)');

    // Esc 关闭（焦点在替换框所属栏内）
    const query = w.find('#find-query').element;
    query.focus();
    press(query, { key: 'Escape' });
    await settle();
    expect(w.find('.find-bar').exists()).toBe(false);
    expect(w.find('.find-toggle').attributes('aria-pressed')).toBe('false');

    // 工具栏按钮重开：沿用替换模式；查询词、替换词、选项保留；动作反馈清除，显示最新计数
    await w.find('.find-toggle').trigger('click');
    await settle();
    expect(w.find('.find-bar').exists()).toBe(true);
    expect(w.find('.find-row-replace').exists()).toBe(true);
    expect(w.find('#find-query').element.value).toBe('预算');
    expect(w.find('#find-replace').element.value).toBe('开支');
    expect(w.find('.find-case').element.checked).toBe(true);
    expect(statusText(w)).toBe('共 1 个单元格'); // 只剩 F2 命中
    expect(statusText(w)).not.toContain('已替换');
    // 焦点进入查找框并全选查询词
    const again = w.find('#find-query').element;
    expect(document.activeElement).toBe(again);
    expect([again.selectionStart, again.selectionEnd]).toEqual([0, 2]);
    expect(S.history.canUndo).toBe(true);
  });

  it('查找栏打开时新增 / 切换工作表：查找栏保持打开、查询词保留、按新表重算、旧表不被误改', async () => {
    const w = mountApp();
    await settle();
    press(w.find('.grid-scroll').element, { key: 'f', ctrlKey: true });
    await settle();
    await w.find('#find-query').setValue('预算');
    await nextTick();
    expect(statusText(w)).toBe('共 2 个单元格');

    // 新增工作表（界面「+」按钮）：空表 → 未找到；查找栏仍打开、查询词保留
    await w.find('.sheet-add').trigger('click');
    await settle();
    expect(S.state.sheets).toHaveLength(2);
    expect(w.find('.find-bar').exists()).toBe(true);
    expect(w.find('#find-query').element.value).toBe('预算');
    expect(statusText(w)).toBe('未找到匹配项');
    expect(w.find('.find-next').attributes('disabled')).toBeDefined();

    // 在新表写入匹配内容后自动重算；旧表内容不变
    S.setRaw(0, 0, '预算表');
    S.setRaw(1, 1, '预算');
    await nextTick();
    // 空表上首次录入后属于外部内容变化：活动格 A1 命中而成为游标（设计第 4 节）
    expect(statusText(w)).toBe('第 1 / 2 个');
    expect(w.find('.find-next').attributes('disabled')).toBeUndefined();
    expect(S.state.sheets[0].cells.B1.raw).toBe('预算 (¥)');

    // 点回第一张表：查找栏保持打开、重算、游标未定位
    const tabs = w.findAll('.sheet-tab-btn');
    await tabs[0].trigger('click');
    await settle();
    expect(S.state.activeSheetId).toBe(S.state.sheets[0].id);
    expect(w.find('.find-bar').exists()).toBe(true);
    expect(w.find('#find-query').element.value).toBe('预算');
    expect(statusText(w)).toBe('共 2 个单元格');
    expect(S.state.cells.A1.raw).toBe('项目');
    // 第一张表上的「下一个」正常定位（从 A1 严格向后 → B1）
    await w.find('.find-next').trigger('click');
    await nextTick();
    expect(S.ui.anchor).toEqual({ r: 0, c: 1 });
    expect(statusText(w)).toBe('第 1 / 2 个');
    // 第二张表不被这次定位影响
    expect(S.state.sheets[1].cells.A1.raw).toBe('预算表');
  });
});
