// @vitest-environment happy-dom
// 冻结窗格：工具栏面板与网格冻结渲染的组件测试（happy-dom）。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import * as S from '../src/stores/workbook.js';
import Grid from '../src/components/Grid.vue';
import Toolbar from '../src/components/Toolbar.vue';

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

async function settle(times = 4) {
  for (let i = 0; i < times; i++) await nextTick();
}

function scrollGrid(wrapper, { top = 0, left = 0 } = {}) {
  const el = wrapper.find('.grid-scroll').element;
  el.scrollTop = top;
  el.scrollLeft = left;
  el.dispatchEvent(new Event('scroll'));
}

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

const cellOf = (wrapper, r, c) => wrapper.find(`.cell[data-r="${r}"][data-c="${c}"]`);

describe('冻结窗格：工具栏面板', () => {
  it('点击按钮展开面板，含冻结首行 / 首列 / 按活动格 / 取消冻结；A1 时按活动格禁用', async () => {
    const w = mountComp(Toolbar);
    await settle();
    expect(w.find('.tb-panel').exists()).toBe(false);
    await w.find('.freeze-toggle').trigger('click');
    const panel = w.find('.tb-panel[aria-label="冻结窗格"]');
    expect(panel.exists()).toBe(true);
    const items = panel.findAll('button.fmt-item');
    expect(items.length).toBe(4);
    expect(items[0].text()).toContain('冻结首行');
    expect(items[1].text()).toContain('冻结首列');
    expect(items[3].text()).toContain('取消冻结窗格');
    // 初始选区 A1：冻结当前单元格上方与左侧禁用，取消冻结禁用
    expect(items[2].attributes('disabled')).toBeDefined();
    expect(items[3].attributes('disabled')).toBeDefined();
  });

  it('冻结首行 / 冻结首列 / 按活动格 / 取消冻结会修改 state 并收起面板', async () => {
    const w = mountComp(Toolbar);
    await settle();
    await w.find('.freeze-toggle').trigger('click');
    await w.findAll('.tb-panel[aria-label="冻结窗格"] button.fmt-item')[0].trigger('click');
    expect(S.state.frozenRows).toBe(1);
    expect(S.state.frozenCols).toBe(0);
    expect(w.find('.tb-panel').exists()).toBe(false);

    await w.find('.freeze-toggle').trigger('click');
    await w.findAll('.tb-panel[aria-label="冻结窗格"] button.fmt-item')[1].trigger('click');
    expect(S.state.frozenRows).toBe(0);
    expect(S.state.frozenCols).toBe(1);

    S.selectCell(3, 2);
    await settle();
    await w.find('.freeze-toggle').trigger('click');
    const at = w.findAll('.tb-panel[aria-label="冻结窗格"] button.fmt-item')[2];
    expect(at.text()).toContain('上方 3 行');
    expect(at.text()).toContain('左侧 2 列');
    await at.trigger('click');
    expect(S.state.frozenRows).toBe(3);
    expect(S.state.frozenCols).toBe(2);

    S.selectCell(0, 0);
    await settle();
    await w.find('.freeze-toggle').trigger('click');
    await w.findAll('.tb-panel[aria-label="冻结窗格"] button.fmt-item')[3].trigger('click');
    expect(S.state.frozenRows).toBe(0);
    expect(S.state.frozenCols).toBe(0);
  });

  it('冻结后按钮有激活态；切换选区时面板自动收起', async () => {
    const w = mountComp(Toolbar);
    await settle();
    S.freezeRows(1);
    await settle();
    expect(w.find('.freeze-toggle').classes()).toContain('icon-btn-on');
    await w.find('.freeze-toggle').trigger('click');
    expect(w.find('.tb-panel[aria-label="冻结窗格"]').exists()).toBe(true);
    S.selectCell(2, 2);
    await settle();
    expect(w.find('.tb-panel').exists()).toBe(false);
  });
});

