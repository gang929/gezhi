// @vitest-environment happy-dom
// 排序与筛选（批次 2 第 13 项）组件与接入测试：
// FilterMenu、Grid 表头漏斗 / 筛选隐藏行 / 右键入口、SortDialog、AdvancedFilterDialog、
// Toolbar 面板、StatusBar 筛选状态与 App 快捷键 Ctrl+Shift+L。
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import FilterMenu from '../src/components/FilterMenu.vue';
import SortDialog from '../src/components/SortDialog.vue';
import AdvancedFilterDialog from '../src/components/AdvancedFilterDialog.vue';
import Grid from '../src/components/Grid.vue';
import App from '../src/App.vue';
import * as StaticStore from '../src/stores/workbook.js';

const mounted = [];

function makeStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

function freshStore() {
  Object.defineProperty(globalThis, 'localStorage', { value: makeStorage(), configurable: true, writable: true });
  StaticStore.initWorkbook();
}

function mountComp(comp, options = {}) {
  const wrapper = mount(comp, { attachTo: document.body, ...options });
  mounted.push(wrapper);
  return wrapper;
}

async function flush() {
  await nextTick();
  await nextTick();
}

function press(el, props = {}) {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...props });
  el.dispatchEvent(ev);
  return ev;
}

function firePointer(el, type = 'pointerdown', props = {}) {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries({ button: 0, pointerType: 'mouse', clientX: 20, clientY: 20, ...props })) {
    Object.defineProperty(ev, k, { value: v });
  }
  el.dispatchEvent(ev);
  return ev;
}

function fireContext(el, props = {}) {
  const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ...props });
  el.dispatchEvent(ev);
  return ev;
}

function setInput(el, value) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function setSelect(el, value) {
  el.value = value;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function setCheck(el, checked) {
  el.checked = checked;
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

// 城市 / 金额 三行数据（A1:B4），A1 选中后开启自动筛选
function seedFilterData(S) {
  S.addSheet('筛选');
  S.setRaw(0, 0, '城市');
  S.setRaw(0, 1, '金额');
  S.setRaw(1, 0, '北京');
  S.setRaw(1, 1, '120');
  S.setRaw(2, 0, '上海');
  S.setRaw(2, 1, '80');
  S.setRaw(3, 0, '北京');
  S.setRaw(3, 1, '200');
  S.selectCell(0, 0);
}

// 带组 / 名 / 分的数据表（A1:C5）
function seedSortData(S) {
  S.addSheet('排序');
  const rows = [
    ['组', '名', '分'],
    ['B', '小王', '90'],
    ['A', '小李', '80'],
    ['B', '小张', '70'],
    ['A', '小赵', '80'],
  ];
  rows.forEach((row, r) => row.forEach((v, c) => S.setRaw(r, c, v)));
}

async function setupApp(seed = seedFilterData) {
  freshStore();
  const S = StaticStore;
  seed(S);
  const w = mountComp(App);
  await flush();
  const scroller = w.find('.grid-scroll').element;
  scroller.getBoundingClientRect = () => ({ left: 100, top: 50, right: 900, bottom: 550, width: 800, height: 500, x: 100, y: 50 });
  return { S, w, scroller };
}

async function setupGrid(seed = seedFilterData) {
  freshStore();
  const S = StaticStore;
  seed(S);
  const grid = mountComp(Grid);
  await flush();
  const scroller = grid.find('.grid-scroll').element;
  scroller.getBoundingClientRect = () => ({ left: 100, top: 50, right: 900, bottom: 550, width: 800, height: 500, x: 100, y: 50 });
  const cell = (r, c) => grid.find(`.cell[data-r="${r}"][data-c="${c}"]`).element;
  return { S, grid, scroller, cell };
}

beforeEach(() => {
  document.body.innerHTML = '';
  for (const [prop, value] of [['clientWidth', 800], ['clientHeight', 500]]) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
});

afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
  document.body.innerHTML = '';
  delete globalThis.localStorage;
});

