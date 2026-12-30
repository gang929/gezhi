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

  it('冻结首行：首行加 is-frozen / is-frozen-y 并粘性固定，滚动不改写其坐标，非冻结区从下方开始', async () => {
    const w = mountComp(Grid, { before: () => { S.addSheet('测试'); S.freezeRows(1); } });
    await settle();
    expect(w.findAll('.cell.is-frozen').length).toBeGreaterThan(0);
    const a1 = cellOf(w, 0, 0);
    expect(a1.classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-y']));
    expect(a1.classes()).not.toContain('is-frozen-x');
    expect(cellOf(w, 1, 0).classes()).not.toContain('is-frozen');
    // 首行只固定纵向：top 同时是吸附位置，margin-top 是内容坐标；横向不固定（不写 left）
    expect(a1.element.style.top).toBe('0px');
    expect(a1.element.style.marginTop).toBe('0px');
    expect(a1.element.style.left).toBe('');
    expect(cellOf(w, 1, 0).element.style.top).toBe('28px');
    // 行标题条在滚动容器外，仍用 is-frozen 标记冻结行
    expect(w.find('.row-head.is-frozen').exists()).toBe(true);

    scrollGrid(w, { top: 280 });
    await settle();
    // 粘性定位：滚动后 top / margin-top 不变，由浏览器把首行固定在视口顶部（不再按 view.top 补偿）
    expect(a1.element.style.top).toBe('0px');
    expect(a1.element.style.marginTop).toBe('0px');
    expect(a1.classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-y']));
    // 非冻结区从内容 y = 280 + 28 = 308 开始显示（第 11 行起，向上多画 2 行缓冲）
    expect(cellOf(w, 8, 0).exists()).toBe(false);
    expect(cellOf(w, 9, 0).exists()).toBe(true);
    expect(cellOf(w, 11, 0).exists()).toBe(true);
    expect(cellOf(w, 11, 0).classes()).not.toContain('is-frozen');
    // 行标题条仍按 view.top 平移，让第 1 行行号停在顶部
    const head0 = w.findAll('.row-head').find((h) => h.text() === '1');
    expect(head0.element.style.top).toBe('280px');
    expect(head0.classes()).toContain('is-frozen');
    // 冻结分隔线用粘性 top = 冻结区高度 - 1，不随滚动改写
    const line = w.find('.freeze-line-h');
    expect(line.exists()).toBe(true);
    expect(line.classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-y']));
    expect(line.element.style.top).toBe('27px');
    expect(line.element.style.marginTop).toBe('27px');
  });

  it('冻结首列：首列加 is-frozen / is-frozen-x 并粘性固定，横向滚动不改写其坐标', async () => {
    const w = mountComp(Grid, { before: () => { S.addSheet('测试'); S.freezeCols(1); } });
    await settle();
    const a1 = cellOf(w, 0, 0);
    expect(a1.classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-x']));
    expect(a1.classes()).not.toContain('is-frozen-y');
    expect(cellOf(w, 0, 1).classes()).not.toContain('is-frozen');
    // 首列只固定横向：left 同时是吸附位置，margin-left 是内容坐标；纵向不固定（不写 top）
    expect(a1.element.style.left).toBe('0px');
    expect(a1.element.style.marginLeft).toBe('0px');
    expect(a1.element.style.top).toBe('');

    scrollGrid(w, { left: 200 });
    await settle();
    // 粘性定位：滚动后 left / margin-left 不变，由浏览器把首列固定在视口左侧（不再按 view.left 补偿）
    expect(a1.element.style.left).toBe('0px');
    expect(a1.element.style.marginLeft).toBe('0px');
    expect(a1.classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-x']));
    // 列标题条在滚动容器外，仍按 view.left 平移，冻结列标题用 is-frozen 标记
    const headA = w.findAll('.col-head').find((h) => h.text().trim() === 'A');
    expect(headA.classes()).toContain('is-frozen');
    // 非冻结列从冻结列右侧开始：可见列中最左的非冻结列样式 left >= 96
    const nonFrozen = w.findAll('.col-head').filter((h) => !h.classes('is-frozen'));
    for (const h of nonFrozen) expect(parseFloat(h.element.style.left)).toBeGreaterThanOrEqual(96);
    const line = w.find('.freeze-line-v');
    expect(line.exists()).toBe(true);
    expect(line.classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-x']));
    expect(line.element.style.left).toBe('95px');
    expect(line.element.style.marginLeft).toBe('95px');
  });

  it('同时冻结行与列：交叉格双轴粘性固定，冻结行带横向滚动、冻结列带纵向滚动', async () => {
    const w = mountComp(Grid, { before: () => { S.addSheet('测试'); S.freezeAt(1, 1); } });
    await settle();
    // (0,0) 双轴冻结，(0,1) 只冻纵向，(1,0) 只冻横向，(1,1) 不冻结
    expect(cellOf(w, 0, 0).classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-x', 'is-frozen-y']));
    expect(cellOf(w, 0, 1).classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-y']));
    expect(cellOf(w, 0, 1).classes()).not.toContain('is-frozen-x');
    expect(cellOf(w, 1, 0).classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-x']));
    expect(cellOf(w, 1, 0).classes()).not.toContain('is-frozen-y');
    expect(cellOf(w, 1, 1).classes()).not.toContain('is-frozen');

    scrollGrid(w, { top: 140, left: 150 });
    await settle();
    // 交叉格 (0,0)：left / top 吸附在视口左上角，margin 为内容坐标 0，滚动后都不变
    const a1 = cellOf(w, 0, 0);
    expect(a1.element.style.left).toBe('0px');
    expect(a1.element.style.top).toBe('0px');
    expect(a1.element.style.marginLeft).toBe('0px');
    expect(a1.element.style.marginTop).toBe('0px');
    expect(a1.classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-x', 'is-frozen-y']));
    // (0,1)：冻结行里的非冻结列，仍渲染；top 吸附为 0、margin-left 写内容坐标 96、不写 left（随横向滚动）
    const b1 = cellOf(w, 0, 1);
    expect(b1.exists()).toBe(true);
    expect(b1.element.style.top).toBe('0px');
    expect(b1.element.style.marginTop).toBe('0px');
    expect(b1.element.style.marginLeft).toBe('96px');
    expect(b1.element.style.left).toBe('');
    expect(b1.element.style.clipPath).toBe('');
    // (0,2)：margin-left 为内容坐标 192，同样不写 clip-path
    const c1 = cellOf(w, 0, 2);
    expect(c1.exists()).toBe(true);
    expect(c1.element.style.marginLeft).toBe('192px');
    expect(c1.element.style.left).toBe('');
    expect(c1.element.style.clipPath).toBe('');
    // 冻结列里随垂直滚动上移的行：滚到视图上方的第 2 行不渲染（非冻结可见区从第 4 行起，向上多画 2 行缓冲）
    expect(cellOf(w, 1, 0).exists()).toBe(false);
    expect(cellOf(w, 3, 0).exists()).toBe(false);
    expect(cellOf(w, 4, 0).exists()).toBe(true);
    // (6,0)：非冻结行 + 冻结列，left 吸附为 0、margin-top 写内容坐标 168、不写 top（随纵向滚动）
    const c60 = cellOf(w, 6, 0);
    expect(c60.exists()).toBe(true);
    expect(c60.element.style.left).toBe('0px');
    expect(c60.element.style.marginLeft).toBe('0px');
    expect(c60.element.style.marginTop).toBe('168px');
    expect(c60.element.style.top).toBe('');
    expect(c60.element.style.clipPath).toBe('');
    expect(c60.classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-x']));
    expect(c60.classes()).not.toContain('is-frozen-y');
    expect(w.findAll('.freeze-line').length).toBe(2);
  });

  it('滚入冻结带的格子保留渲染、不写 clip-path，靠冻结层级遮盖', async () => {
    const w = mountComp(Grid, { before: () => { S.addSheet('测试'); S.freezeAt(1, 1); } });
    await settle();
    scrollGrid(w, { top: 150, left: 150 });
    await settle();
    // 第 6 行（内容 top 168）有一半滚进冻结行带：仍按内容坐标渲染，不裁剪，由粘性冻结行盖住
    const c60 = cellOf(w, 6, 0);
    expect(c60.exists()).toBe(true);
    expect(c60.element.style.marginTop).toBe('168px');
    expect(c60.element.style.left).toBe('0px');
    expect(c60.element.style.clipPath).toBe('');
    expect(c60.classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-x']));
    // 冻结行上的非冻结列（0,1）：整格落在冻结列带后面也照常渲染，不裁剪
    const c01 = cellOf(w, 0, 1);
    expect(c01.exists()).toBe(true);
    expect(c01.element.style.top).toBe('0px');
    expect(c01.element.style.marginLeft).toBe('96px');
    expect(c01.element.style.left).toBe('');
    expect(c01.element.style.clipPath).toBe('');
    expect(c01.classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-y']));
    expect(c01.classes()).not.toContain('is-frozen-x');
    // (0,2) 同样不写 clip-path
    const c02 = cellOf(w, 0, 2);
    expect(c02.exists()).toBe(true);
    expect(c02.element.style.marginLeft).toBe('192px');
    expect(c02.element.style.clipPath).toBe('');
    // 左上角交叉格 (0,0)：双轴吸附、不裁剪
    const a1 = cellOf(w, 0, 0);
    expect(a1.element.style.left).toBe('0px');
    expect(a1.element.style.top).toBe('0px');
    expect(a1.element.style.clipPath).toBe('');
    expect(a1.classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-x', 'is-frozen-y']));
  });

  it('跨冻结区的选区拆成多块叠加层，每块按冻结轴粘性定位', async () => {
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
    // 冻结行 × 冻结列块（0..0 × 0..0）：双轴粘性，left / top / margin 均为 0，尺寸 1×1
    const both = sel.find((b) => b.classes('is-frozen-x') && b.classes('is-frozen-y'));
    expect(both).toBeTruthy();
    expect(both.classes()).toContain('is-frozen');
    expect(both.element.style.left).toBe('0px');
    expect(both.element.style.top).toBe('0px');
    expect(both.element.style.marginLeft).toBe('0px');
    expect(both.element.style.marginTop).toBe('0px');
    expect(both.element.style.width).toBe('96px');
    expect(both.element.style.height).toBe('28px');
    // 非冻结行 × 非冻结列块（1..3 × 1..2）：内容坐标绝对定位（left 96、top 28），不裁剪
    const normal = sel.find((b) => !b.classes('is-frozen'));
    expect(normal).toBeTruthy();
    expect(normal.element.style.left).toBe('96px');
    expect(normal.element.style.top).toBe('28px');
    expect(normal.element.style.width).toBe('192px');
    expect(normal.element.style.height).toBe('84px');
    expect(normal.element.style.clipPath).toBe('');
    // 仅冻结行块（0..0 × 1..2）：top 吸附 0、margin-left 写内容坐标 96、不写 left
    const yOnly = sel.find((b) => b.classes('is-frozen-y') && !b.classes('is-frozen-x'));
    expect(yOnly).toBeTruthy();
    expect(yOnly.element.style.top).toBe('0px');
    expect(yOnly.element.style.marginTop).toBe('0px');
    expect(yOnly.element.style.marginLeft).toBe('96px');
    expect(yOnly.element.style.left).toBe('');
    expect(yOnly.element.style.width).toBe('192px');
    expect(yOnly.element.style.height).toBe('28px');
    // 仅冻结列块（1..3 × 0..0）：left 吸附 0、margin-top 写内容坐标 28、不写 top
    const xOnly = sel.find((b) => b.classes('is-frozen-x') && !b.classes('is-frozen-y'));
    expect(xOnly).toBeTruthy();
    expect(xOnly.element.style.left).toBe('0px');
    expect(xOnly.element.style.marginLeft).toBe('0px');
    expect(xOnly.element.style.marginTop).toBe('28px');
    expect(xOnly.element.style.top).toBe('');
    expect(xOnly.element.style.width).toBe('96px');
    expect(xOnly.element.style.height).toBe('84px');
    // 活动框 1 块，位于冻结格内：双轴粘性，left / top / margin 均为 0
    const act = w.findAll('.active-box');
    expect(act.length).toBe(1);
    expect(act[0].classes()).toEqual(expect.arrayContaining(['is-frozen', 'is-frozen-x', 'is-frozen-y']));
    expect(act[0].element.style.left).toBe('0px');
    expect(act[0].element.style.top).toBe('0px');
    expect(act[0].element.style.marginLeft).toBe('0px');
    expect(act[0].element.style.marginTop).toBe('0px');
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