describe('冻结窗格：网格渲染与滚动', () => {
  it('未冻结时只有可见单元格，没有冻结格和冻结分隔线', async () => {
    const w = mountComp(Grid);
    await settle();
    expect(w.findAll('.cell.is-frozen').length).toBe(0);
    expect(w.findAll('.freeze-line').length).toBe(0);
    expect(cellOf(w, 0, 0).exists()).toBe(true);
  });

  it('冻结首行：首行单元格加 is-frozen；滚动后首行补偿滚动量，非冻结区从下方开始', async () => {
    const w = mountComp(Grid, { before: () => { S.addSheet('测试'); S.freezeRows(1); } });
    await settle();
    expect(w.findAll('.cell.is-frozen').length).toBeGreaterThan(0);
    expect(cellOf(w, 0, 0).classes()).toContain('is-frozen');
    expect(cellOf(w, 1, 0).classes()).not.toContain('is-frozen');
    // 首行在视口顶部（top=0），第 2 行紧贴其下（top=28）
    const before = cellOf(w, 0, 0).element.style.top;
    expect(before).toBe('0px');
    expect(cellOf(w, 1, 0).element.style.top).toBe('28px');
    // 行标题同理
    expect(w.find('.row-head.is-frozen').exists()).toBe(true);

    scrollGrid(w, { top: 280 });
    await settle();
    // 滚动 280px 后：冻结的首行补偿到视口顶部（内容坐标 280）
    expect(cellOf(w, 0, 0).element.style.top).toBe('280px');
    expect(cellOf(w, 0, 0).classes()).toContain('is-frozen');
    // 非冻结区从内容 y = 280 + 28 = 308 开始显示（第 11 行起，向上多画 2 行缓冲）
    expect(cellOf(w, 8, 0).exists()).toBe(false);
    expect(cellOf(w, 9, 0).exists()).toBe(true);
    expect(cellOf(w, 11, 0).exists()).toBe(true);
    expect(cellOf(w, 11, 0).classes()).not.toContain('is-frozen');
    // 首行的行标题也补偿到视口顶部
    const head0 = w.findAll('.row-head').find((h) => h.text() === '1');
    expect(head0.element.style.top).toBe('280px');
    expect(head0.classes()).toContain('is-frozen');
    // 冻结分隔线出现在冻结区下沿（内容坐标 280 + 28 - 1）
    const line = w.find('.freeze-line-h');
    expect(line.exists()).toBe(true);
    expect(line.element.style.top).toBe('307px');
  });

  it('冻结首列：首列加 is-frozen；横向滚动后首列补偿 scrollLeft', async () => {
    const w = mountComp(Grid, { before: () => { S.addSheet('测试'); S.freezeCols(1); } });
    await settle();
    expect(cellOf(w, 0, 0).classes()).toContain('is-frozen');
    expect(cellOf(w, 0, 1).classes()).not.toContain('is-frozen');
    expect(cellOf(w, 0, 0).element.style.left).toBe('0px');

    scrollGrid(w, { left: 200 });
    await settle();
    expect(cellOf(w, 0, 0).element.style.left).toBe('200px');
    expect(cellOf(w, 0, 0).classes()).toContain('is-frozen');
    // 列标题冻结补偿
    const headA = w.findAll('.col-head').find((h) => h.text().trim() === 'A');
    expect(headA.classes()).toContain('is-frozen');
    // 非冻结列从冻结列右侧开始：可见列中最左的非冻结列样式 left >= 96
    const nonFrozen = w.findAll('.col-head').filter((h) => !h.classes('is-frozen'));
    for (const h of nonFrozen) expect(parseFloat(h.element.style.left)).toBeGreaterThanOrEqual(96);
    expect(w.find('.freeze-line-v').exists()).toBe(true);
  });

  it('同时冻结行与列：冻结格为行列交叉区域，普通格位于其右下方', async () => {
    const w = mountComp(Grid, { before: () => { S.addSheet('测试'); S.freezeAt(1, 1); } });
    await settle();
    // (0,0) 是冻结格，(0,1) 是冻结行里的普通列，(1,0) 是冻结列里的普通行
    expect(cellOf(w, 0, 0).classes()).toContain('is-frozen');
    expect(cellOf(w, 0, 1).classes()).toContain('is-frozen');
    expect(cellOf(w, 1, 0).classes()).toContain('is-frozen');
    expect(cellOf(w, 1, 1).classes()).not.toContain('is-frozen');

    scrollGrid(w, { top: 140, left: 150 });
    await settle();
    // 冻结的 (0,0) 同时补偿 top 与 left
    expect(cellOf(w, 0, 0).element.style.top).toBe('140px');
    expect(cellOf(w, 0, 0).element.style.left).toBe('150px');
    // (0,1)：冻结行 + 非冻结列，left 96 整格在冻结列带（视口 0..96）里，不渲染；
    // (0,2)：left 192（视口 42..138）→ top 补偿、left 不补偿（内容坐标 192），左 54px 被裁掉
    expect(cellOf(w, 0, 1).exists()).toBe(false);
    expect(cellOf(w, 0, 2).element.style.top).toBe('140px');
    expect(cellOf(w, 0, 2).element.style.left).toBe('192px');
    expect(cellOf(w, 0, 2).element.style.clipPath).toContain('54px');
    // 冻结列里随垂直滚动上移的行：整格滚进冻结行带下方的不渲染（否则会盖住左上角冻结格）
    expect(cellOf(w, 1, 0).exists()).toBe(false);
    expect(cellOf(w, 4, 0).exists()).toBe(false); // 内容 top 112，整格在冻结行带（视口 0..28）上方
    // 第 6 行（内容 top 168，视口 y=28）刚好从冻结行带下缘露出：非冻结行 + 冻结列 → left 补偿、top 不补偿、不裁剪
    expect(cellOf(w, 6, 0).classes()).toContain('is-frozen');
    expect(cellOf(w, 6, 0).element.style.left).toBe('150px');
    expect(cellOf(w, 6, 0).element.style.top).toBe('168px');
    expect(cellOf(w, 6, 0).element.style.clipPath).toBe('');
    expect(w.findAll('.freeze-line').length).toBe(2);
  });

  it('冻结行与冻结列同时生效时，滚入冻结带的半露格用 clip-path 裁掉被盖住的部分', async () => {
    const w = mountComp(Grid, { before: () => { S.addSheet('测试'); S.freezeAt(1, 1); } });
    await settle();
    scrollGrid(w, { top: 150, left: 150 });
    await settle();
    // 第 6 行（内容 top 168）视口 y=18，落在冻结行带（视口 0..28）里的前 10px 应被裁掉
    const c60 = cellOf(w, 6, 0);
    expect(c60.exists()).toBe(true);
    expect(c60.element.style.top).toBe('168px');
    expect(c60.element.style.clipPath).toContain('inset(');
    expect(c60.element.style.clipPath).toContain('10px');
    // 冻结行上的非冻结列：left 96（视口 -54..42）整格在冻结列带里，不渲染
    expect(cellOf(w, 0, 1).exists()).toBe(false);
    // left 192 的列（视口 42..138）露出冻结列带右侧，左边被盖住的 54px 裁掉
    const c02 = cellOf(w, 0, 2);
    expect(c02.exists()).toBe(true);
    expect(c02.element.style.clipPath).toContain('54px');
    // 左上角冻结格 (0,0) 不裁剪，保证不被其他格盖住
    expect(cellOf(w, 0, 0).element.style.clipPath).toBe('');
  });

  it('跨冻结区的选区拆成多块叠加层，每块都按冻结补偿定位', async () => {
    const w = mountComp(Grid, { before: () => { S.addSheet('测试'); S.freezeAt(1, 1); } });
    await settle();
    scrollGrid(w, { top: 100, left: 100 });
    await settle();
    S.selectCell(0, 0);
    S.ui.focus.r = 3;
    S.ui.focus.c = 2;
    await settle();
    // 选区 0..3 × 0..2 跨 1 行 1 列冻结边界 → 4 块
    const sel = w.findAll('.sel-box');
    expect(sel.length).toBe(4);
    // 冻结行 × 冻结列块（0..0 × 0..0）：top 100、left 100、尺寸 1×1
    const frozenFrozen = sel.find((b) => b.element.style.top === '100px' && b.element.style.left === '100px');
    expect(frozenFrozen).toBeTruthy();
    expect(frozenFrozen.element.style.width).toBe('96px');
    expect(frozenFrozen.element.style.height).toBe('28px');
    // 非冻结行 × 非冻结列块（1..3 × 1..2）：内容坐标定位（top 28、left 96），并被 clip 掉冻结区覆盖的部分
    const normal = sel.find((b) => b.element.style.top === '28px' && b.element.style.left === '96px');
    expect(normal).toBeTruthy();
    expect(normal.element.style.height).toBe('84px');
    expect(normal.element.style.width).toBe('192px');
    expect(normal.element.style.clipPath).toContain('inset(');
    // 活动框 1 块，位于冻结格内
    const act = w.find('.active-box');
    expect(act.element.style.top).toBe('100px');
    expect(act.element.style.left).toBe('100px');
  });

  it('无冻结时选区仍是一块，行为与之前一致', async () => {
    const w = mountComp(Grid, { before: () => S.addSheet('测试') });
    await settle();
    S.selectCell(0, 0);
    S.ui.focus.r = 2;
    S.ui.focus.c = 2;
    await settle();
    const sel = w.findAll('.sel-box');
    expect(sel.length).toBe(1);
    expect(sel[0].element.style.top).toBe('0px');
    expect(sel[0].element.style.left).toBe('0px');
    expect(sel[0].element.style.width).toBe('288px');
    expect(sel[0].element.style.height).toBe('84px');
  });

  it('冻结后滚动不会隐藏冻结格的选中态与行号列标', async () => {
    const w = mountComp(Grid, { before: () => { S.addSheet('测试'); S.freezeAt(1, 1); } });
    await settle();
    scrollGrid(w, { top: 600, left: 600 });
    await settle();
    expect(cellOf(w, 0, 0).exists()).toBe(true);
    expect(cellOf(w, 0, 0).classes()).toContain('is-frozen');
    // 第 1 行 / A 列标题仍在
    const heads = w.findAll('.row-head.is-frozen').map((h) => h.text());
    expect(heads).toContain('1');
    const colHeads = w.findAll('.col-head.is-frozen').map((h) => h.text().trim());
    expect(colHeads).toContain('A');
  });
});