describe('FilterMenu 列筛选面板', () => {
  async function openMenu(col = 0) {
    freshStore();
    const S = StaticStore;
    seedFilterData(S);
    expect(S.toggleAutoFilter()).toBe(true);
    const w = mountComp(FilterMenu, { props: { col, x: 40, y: 40 } });
    await flush();
    return { S, w };
  }

  it('按值筛选：统计计数、搜索过滤、取消勾选后确定 → 条件写入并隐藏行', async () => {
    const { S, w } = await openMenu(0);
    let checks = w.findAll('.filter-value-check');
    expect(checks.length).toBe(2);
    const labels = w.findAll('.filter-value').map((n) => n.text());
    expect(labels[0]).toContain('北京');
    expect(labels[0]).toContain('2');
    expect(labels[1]).toContain('上海');

    // 搜索只影响显示
    setInput(w.find('.filter-search').element, '上');
    await flush();
    checks = w.findAll('.filter-value-check');
    expect(checks.length).toBe(1);
    expect(w.findAll('.filter-value')[0].text()).toContain('上海');
    setInput(w.find('.filter-search').element, '不存在');
    await flush();
    expect(w.find('.filter-empty').exists()).toBe(true);
    setInput(w.find('.filter-search').element, '');
    await flush();

    // 全部勾选时「清除此列筛选」禁用
    expect(w.find('.filter-btn-clear').element.disabled).toBe(true);

    // 取消勾选「上海」→ 确定
    checks = w.findAll('.filter-value-check');
    setCheck(checks[1].element, false);
    await flush();
    await w.find('.filter-btn-ok').trigger('click');
    await flush();
    expect(S.state.filter.criteria[0]).toEqual({ type: 'values', values: ['北京'] });
    expect(S.filterHiddenRows.value).toEqual({ 2: true });
    expect(w.emitted('close')).toBeTruthy();
  });

  it('再次打开回显已选值；全选 = 清除该列筛选', async () => {
    freshStore();
    const S = StaticStore;
    seedFilterData(S);
    S.toggleAutoFilter();
    S.setFilterCriterion(0, { type: 'values', values: ['北京'] });
    const w = mountComp(FilterMenu, { props: { col: 0, x: 40, y: 40 } });
    await flush();
    const checks = w.findAll('.filter-value-check');
    expect(checks.map((c) => c.element.checked)).toEqual([true, false]);
    await flush();
    expect(w.find('.filter-btn-clear').element.disabled).toBe(false);

    // 勾上「上海」后全部勾选 → 确定即清除该列条件
    setCheck(checks[1].element, true);
    await flush();
    await w.find('.filter-btn-ok').trigger('click');
    await flush();
    expect(S.state.filter.criteria[0]).toBeUndefined();
    expect(S.filterHiddenRows.value).toEqual({});
    expect(w.emitted('close')).toBeTruthy();
  });

  it('按条件筛选：文本 / 数字 / 前 10 项，非法输入提示且不关闭', async () => {
    // A 列（城市）：文本条件
    const { S, w } = await openMenu(0);
    await w.find('.filter-tab-cond').trigger('click');
    await flush();
    expect(w.find('.filter-cond-type').element.value).toBe('text');
    setInput(w.find('.filter-cond-text').element, '北');
    await flush();
    await w.find('.filter-btn-ok').trigger('click');
    await flush();
    expect(S.state.filter.criteria[0]).toEqual({ type: 'text', op: 'contains', text: '北' });
    expect(S.filterHiddenRows.value).toEqual({ 2: true });
    expect(w.emitted('close').length).toBe(1);

    // B 列（金额）：数字条件与前 10 项，打开时默认按值页
    const w2 = mountComp(FilterMenu, { props: { col: 1, x: 40, y: 40 } });
    await flush();
    await w2.find('.filter-tab-cond').trigger('click');
    await flush();
    setSelect(w2.find('.filter-cond-type').element, 'number');
    await flush();
    expect(w2.find('.filter-cond-op').element.value).toBe('gt');
    // 空值 → 提示且不关闭
    await w2.find('.filter-btn-ok').trigger('click');
    await flush();
    expect(S.ui.toast).toContain('有效的数值');
    expect(w2.emitted('close')).toBeFalsy();
    expect(S.state.filter.criteria[1]).toBeUndefined();

    // 数字 > 100 → 上海 80 被隐藏（再与 A 列文本条件叠加仍是 2 隐藏）
    setInput(w2.find('.filter-cond-v1').element, '100');
    await flush();
    await w2.find('.filter-btn-ok').trigger('click');
    await flush();
    expect(S.state.filter.criteria[1]).toEqual({ type: 'number', op: 'gt', v1: 100 });
    expect(S.filterHiddenRows.value).toEqual({ 2: true });
    expect(w2.emitted('close').length).toBe(1);

    // 重新打开（回显数字条件）→ 介于：填了较小值没填较大值 → 提示且不关闭
    const w3 = mountComp(FilterMenu, { props: { col: 1, x: 40, y: 40 } });
    await flush();
    expect(w3.find('.filter-tab-cond').classes()).toContain('is-on');
    expect(w3.find('.filter-cond-type').element.value).toBe('number');
    expect(w3.find('.filter-cond-v1').element.value).toBe('100');
    setSelect(w3.find('.filter-cond-op').element, 'between');
    await flush();
    expect(w3.find('.filter-cond-v2').exists()).toBe(true);
    await w3.find('.filter-btn-ok').trigger('click');
    await flush();
    expect(S.ui.toast).toContain('结束数值');
    expect(w3.emitted('close')).toBeFalsy();

    // 切换为前 10 项：最大 1 项 → 只剩 200（第 4 行）
    setSelect(w3.find('.filter-cond-type').element, 'top10');
    await flush();
    setInput(w3.find('.filter-top-n').element, '1');
    await flush();
    await w3.find('.filter-btn-ok').trigger('click');
    await flush();
    expect(S.state.filter.criteria[1]).toEqual({ type: 'top10', n: 1, percent: false, bottom: false });
    expect(S.filterHiddenRows.value).toEqual({ 1: true, 2: true });
    expect(w3.emitted('close').length).toBe(1);
  });

  it('清除此列筛选、Esc、点面板外关闭；点到表头漏斗按钮不自行关闭', async () => {
    const { S, w } = await openMenu(0);
    // 没有条件时清除按钮禁用
    expect(w.find('.filter-btn-clear').element.disabled).toBe(true);

    // Esc 关闭
    press(w.find('.filter-menu').element, { key: 'Escape' });
    await flush();
    expect(w.emitted('close')).toBeTruthy();

    // 点面板内不关闭（非按钮元素不触发 window 捕获关闭）
    const w2 = mountComp(FilterMenu, { props: { col: 0, x: 40, y: 40 } });
    await flush();
    firePointer(w2.find('.filter-menu-title').element, 'pointerdown');
    await flush();
    expect(w2.emitted('close')).toBeFalsy();
    // 点面板外关闭
    firePointer(document.body, 'pointerdown');
    await flush();
    expect(w2.emitted('close')).toBeTruthy();

    // 挂个假漏斗按钮：点它时不关闭（由 Grid 负责开关切换）
    const w3 = mountComp(FilterMenu, { props: { col: 0, x: 40, y: 40 } });
    await flush();
    const fakeBtn = document.createElement('button');
    fakeBtn.className = 'filter-btn';
    document.body.appendChild(fakeBtn);
    firePointer(fakeBtn, 'pointerdown');
    await flush();
    expect(w3.emitted('close')).toBeFalsy();

    // 已有条件时点「清除此列筛选」
    S.setFilterCriterion(0, { type: 'text', op: 'contains', text: '北' });
    const w4 = mountComp(FilterMenu, { props: { col: 0, x: 40, y: 40 } });
    await flush();
    expect(w4.find('.filter-tab-cond').classes()).toContain('is-on');
    expect(w4.find('.filter-cond-text').element.value).toBe('北');
    expect(w4.find('.filter-btn-clear').element.disabled).toBe(false);
    await w4.find('.filter-btn-clear').trigger('click');
    await flush();
    expect(S.state.filter.criteria[0]).toBeUndefined();
    expect(S.filterHiddenRows.value).toEqual({});
    expect(w4.emitted('close')).toBeTruthy();
  });
});

describe('Grid 表头漏斗按钮、筛选隐藏行与右键排序筛选', () => {
  it('漏斗按钮按列渲染；筛选生效后隐藏行不再渲染；点击按钮开关面板', async () => {
    freshStore();
    const S = StaticStore;
    seedFilterData(S);
    expect(S.toggleAutoFilter()).toBe(true);
    const grid = mountComp(Grid);
    await flush();
    let btns = grid.findAll('.filter-btn');
    expect(btns.map((b) => b.attributes('data-c'))).toEqual(['0', '1']);
    expect(grid.find('.cell[data-r="2"][data-c="0"]').exists()).toBe(true);

    // 筛选：城市包含「北」→ 第 3 行（上海）不渲染；A 列漏斗高亮
    S.setFilterCriterion(0, { type: 'text', op: 'contains', text: '北' });
    await flush();
    expect(grid.find('.cell[data-r="2"][data-c="0"]').exists()).toBe(false);
    expect(grid.find('.cell[data-r="3"][data-c="0"]').exists()).toBe(true);
    expect(grid.find('.filter-btn[data-c="0"]').classes()).toContain('is-active');
    expect(grid.find('.filter-btn[data-c="1"]').classes()).not.toContain('is-active');

    // 点击 A 列漏斗：打开面板；再点关闭
    const btnA = grid.find('.filter-btn[data-c="0"]');
    btnA.element.getBoundingClientRect = () => ({ left: 150, top: 78, right: 168, bottom: 96, width: 18, height: 18, x: 150, y: 78 });
    await btnA.trigger('click');
    await flush();
    expect(grid.find('.filter-menu').exists()).toBe(true);
    expect(grid.find('.filter-menu-title').text()).toContain('A 列');
    expect(btnA.attributes('aria-expanded')).toBe('true');
    await btnA.trigger('click');
    await flush();
    expect(grid.find('.filter-menu').exists()).toBe(false);

    // 打开 A 列面板后点 B 列漏斗：切到 B 列而不是被点外关闭
    await grid.find('.filter-btn[data-c="0"]').trigger('click');
    await flush();
    await grid.find('.filter-btn[data-c="1"]').trigger('click');
    await flush();
    expect(grid.find('.filter-menu').exists()).toBe(true);
    expect(grid.find('.filter-menu-title').text()).toContain('B 列');

    // 清除筛选后按钮消失、隐藏行恢复
    S.clearFilter();
    await flush();
    expect(grid.findAll('.filter-btn').length).toBe(0);
    expect(grid.find('.cell[data-r="2"][data-c="0"]').exists()).toBe(true);

    // 无筛选时点单元格右键：有排序与筛选入口
    const c = grid.find('.cell[data-r="1"][data-c="0"]').element;
    fireContext(c, { clientX: 260, clientY: 120 });
    await flush();
    const labels = [...document.querySelectorAll('.ctx-menu .ctx-item')].map((b) => b.textContent);
    expect(labels.some((t) => t.includes('升序排序'))).toBe(true);
    expect(labels.some((t) => t.includes('降序排序'))).toBe(true);
    expect(labels.some((t) => t.includes('自定义排序'))).toBe(true);
    expect(labels.some((t) => t.includes('开启自动筛选'))).toBe(true);
    expect(labels.some((t) => t.includes('高级筛选'))).toBe(true);

    // 开启自动筛选后菜单文案变「清除筛选」
    S.selectCell(0, 0);
    S.toggleAutoFilter();
    await flush();
    fireContext(grid.find('.cell[data-r="1"][data-c="0"]').element, { clientX: 260, clientY: 120 });
    await flush();
    const labels2 = [...document.querySelectorAll('.ctx-menu .ctx-item')].map((b) => b.textContent);
    expect(labels2.some((t) => t.includes('清除筛选'))).toBe(true);
  });

  it('右键「升序排序 / 降序排序 / 清除筛选 / 自定义排序… / 高级筛选…」都能生效', async () => {
    freshStore();
    const S = StaticStore;
    S.addSheet('右键排序');
    const rows = [
      ['名', '数'],
      ['甲', '30'],
      ['乙', '10'],
      ['丙', '20'],
    ];
    rows.forEach((row, r) => row.forEach((v, c) => S.setRaw(r, c, v)));
    S.selectCell(1, 1); // B2
    const grid = mountComp(Grid);
    await flush();
    const cell = (r, c) => grid.find(`.cell[data-r="${r}"][data-c="${c}"]`).element;
    const clickItem = async (text) => {
      const b = [...document.querySelectorAll('.ctx-menu .ctx-item')].find((n) => n.textContent.includes(text));
      expect(b, `菜单项「${text}」`).toBeTruthy();
      b.click();
      await flush();
    };

    // 升序：按活动列 B 升序
    fireContext(cell(1, 1), { clientX: 260, clientY: 120 });
    await flush();
    await clickItem('升序排序');
    expect([S.state.cells.A2.raw, S.state.cells.A3.raw, S.state.cells.A4.raw]).toEqual(['乙', '丙', '甲']);

    // 降序
    fireContext(cell(1, 1), { clientX: 260, clientY: 120 });
    await flush();
    await clickItem('降序排序');
    expect([S.state.cells.A2.raw, S.state.cells.A3.raw, S.state.cells.A4.raw]).toEqual(['甲', '丙', '乙']);

    // 开启自动筛选（单元格在数据块里，单格取当前区域）
    S.selectCell(0, 0);
    await flush();
    fireContext(cell(1, 1), { clientX: 260, clientY: 120 });
    await flush();
    await clickItem('开启自动筛选');
    expect(S.state.filter).toMatchObject({ kind: 'auto', r1: 0, c1: 0, r2: 3, c2: 1 });
    S.setFilterCriterion(1, { type: 'number', op: 'gt', v1: 20 });
    await flush();
    // 此时 B 列从上到下是 30 / 20 / 10，> 20 只剩第 2 行
    expect(S.filterHiddenRows.value).toEqual({ 2: true, 3: true });
    expect(grid.find('.cell[data-r="2"][data-c="0"]').exists()).toBe(false);
    expect(grid.find('.cell[data-r="3"][data-c="0"]').exists()).toBe(false);

    // 清除筛选
    fireContext(cell(1, 1), { clientX: 260, clientY: 120 });
    await flush();
    await clickItem('清除筛选');
    expect(S.state.filter).toBeNull();
    expect(grid.find('.cell[data-r="3"][data-c="0"]').exists()).toBe(true);

    // 自定义排序… 打开对话框并关闭菜单
    fireContext(cell(1, 1), { clientX: 260, clientY: 120 });
    await flush();
    await clickItem('自定义排序…');
    expect(S.ui.sortDialog).toBe(true);
    expect(document.querySelector('.ctx-menu')).toBeNull();

    // 高级筛选… 打开对话框
    S.closeSortDialog();
    await flush();
    fireContext(cell(1, 1), { clientX: 260, clientY: 120 });
    await flush();
    await clickItem('高级筛选…');
    expect(S.ui.advFilterDialog).toBe(true);
    S.closeAdvancedFilterDialog();
  });
});

describe('SortDialog 排序对话框', () => {
  async function openDialog(seed = seedSortData) {
    freshStore();
    const S = StaticStore;
    seed(S);
    const w = mountComp(SortDialog);
    await flush();
    S.openSortDialog();
    await flush();
    return { S, w };
  }

  it('默认取当前区域、识别标题；单键降序排序后关闭并提示；可多键 + 自定义序列', async () => {
    const { S, w } = await openDialog();
    expect(w.find('.sort-dialog').exists()).toBe(true);
    expect(w.find('.sort-range').text()).toContain('A1:C5');
    expect(w.find('.sort-has-header').element.checked).toBe(true);
    expect(w.findAll('.sort-key').length).toBe(1);
    // 默认关键字 = 活动列（A 列）
    expect(w.find('.sort-key-index').element.value).toBe('0');
    expect(w.find('.sort-key-del').element.disabled).toBe(true);

    // 主要关键字降序（组 B 在 A 前）
    setSelect(w.findAll('.sort-key-order')[0].element, 'desc');
    await flush();
    await w.find('.sort-ok').trigger('click');
    await flush();
    expect(S.ui.sortDialog).toBe(false);
    expect(w.find('.sort-dialog').exists()).toBe(false);
    expect([1, 2, 3, 4].map((r) => S.state.cells['A' + (r + 1)].raw)).toEqual(['B', 'B', 'A', 'A']);
    expect([1, 2, 3, 4].map((r) => S.state.cells['B' + (r + 1)].raw)).toEqual(['小王', '小张', '小李', '小赵']);

    // 重新打开：多键（自定义序列 B,A + 分降序）
    S.openSortDialog();
    await flush();
    await w.find('.sort-key-add').trigger('click');
    await flush();
    expect(w.findAll('.sort-key').length).toBe(2);
    setSelect(w.findAll('.sort-key-on')[0].element, 'custom');
    await flush();
    expect(w.findAll('.sort-key-list').length).toBe(1);
    // 保存新自定义序列：自动选中它
    setInput(w.find('.sort-custom-input').element, 'B,A');
    await flush();
    await w.find('.sort-custom-add').trigger('click');
    await flush();
    expect(S.state.customLists).toEqual([['B', 'A']]);
    expect(w.find('.sort-key-list').element.value).toBe('custom:0');
    expect(w.find('.sort-custom-del').exists()).toBe(true);
    // 次要关键字：C 列降序
    setSelect(w.findAll('.sort-key-index')[1].element, '2');
    setSelect(w.findAll('.sort-key-order')[1].element, 'desc');
    await flush();
    await w.find('.sort-ok').trigger('click');
    await flush();
    expect(S.ui.sortDialog).toBe(false);
    expect([1, 2, 3, 4].map((r) => S.state.cells['B' + (r + 1)].raw)).toEqual(['小王', '小张', '小李', '小赵']);
    expect(S.state.cells.A2.raw).toBe('B');
    expect(S.state.cells.A5.raw).toBe('A');

    // 自定义序列至少两项
    S.openSortDialog();
    await flush();
    setInput(w.find('.sort-custom-input').element, '只有一项');
    await flush();
    await w.find('.sort-custom-add').trigger('click');
    await flush();
    expect(S.ui.toast).toContain('至少需要两项');
    expect(S.state.customLists.length).toBe(1);
  });

  it('按行排序：排序依据变为行号并标注标题行；取消勾选标题后不再标注', async () => {
    const { S, w } = await openDialog();
    setCheck(w.find('.sort-by-row').element, true);
    await flush();
    const opts = w.findAll('.sort-key-index option').map((o) => o.text());
    expect(opts[0]).toBe('第 1 行（标题行）');
    expect(opts[1]).toBe('第 2 行');

    // 取消「数据包含标题」：第一行也是数据，不再标注
    setCheck(w.find('.sort-has-header').element, false);
    await flush();
    expect(w.findAll('.sort-key-index option').map((o) => o.text())).toEqual(['第 1 行', '第 2 行', '第 3 行', '第 4 行', '第 5 行']);

    // 按第 2 行（小王 / 90）升序：90 排到左侧
    setSelect(w.find('.sort-key-index').element, '1');
    await flush();
    await w.find('.sort-ok').trigger('click');
    await flush();
    expect(S.ui.sortDialog).toBe(false);
    // hasHeader=false：第 1 列到第 3 列都参与；第 2 行按 90 < '小王' < 'B'（中文排在拉丁字母前）排成 90 / 小王 / B
    expect([S.state.cells.A2.raw, S.state.cells.B2.raw, S.state.cells.C2.raw]).toEqual(['90', '小王', 'B']);
    expect([S.state.cells.A1.raw, S.state.cells.B1.raw, S.state.cells.C1.raw]).toEqual(['分', '名', '组']);
    expect([S.state.cells.A4.raw, S.state.cells.B4.raw, S.state.cells.C4.raw]).toEqual(['70', '小张', 'B']);
  });

  it('Esc / 取消 / 点遮罩关闭；含合并单元格时排序失败并保持打开', async () => {
    const { S, w } = await openDialog();
    // Esc
    press(w.find('.sort-dialog').element, { key: 'Escape' });
    await flush();
    expect(S.ui.sortDialog).toBe(false);

    // 点遮罩
    S.openSortDialog();
    await flush();
    await w.find('.sort-dialog-mask').trigger('pointerdown');
    await flush();
    expect(S.ui.sortDialog).toBe(false);

    // 取消
    S.openSortDialog();
    await flush();
    await w.find('.sort-cancel').trigger('click');
    await flush();
    expect(S.ui.sortDialog).toBe(false);

    // 合并单元格 → 拒绝并保持打开
    S.selectCell(0, 0);
    S.moveSelection(1, 1, true);
    S.mergeSelection();
    S.selectCell(0, 0);
    S.openSortDialog();
    await flush();
    await w.find('.sort-ok').trigger('click');
    await flush();
    expect(S.ui.sortDialog).toBe(true);
    expect(S.ui.toast).toContain('合并单元格');
    expect(w.find('.sort-dialog').exists()).toBe(true);
  });
});

describe('AdvancedFilterDialog 高级筛选对话框', () => {
  async function openAdv() {
    freshStore();
    const S = StaticStore;
    S.addSheet('高级');
    const rows = [
      ['姓名', '部门', '金额'],
      ['张三', '销售', '120'],
      ['李四', '财务', '80'],
      ['王五', '销售', '300'],
      ['赵六', '财务', '150'],
    ];
    rows.forEach((row, r) => row.forEach((v, c) => S.setRaw(r, c, v)));
    S.setRaw(0, 4, '部门');
    S.setRaw(0, 5, '金额');
    S.setRaw(1, 4, '销售');
    S.setRaw(1, 5, '>100');
    S.setRaw(2, 4, '财务');
    S.setRaw(2, 5, '>=150');
    S.selectCell(0, 0);
    S.moveSelection(4, 2, true);
    const w = mountComp(AdvancedFilterDialog);
    await flush();
    S.openAdvancedFilterDialog();
    await flush();
    return { S, w };
  }

  it('非法条件地址提示并保持打开；合法条件应用后关闭；再次打开回显条件区域', async () => {
    const { S, w } = await openAdv();
    expect(w.find('.advf-info').text()).toContain('A1:C5');

    // 空地址
    await w.find('.advf-ok').trigger('click');
    await flush();
    expect(S.ui.advFilterDialog).toBe(true);
    expect(S.ui.toast).toContain('条件区域');

    // 非法地址
    setInput(w.find('.advf-criteria').element, 'ZZ99');
    await flush();
    await w.find('.advf-ok').trigger('click');
    await flush();
    expect(S.ui.advFilterDialog).toBe(true);

    // 合法条件区域 → 应用并关闭
    setInput(w.find('.advf-criteria').element, 'E1:F3');
    await flush();
    await w.find('.advf-ok').trigger('click');
    await flush();
    expect(S.ui.advFilterDialog).toBe(false);
    expect(w.find('.advf-dialog').exists()).toBe(false);
    expect(S.state.filter).toMatchObject({ kind: 'advanced', cr1: 0, cc1: 4, cr2: 2, cc2: 5 });
    expect(S.filterHiddenRows.value).toEqual({ 2: true });

    // 再次打开：回显当前条件区域
    S.openAdvancedFilterDialog();
    await flush();
    expect(w.find('.advf-criteria').element.value).toBe('E1:F3');
    expect(w.find('.advf-copy').element.value).toBe('');

    // 复制到 H1 → 关闭、不隐藏原区域、表头与匹配行写入 H1:J4
    setInput(w.find('.advf-copy').element, 'H1');
    await flush();
    await w.find('.advf-ok').trigger('click');
    await flush();
    expect(S.ui.advFilterDialog).toBe(false);
    expect(S.state.cells.H1.raw).toBe('姓名');
    expect(S.state.cells.H4.raw).toBe('赵六');

    // 目标与数据区重叠 → 保持打开
    S.openAdvancedFilterDialog();
    await flush();
    setInput(w.find('.advf-criteria').element, 'E1:F3');
    setInput(w.find('.advf-copy').element, 'A1');
    await flush();
    await w.find('.advf-ok').trigger('click');
    await flush();
    expect(S.ui.advFilterDialog).toBe(true);
    expect(S.ui.toast).toContain('重叠');

    // Esc 关闭、取消按钮关闭
    press(w.find('.advf-dialog').element, { key: 'Escape' });
    await flush();
    expect(S.ui.advFilterDialog).toBe(false);
    S.openAdvancedFilterDialog();
    await flush();
    await w.find('.advf-cancel').trigger('click');
    await flush();
    expect(S.ui.advFilterDialog).toBe(false);
  });
});

describe('工具栏面板、状态栏筛选状态与 Ctrl+Shift+L', () => {
  it('工具栏排序筛选面板：快速升序 / 开启筛选 / 清除筛选 / 自定义排序 / 高级筛选入口', async () => {
    const { S, w } = await setupApp();
    await w.find('.tb-sort-btn').trigger('click');
    await flush();
    expect(w.find('.tb-sort-panel').exists()).toBe(true);
    expect(w.find('.tb-auto-filter').text()).toContain('开启自动筛选');

    // 开启自动筛选
    await w.find('.tb-auto-filter').trigger('click');
    await flush();
    expect(S.state.filter).toMatchObject({ kind: 'auto', r1: 0, c1: 0, r2: 3, c2: 1 });
    expect(w.find('.status-filter').exists()).toBe(false);

    // 设置条件后状态栏显示 筛选 可见/总数
    S.setFilterCriterion(0, { type: 'text', op: 'contains', text: '北' });
    await flush();
    expect(w.find('.status-filter').text()).toContain('2/3');

    // 再打开面板：文案变「清除筛选」→ 清除
    await w.find('.tb-sort-btn').trigger('click');
    await flush();
    if (!w.find('.tb-sort-panel').exists()) {
      await w.find('.tb-sort-btn').trigger('click');
      await flush();
    }
    expect(w.find('.tb-auto-filter').text()).toContain('清除筛选');
    await w.find('.tb-auto-filter').trigger('click');
    await flush();
    expect(S.state.filter).toBeNull();
    expect(w.find('.filter-btn').exists()).toBe(false);
    expect(w.find('.status-filter').exists()).toBe(false);

    // 快速升序（活动格 A1 → 按当前区域 A 列排）
    S.selectCell(1, 1);
    await flush();
    await w.find('.tb-sort-btn').trigger('click');
    await flush();
    await w.find('.tb-sort-asc').trigger('click');
    await flush();
    expect(S.ui.toast).toContain('已排序');
    // 按 B 列金额升序：上海(80)、北京(120)、北京(200)
    expect([S.state.cells.A2.raw, S.state.cells.A3.raw, S.state.cells.A4.raw]).toEqual(['上海', '北京', '北京']);
    expect([S.state.cells.B2.raw, S.state.cells.B3.raw, S.state.cells.B4.raw]).toEqual(['80', '120', '200']);

    // 自定义排序… 打开对话框
    await w.find('.tb-sort-btn').trigger('click');
    await flush();
    await w.find('.tb-sort-custom').trigger('click');
    await flush();
    expect(S.ui.sortDialog).toBe(true);
    expect(w.find('.tb-sort-panel').exists()).toBe(false);
    expect(w.find('.sort-dialog').exists()).toBe(true);
    S.closeSortDialog();
    await flush();

    // 高级筛选… 打开对话框
    await w.find('.tb-sort-btn').trigger('click');
    await flush();
    await w.find('.tb-adv-filter').trigger('click');
    await flush();
    expect(S.ui.advFilterDialog).toBe(true);
    expect(w.find('.advf-dialog').exists()).toBe(true);
    S.closeAdvancedFilterDialog();
    await flush();
  });

  it('Ctrl+Shift+L 开关自动筛选；对话框打开时全局快捷键不触发', async () => {
    const { S, w, scroller } = await setupApp();
    press(scroller, { key: 'L', ctrlKey: true, shiftKey: true });
    await flush();
    expect(S.state.filter).toMatchObject({ kind: 'auto', r1: 0, c1: 0, r2: 3, c2: 1 });
    expect(w.findAll('.filter-btn').length).toBe(2);

    press(scroller, { key: 'L', ctrlKey: true, shiftKey: true });
    await flush();
    expect(S.state.filter).toBeNull();
    expect(w.findAll('.filter-btn').length).toBe(0);

    // 排序对话框打开时：Ctrl+Shift+L 不生效
    S.selectCell(0, 0);
    S.openSortDialog();
    await flush();
    press(scroller, { key: 'L', ctrlKey: true, shiftKey: true });
    await flush();
    expect(S.state.filter).toBeNull();
    S.closeSortDialog();
    await flush();

    // 高级筛选对话框打开时同样屏蔽
    S.openAdvancedFilterDialog();
    await flush();
    press(scroller, { key: 'L', ctrlKey: true, shiftKey: true });
    await flush();
    expect(S.state.filter).toBeNull();
    S.closeAdvancedFilterDialog();
    await flush();

    // 关闭后恢复：Ctrl+Shift+L 开启
    press(scroller, { key: 'l', ctrlKey: true, shiftKey: true });
    await flush();
    expect(S.state.filter).toMatchObject({ kind: 'auto' });
  });
});
