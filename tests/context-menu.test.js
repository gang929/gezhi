// @vitest-environment happy-dom
// 右键上下文菜单与快捷键补齐（批次 2 第 12 项）：
// cycleRefAt / 填充 / 格式对话框底层、ContextMenu 组件、Grid 单元格与行列标题菜单、SheetTabs 菜单、App 快捷键与格式对话框。
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import ContextMenu from '../src/components/ContextMenu.vue';
import Grid from '../src/components/Grid.vue';
import SheetTabs from '../src/components/SheetTabs.vue';
import App from '../src/App.vue';
import * as StaticStore from '../src/stores/workbook.js';

const mounted = [];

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

async function loadStore() {
  const storage = makeStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  vi.resetModules();
  const store = await import('../src/stores/workbook.js');
  store.initWorkbook();
  return { S: store, storage };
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

function firePointer(el, type, props = {}) {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries({ button: 0, pointerType: 'mouse', clientX: 20, clientY: 20, ...props })) {
    Object.defineProperty(ev, k, { value: v });
  }
  el.dispatchEvent(ev);
  return ev;
}

function press(el, props = {}) {
  const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...props });
  el.dispatchEvent(ev);
  return ev;
}

function fireContext(el, props = {}) {
  const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ...props });
  el.dispatchEvent(ev);
  return ev;
}

const menuRoot = () => document.querySelector('.ctx-menu');

function menuItem(label) {
  return [...document.querySelectorAll('.ctx-menu .ctx-item')].find((b) => b.textContent.includes(label));
}

async function clickMenu(label) {
  const btn = menuItem(label);
  expect(btn, `菜单项「${label}」`).toBeTruthy();
  btn.click();
  await nextTick();
  await nextTick();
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

// =====================================================================
// 一、工具与 store 底层
// =====================================================================
describe('上下文菜单与快捷键：工具与 store 底层', () => {
  it('cycleRefAt：F4 循环引用形式，跳过函数名 / 文本与越界片段', async () => {
    const { cycleRefAt } = await import('../src/core/utils.js');
    let r = cycleRefAt('=SUM(A1:B2)', 6);
    expect(r).toEqual({ text: '=SUM($A$1:B2)', start: 5, end: 9 });
    r = cycleRefAt(r.text, r.end);
    expect(r.text).toBe('=SUM(A$1:B2)');
    r = cycleRefAt(r.text, r.end);
    expect(r.text).toBe('=SUM($A1:B2)');
    r = cycleRefAt(r.text, r.end);
    expect(r.text).toBe('=SUM(A1:B2)');
    expect(cycleRefAt('普通文本', 2)).toBe(null);
    expect(cycleRefAt('=LOG10(A2)', 2).text).toBe('=LOG10($A$2)');
    expect(cycleRefAt('=ZZ9999', 4)).toBe(null); // 超出 52 列 / 2000 行
    expect(cycleRefAt('', 0)).toBe(null);
  });

  it('fillDirection / fillSelectionFromActive：公式平移、保留目标样式、一步撤销', async () => {
    const { S } = await loadStore();
    S.addSheet('填充');
    S.setRaw(0, 0, '1');
    S.setRaw(0, 1, '=A1*10');
    S.selectCell(0, 0);
    S.moveSelection(2, 1, true); // A1:B3
    expect(S.fillDirection('down')).toBe(true);
    expect(S.state.cells.A2.raw).toBe('1');
    expect(S.state.cells.A3.raw).toBe('1');
    expect(S.state.cells.B2.raw).toBe('=A2*10');
    expect(S.state.cells.B3.raw).toBe('=A3*10');
    expect(S.results.value.B2.value).toBe(10);
    S.undo();
    expect(S.state.cells.A2).toBeUndefined();
    expect(S.state.cells.B2).toBeUndefined();

    // 向右填充
    S.setRaw(3, 0, '5');
    S.selectCell(3, 0);
    S.moveSelection(0, 2, true); // A4:C4
    expect(S.fillDirection('right')).toBe(true);
    expect(S.state.cells.B4.raw).toBe('5');
    expect(S.state.cells.C4.raw).toBe('5');
    S.undo();
    expect(S.state.cells.B4).toBeUndefined();
    expect(S.state.cells.C4).toBeUndefined();

    // 单行 / 单列或非法方向：提示并返回 false
    S.selectCell(0, 0);
    expect(S.fillDirection('down')).toBe(false);
    expect(S.ui.toast).toContain('向下填充');
    expect(S.fillDirection('right')).toBe(false);
    expect(S.ui.toast).toContain('向右填充');
    expect(S.fillDirection('up')).toBe(false);

    // Ctrl+Enter：从活动格填满选区，保留目标原有样式，一步撤销
    S.setRaw(4, 0, '7');
    S.setRaw(4, 1, '旧');
    S.setStyle(4, 1, { fill: '#f2b84b' });
    S.selectCell(4, 0);
    S.moveSelection(1, 2, true); // A5:C6
    expect(S.fillSelectionFromActive()).toBe(true);
    expect(S.state.cells.B5.raw).toBe('7');
    expect(S.state.cells.A6.raw).toBe('7');
    expect(S.state.cells.C6.raw).toBe('7');
    expect(S.state.cells.B5.style).toEqual({ fill: '#f2b84b' });
    S.undo();
    expect(S.state.cells.B5.raw).toBe('旧');
    expect(S.state.cells.B5.style).toEqual({ fill: '#f2b84b' });
    expect(S.state.cells.A6).toBeUndefined();

    // 活动格为空或只选一格时返回 false / 提示
    S.selectCell(20, 0);
    S.moveSelection(0, 1, true);
    expect(S.fillSelectionFromActive()).toBe(false);
    expect(S.ui.toast).toContain('没有可填充');
    S.selectCell(4, 0);
    expect(S.fillSelectionFromActive()).toBe(false);
  });

  it('applyFormatDialog：一次应用样式与边框，空格不新建，可撤销', async () => {
    const { S } = await loadStore();
    S.addSheet('格式');
    S.setRaw(6, 0, '标题');
    S.selectCell(6, 0);
    S.moveSelection(1, 1, true); // A7:B8
    expect(S.openFormatDialog()).toBe(true);
    expect(S.ui.formatDialog).toBe(true);
    expect(S.applyFormatDialog({ fmt: 'percent', bold: true, italic: null, color: '#b42318', fill: '#fdf3d8' }, 'all')).toBe(true);
    expect(S.ui.formatDialog).toBe(false);
    // 只有已有内容的 A7 被修改，空格 B7 / A8 / B8 不新建
    expect(S.state.cells.A7.style).toMatchObject({ fmt: 'percent', bold: true, color: '#b42318', fill: '#fdf3d8' });
    expect(S.state.cells.A7.style.italic).toBeUndefined();
    expect(S.state.cells.B7).toBeUndefined();
    expect(S.state.cells.A8).toBeUndefined();
    expect(S.state.cells.B8).toBeUndefined();
    expect(Object.keys(S.state.cells.A7.style.border).sort()).toEqual(['b', 'l', 'r', 't']);
    expect(S.state.cells.A7.style.border.t).toEqual({ s: 'thin', c: S.BORDER_DEFAULT_COLOR });

    // 外侧框线：四格都有内容时各自只保留外侧边
    S.setRaw(6, 1, 'B7');
    S.setRaw(7, 0, 'A8');
    S.setRaw(7, 1, 'B8');
    S.selectCell(6, 0);
    S.moveSelection(1, 1, true);
    expect(S.applyFormatDialog({}, 'outer')).toBe(true);
    const sides = (k) => Object.keys(S.state.cells[k].style.border || {}).sort().join(',');
    expect(sides('A7')).toBe('l,t');
    expect(sides('B7')).toBe('r,t');
    expect(sides('A8')).toBe('b,l');
    expect(sides('B8')).toBe('b,r');

    // 无边框 + 清除加粗
    expect(S.applyFormatDialog({ bold: null }, 'none')).toBe(true);
    expect(S.state.cells.A7.style.border).toBeUndefined();
    expect(S.state.cells.A7.style.bold).toBeUndefined();
    // 撤销恢复上一步（外侧框线那一步）+ 恢复加粗
    S.undo();
    expect(Object.keys(S.state.cells.A7.style.border).sort()).toEqual(['l', 't']);
    expect(S.state.cells.A7.style.bold).toBe(true);

    // 关闭
    S.openFormatDialog();
    expect(S.closeFormatDialog()).toBe(true);
    expect(S.ui.formatDialog).toBe(false);
    expect(S.closeFormatDialog()).toBe(false);
  });
});

// =====================================================================
// 二、ContextMenu 组件
// =====================================================================
describe('ContextMenu 组件', () => {
  it('视口内夹取定位、角色与勾选状态、键盘导航 / Esc / 点外 / 滚动关闭', async () => {
    const items = [
      { id: 'copy', label: '复制', shortcut: 'Ctrl+C' },
      { id: 'merge', label: '合并', checked: false },
      { id: 'lock', label: '锁定', disabled: true },
      { separator: true },
      { id: 'del', label: '删除', danger: true, checked: true },
    ];
    const w = mountComp(ContextMenu, {
      props: { x: window.innerWidth - 20, y: window.innerHeight - 20, items, label: '测试菜单' },
    });
    await nextTick();
    const root = w.find('.ctx-menu');
    expect(root.attributes('role')).toBe('menu');
    expect(root.attributes('aria-label')).toBe('测试菜单');
    // 夹在视口内
    const left = parseFloat(root.element.style.left);
    const top = parseFloat(root.element.style.top);
    expect(left).toBeGreaterThanOrEqual(6);
    expect(left).toBeLessThanOrEqual(window.innerWidth - 224 - 6);
    expect(top).toBeGreaterThanOrEqual(6);
    expect(top).toBeLessThanOrEqual(window.innerHeight - 8 - 4 * 30 - 9 - 6);
    expect(document.activeElement).toBe(root.element);
    // 菜单项角色 / 勾选 / 禁用 / 快捷键
    const btns = w.findAll('.ctx-item');
    expect(w.findAll('.ctx-sep').length).toBe(1);
    expect(btns.length).toBe(4);
    expect(btns[0].attributes('role')).toBe('menuitem');
    expect(btns[1].attributes('role')).toBe('menuitemcheckbox');
    expect(btns[1].attributes('aria-checked')).toBe('false');
    expect(btns[2].attributes('disabled')).toBeDefined();
    expect(btns[3].attributes('aria-checked')).toBe('true');
    expect(btns[3].classes()).toContain('is-danger');
    expect(btns[0].text()).toContain('Ctrl+C');
    // 键盘：↓ 选中第一项，再 ↓ 跳过禁用到「删除」，↑ 回到「复制」
    const key = (k) => {
      root.element.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    };
    const tick = async () => {
      await nextTick();
      await nextTick();
    };
    key('ArrowDown');
    await tick();
    expect(w.findAll('.ctx-item')[0].classes()).toContain('is-active');
    key('ArrowDown');
    await tick();
    expect(w.findAll('.ctx-item')[1].classes()).toContain('is-active');
    key('ArrowDown');
    await tick();
    expect(w.findAll('.ctx-item')[3].classes()).toContain('is-active');
    key('ArrowUp');
    await tick();
    expect(w.findAll('.ctx-item')[1].classes()).toContain('is-active');
    key('Enter');
    await tick();
    expect(w.emitted('select')[0]).toEqual(['merge']);
    // Home / End / Space
    key('End');
    await tick();
    key(' ');
    await tick();
    expect(w.emitted('select')[1]).toEqual(['del']);
    key('Home');
    await tick();
    key('ArrowUp'); // 从第一项向上循环到最后一项
    await tick();
    key('Enter');
    await tick();
    expect(w.emitted('select')[2]).toEqual(['del']);
    // Esc 关闭
    key('Escape');
    await tick();
    expect(w.emitted('close').length).toBe(1);
    // 点外部关闭；点菜单内部不关闭
    firePointer(document.body, 'pointerdown');
    expect(w.emitted('close').length).toBe(2);
    firePointer(w.find('.ctx-item').element, 'pointerdown');
    expect(w.emitted('close').length).toBe(2);
    // 滚动 / resize / 失焦关闭
    window.dispatchEvent(new Event('scroll'));
    expect(w.emitted('close').length).toBe(3);
    window.dispatchEvent(new Event('resize'));
    expect(w.emitted('close').length).toBe(4);
    window.dispatchEvent(new Event('blur'));
    expect(w.emitted('close').length).toBe(5);
    // Tab 关闭
    key('Tab');
    await tick();
    expect(w.emitted('close').length).toBe(6);
    // 点菜单项：派发 select
    const before = w.emitted('select').length;
    w.findAll('.ctx-item')[1].element.click();
    expect(w.emitted('select')[before]).toEqual(['merge']);
  });

  it('多列菜单：{ column: true } 换列、每项带图标、无图标保留空位、键盘按列优先顺序移动', async () => {
    const items = [
      { id: 'a', label: '剪切', icon: 'cut' },
      { id: 'b', label: '复制', icon: 'copy' },
      { separator: true },
      { id: 'c', label: '粘贴', icon: 'paste' },
      { column: true },
      { id: 'd', label: '加粗', icon: 'bold', checked: true },
      { id: 'e', label: '无图标' },
    ];
    const w = mountComp(ContextMenu, { props: { x: 100, y: 100, items } });
    await nextTick();
    const root = w.find('.ctx-menu');
    expect(root.classes()).toContain('is-cols');
    expect(w.findAll('.ctx-col')).toHaveLength(2);
    expect(w.findAll('.ctx-col')[0].findAll('.ctx-item')).toHaveLength(3);
    expect(w.findAll('.ctx-col')[1].findAll('.ctx-item')).toHaveLength(2);
    expect(parseFloat(root.element.style.width)).toBe(459); // 2×224 + 列间距 11
    expect(w.findAll('.ctx-item')[0].find('.ctx-icon svg').exists()).toBe(true);
    expect(w.findAll('.ctx-item')[4].find('.ctx-icon').exists()).toBe(true);
    expect(w.findAll('.ctx-item')[4].find('.ctx-icon svg').exists()).toBe(false);
    expect(w.findAll('.ctx-item')[3].find('.ctx-check svg').exists()).toBe(true); // 勾选用图标，不依赖字体
    expect(w.findAll('.ctx-item')[4].find('.ctx-check').exists()).toBe(false); // 非勾选类菜单项没有勾选位
    // 键盘：Home 第一列首项 → End 第二列末项 → ↓ 回到首项
    const key = (k) => root.element.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    key('Home');
    await nextTick();
    expect(w.findAll('.ctx-item')[0].classes()).toContain('is-active');
    key('End');
    await nextTick();
    expect(w.findAll('.ctx-item')[4].classes()).toContain('is-active');
    key('ArrowDown');
    await nextTick();
    expect(w.findAll('.ctx-item')[0].classes()).toContain('is-active');
    key('Enter');
    await nextTick();
    expect(w.emitted('select')[0]).toEqual(['a']);
    // 单列菜单不加 is-cols
    const single = mountComp(ContextMenu, { props: { x: 10, y: 10, items: [{ id: 'x', label: '单列', icon: 'copy' }] } });
    await nextTick();
    expect(single.find('.ctx-menu').classes()).not.toContain('is-cols');
    expect(single.findAll('.ctx-col')).toHaveLength(1);
  });
});

// =====================================================================
// 三、Grid 单元格右键菜单
// =====================================================================
async function setupGrid(seed) {
  freshStore();
  const S = StaticStore;
  S.addSheet('右键');
  if (seed) seed(S);
  S.selectCell(0, 0);
  const grid = mountComp(Grid);
  await nextTick();
  const scroller = grid.find('.grid-scroll').element;
  scroller.getBoundingClientRect = () => ({ left: 100, top: 50, right: 900, bottom: 550, width: 800, height: 500, x: 100, y: 50 });
  const cell = (r, c) => grid.find(`.cell[data-r="${r}"][data-c="${c}"]`).element;
  return { S, grid, scroller, cell };
}

describe('Grid 单元格右键菜单', () => {
  it('右键未选中格改选、选区内保留多选；复制 / 粘贴 / 清除 / 加粗 / 设置格式 / Esc 与点外关闭', async () => {
    const { S, grid, cell } = await setupGrid((S) => {
      S.setRaw(0, 0, '1');
      S.setStyle(0, 0, { bold: true, fill: '#f2b84b' });
      S.setRaw(0, 1, '2');
    });
    await nextTick();

    // 未选中格：右键先改选
    fireContext(cell(1, 1), { clientX: 320, clientY: 240 });
    await nextTick();
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 });
    expect(S.ui.focus).toEqual({ r: 1, c: 1 });
    let menu = menuRoot();
    expect(menu).toBeTruthy();
    expect(menu.getAttribute('aria-label')).toBe('单元格操作');
    expect(menu.style.left).toBe('320px');
    // 菜单变长后视口内会向上收，只要落在 0..240 且可见即可
    expect(parseInt(menu.style.top, 10)).toBeGreaterThanOrEqual(0);
    expect(parseInt(menu.style.top, 10)).toBeLessThanOrEqual(240);
    expect(menuItem('剪切').textContent).toContain('Ctrl+X');
    expect(menuItem('粘贴').disabled).toBe(true); // 剪贴板为空
    expect(menuItem('加粗').getAttribute('aria-checked')).toBe('false');
    expect(menuItem('加粗').getAttribute('role')).toBe('menuitemcheckbox');
    expect(menuItem('设置单元格格式…')).toBeTruthy();
    // 两列并排缩短菜单（原单列 790px 高）：24 项全部带图标
    expect(menu.querySelectorAll('.ctx-col').length).toBe(2);
    expect(menu.querySelectorAll('.ctx-item .ctx-icon svg').length).toBe(24);
    expect(menu.querySelectorAll('.ctx-sep').length).toBe(6);
    expect(menu.style.width).toBe('459px');
    // Esc 关闭菜单（焦点在菜单内）
    firePointer(menu, 'pointerdown');
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await nextTick();
    expect(menuRoot()).toBeNull();
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 });

    // 右键选区内：保留多选
    S.selectCell(0, 0);
    S.moveSelection(1, 1, true); // A1:B2
    await nextTick();
    fireContext(cell(0, 1), { clientX: 300, clientY: 200 });
    await nextTick();
    expect(S.selBounds.value).toEqual({ r1: 0, r2: 1, c1: 0, c2: 1 });
    expect(menuItem('加粗').getAttribute('aria-checked')).toBe('true'); // 活动格 A1 加粗
    // 点菜单外关闭
    firePointer(document.body, 'pointerdown');
    await nextTick();
    expect(menuRoot()).toBeNull();

    // 复制 A1 → 右键 B2 粘贴（样式随行）
    S.selectCell(0, 0);
    await nextTick();
    fireContext(cell(0, 0), { clientX: 200, clientY: 100 });
    await nextTick();
    await clickMenu('复制');
    expect(menuRoot()).toBeNull();
    expect(S.clip.data).toBeTruthy();
    S.selectCell(1, 1);
    await nextTick();
    fireContext(cell(1, 1), { clientX: 260, clientY: 130 });
    await nextTick();
    expect(menuItem('粘贴').disabled).toBe(false);
    await clickMenu('粘贴');
    expect(S.state.cells.B2.raw).toBe('1');
    expect(S.state.cells.B2.style).toEqual({ bold: true, fill: '#f2b84b' });

    // 清除格式（保留内容）
    fireContext(cell(1, 1), { clientX: 260, clientY: 130 });
    await nextTick();
    await clickMenu('清除格式');
    expect(S.state.cells.B2.style).toBeUndefined();
    expect(S.state.cells.B2.raw).toBe('1');

    // 清除内容
    fireContext(cell(1, 1), { clientX: 260, clientY: 130 });
    await nextTick();
    await clickMenu('清除内容');
    expect(S.state.cells.B2).toBeUndefined();

    // 加粗勾选状态与切换
    S.selectCell(0, 0);
    await nextTick();
    fireContext(cell(0, 0), { clientX: 200, clientY: 100 });
    await nextTick();
    expect(menuItem('加粗').getAttribute('aria-checked')).toBe('true');
    await clickMenu('加粗');
    expect(S.state.cells.A1.style).toEqual({ fill: '#f2b84b' });
    fireContext(cell(0, 0), { clientX: 200, clientY: 100 });
    await nextTick();
    expect(menuItem('加粗').getAttribute('aria-checked')).toBe('false');
    await clickMenu('加粗');
    expect(S.state.cells.A1.style.bold).toBe(true);

    // 剪切 / 斜体 / 下划线也可用
    fireContext(cell(0, 1), { clientX: 260, clientY: 100 });
    await nextTick();
    await clickMenu('斜体');
    expect(S.state.cells.B1.style.italic).toBe(true);
    fireContext(cell(0, 1), { clientX: 260, clientY: 100 });
    await nextTick();
    await clickMenu('剪切');
    expect(S.ui.clipboardActive).toBe(true);

    // 设置单元格格式…：打开对话框并关闭菜单
    S.selectCell(0, 0);
    await nextTick();
    // 打开菜单前取消格式刷（右键会退出格式刷模式）
    S.startFormatPainter(false);
    fireContext(cell(0, 0), { clientX: 200, clientY: 100 });
    await nextTick();
    expect(S.ui.formatPainter).toBe(null);
    await clickMenu('设置单元格格式…');
    expect(S.ui.formatDialog).toBe(true);
    expect(menuRoot()).toBeNull();
    S.closeFormatDialog();
    await nextTick();
    expect(grid.find('.ctx-menu').exists()).toBe(false);
    expect(S.ui.formatDialog).toBe(false);
  });

  it('在选区上 / 下方插入行、左 / 右侧插入列、删除行列', async () => {
    const { S, cell } = await setupGrid((S) => {
      S.setRaw(1, 0, 'r2');
      S.setRaw(2, 0, 'r3');
      S.setRaw(0, 1, 'b1');
      S.setRaw(0, 2, 'c1');
    });
    await nextTick();

    // A2 在下方插入行
    S.selectCell(1, 0);
    await nextTick();
    fireContext(cell(1, 0), { clientX: 220, clientY: 90 });
    await nextTick();
    await clickMenu('在下方插入行');
    expect(S.state.cells.A2.raw).toBe('r2');
    expect(S.state.cells.A3).toBeUndefined();
    expect(S.state.cells.A4.raw).toBe('r3');

    // 在上方插入行（A2）：原来的 A2 / 空行 / A3 依次下移
    fireContext(cell(1, 0), { clientX: 220, clientY: 90 });
    await nextTick();
    await clickMenu('在上方插入行');
    expect(S.state.cells.A2).toBeUndefined();
    expect(S.state.cells.A3.raw).toBe('r2');
    expect(S.state.cells.A4).toBeUndefined();
    expect(S.state.cells.A5.raw).toBe('r3');

    // 删除行（右键 A2 空行）
    fireContext(cell(1, 0), { clientX: 220, clientY: 90 });
    await nextTick();
    await clickMenu('删除行');
    expect(S.state.cells.A2.raw).toBe('r2');
    expect(S.state.cells.A3).toBeUndefined();
    expect(S.state.cells.A4.raw).toBe('r3');
    expect(S.state.cells.A5).toBeUndefined();

    // 在 B1 右侧插入列
    S.selectCell(0, 1);
    await nextTick();
    fireContext(cell(0, 1), { clientX: 260, clientY: 70 });
    await nextTick();
    await clickMenu('在右侧插入列');
    expect(S.state.cells.B1.raw).toBe('b1');
    expect(S.state.cells.C1).toBeUndefined();
    expect(S.state.cells.D1.raw).toBe('c1');

    // 多列选区：在左侧插入与选区同宽的两列
    S.selectCell(0, 1);
    S.moveSelection(0, 1, true); // B1:C1 两列
    await nextTick();
    fireContext(cell(0, 1), { clientX: 260, clientY: 70 });
    await nextTick();
    await clickMenu('在左侧插入列');
    expect(S.state.cells.B1).toBeUndefined();
    expect(S.state.cells.C1).toBeUndefined();
    expect(S.state.cells.D1.raw).toBe('b1');
    expect(S.state.cells.E1).toBeUndefined();
    expect(S.state.cells.F1.raw).toBe('c1');

    // 删除空出的 B 列（右键 B1 时只选 B1，不跨两列）
    S.selectCell(0, 1);
    await nextTick();
    fireContext(cell(0, 1), { clientX: 260, clientY: 70 });
    await nextTick();
    await clickMenu('删除列');
    expect(S.state.cells.B1).toBeUndefined();
    expect(S.state.cells.C1.raw).toBe('b1');
    expect(S.state.cells.E1.raw).toBe('c1');
  });

  it('Shift+F10 与菜单键在活动格处打开单元格菜单，位置不超出网格视口', async () => {
    const { S, scroller } = await setupGrid();
    S.selectCell(2, 0); // A3
    await nextTick();
    press(scroller, { key: 'F10', shiftKey: true });
    await nextTick();
    let menu = menuRoot();
    expect(menu).toBeTruthy();
    expect(menu.getAttribute('aria-label')).toBe('单元格操作');
    // 视口 100..900 × 50..550 内（并留出菜单本身的夹取边距）
    const left = parseFloat(menu.style.left);
    const top = parseFloat(menu.style.top);
    expect(left).toBeGreaterThanOrEqual(108);
    expect(left).toBeLessThanOrEqual(900 - 224 - 6);
    // 单元格菜单项增多后可超出视口高度，此时按视口边距（6px）夹取并允许滚动
    expect(top).toBeGreaterThanOrEqual(6);
    expect(top).toBeLessThanOrEqual(550 - 6 - 60);
    expect(menuItem('复制')).toBeTruthy();
    // Esc 关闭
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await nextTick();
    expect(menuRoot()).toBeNull();

    // ContextMenu 键
    press(scroller, { key: 'ContextMenu' });
    await nextTick();
    expect(menuRoot()).toBeTruthy();
    // 再按 Shift+F10 不会叠加两个菜单
    press(scroller, { key: 'F10', shiftKey: true });
    await nextTick();
    expect(document.querySelectorAll('.ctx-menu').length).toBe(1);
  });
});

// =====================================================================
// 四、Grid 行 / 列标题右键菜单
// =====================================================================
describe('Grid 行 / 列标题右键菜单', () => {
  it('行标题：选中整行、隐藏 / 取消隐藏、自动调整行高、插入 / 删除行', async () => {
    const { S, grid } = await setupGrid((S) => {
      S.setRaw(0, 0, 'a');
      S.setRaw(1, 0, 'b');
      S.setRaw(2, 0, 'c');
      S.setRaw(0, 1, '多行\n文本');
      S.setStyle(0, 1, { wrap: true });
    });
    await nextTick();
    const rowHead = (n) =>
      [...grid.findAll('.row-head').map((w) => w.element)].find((el) => el.textContent.trim() === String(n));

    // 右键第 2 行：改选整行
    fireContext(rowHead(2), { clientX: 120, clientY: 130 });
    await nextTick();
    expect(S.ui.anchor).toEqual({ r: 1, c: 0 });
    expect(S.ui.focus).toEqual({ r: 1, c: S.COLS - 1 });
    expect(menuRoot().getAttribute('aria-label')).toBe('行操作');
    expect(menuItem('隐藏行')).toBeTruthy();
    expect(menuItem('自动调整行高')).toBeTruthy();

    // 隐藏行
    await clickMenu('隐藏行');
    expect(S.state.hiddenRows[1]).toBe(true);
    await nextTick();
    expect(rowHead(2)).toBeUndefined();

    // 右键第 3 行 → 取消隐藏行（连同相邻行一起恢复）
    S.selectCell(2, 0);
    await nextTick();
    fireContext(rowHead(3), { clientX: 120, clientY: 160 });
    await nextTick();
    await clickMenu('取消隐藏行');
    expect(S.state.hiddenRows[1]).toBeUndefined();
    await nextTick();
    expect(rowHead(2)).toBeTruthy();

    // 自动调整行高（第 1 行有换行 + 自动换行）
    fireContext(rowHead(1), { clientX: 120, clientY: 100 });
    await nextTick();
    await clickMenu('自动调整行高');
    expect(S.rowHeightAt(0)).toBeGreaterThan(S.ROW_H);

    // 在第 2 行上方插入行
    fireContext(rowHead(2), { clientX: 120, clientY: 130 });
    await nextTick();
    await clickMenu('在上方插入行');
    expect(S.state.cells.A2).toBeUndefined();
    expect(S.state.cells.A3.raw).toBe('b');
    expect(S.state.cells.A4.raw).toBe('c');

    // 删除空出来的第 2 行
    fireContext(rowHead(2), { clientX: 120, clientY: 130 });
    await nextTick();
    await clickMenu('删除行');
    expect(S.state.cells.A2.raw).toBe('b');
    expect(S.state.cells.A3.raw).toBe('c');
    expect(S.state.cells.A4).toBeUndefined();
  });

  it('列标题：选中整列、自动调整列宽 / 标准列宽、隐藏 / 取消隐藏、插入 / 删除列', async () => {
    const { S, grid } = await setupGrid((S) => {
      S.setRaw(0, 0, 'a');
      S.setRaw(0, 1, '很长很长的一段文字内容');
      S.setRaw(0, 2, 'c');
    });
    await nextTick();
    const colHead = (name) =>
      [...grid.findAll('.col-head').map((w) => w.element)].find((el) => el.textContent.trim() === name);

    // 右键 B 列：改选整列
    fireContext(colHead('B'), { clientX: 260, clientY: 60 });
    await nextTick();
    expect(S.ui.anchor).toEqual({ r: 0, c: 1 });
    expect(S.ui.focus).toEqual({ r: S.ROWS - 1, c: 1 });
    expect(menuRoot().getAttribute('aria-label')).toBe('列操作');

    // 自动调整列宽
    await clickMenu('自动调整列宽');
    expect(S.colWidthAt(1)).toBeGreaterThan(S.DEFAULT_COL_W);

    // 标准列宽
    fireContext(colHead('B'), { clientX: 260, clientY: 60 });
    await nextTick();
    await clickMenu('标准列宽');
    expect(S.colWidthAt(1)).toBe(S.DEFAULT_COL_W);

    // 隐藏 B 列 → 右键 C 列取消隐藏
    fireContext(colHead('B'), { clientX: 260, clientY: 60 });
    await nextTick();
    await clickMenu('隐藏列');
    expect(S.state.hiddenCols[1]).toBe(true);
    await nextTick();
    expect(colHead('B')).toBeUndefined();
    fireContext(colHead('C'), { clientX: 360, clientY: 60 });
    await nextTick();
    await clickMenu('取消隐藏列');
    expect(S.state.hiddenCols[1]).toBeUndefined();
    await nextTick();
    expect(colHead('B')).toBeTruthy();

    // 在 B 列左侧插入列 → 原 B 列内容右移到 C 列
    fireContext(colHead('B'), { clientX: 260, clientY: 60 });
    await nextTick();
    await clickMenu('在左侧插入列');
    expect(S.state.cells.B1).toBeUndefined();
    expect(S.state.cells.C1.raw).toBe('很长很长的一段文字内容');

    // 删除空出的 B 列
    fireContext(colHead('B'), { clientX: 260, clientY: 60 });
    await nextTick();
    await clickMenu('删除列');
    expect(S.state.cells.B1.raw).toBe('很长很长的一段文字内容');
  });
});

// =====================================================================
// 五、SheetTabs 工作表标签右键菜单
// =====================================================================
describe('SheetTabs 工作表标签右键菜单', () => {
  it('重命名 / 新增 / 删除工作表，只剩一张表时删除禁用', async () => {
    freshStore();
    const S = StaticStore;
    S.initWorkbook();
    const first = S.state.sheets[0];
    S.addSheet('第二表');
    const tabs = mountComp(SheetTabs);
    await nextTick();
    const tabEl = (name) =>
      [...tabs.findAll('.sheet-tab').map((w) => w.element)].find((el) => el.textContent.includes(name));

    fireContext(tabEl(first.name), { clientX: 140, clientY: 600 });
    await nextTick();
    expect(menuRoot().getAttribute('aria-label')).toBe('工作表操作');
    expect(menuItem('重命名')).toBeTruthy();
    expect(menuItem('新增工作表').disabled).toBe(false);
    expect(menuItem('删除工作表').disabled).toBe(false);

    // 重命名：出现输入框并聚焦
    await clickMenu('重命名');
    await nextTick();
    const input = tabs.find('.sheet-tab-input');
    expect(input.exists()).toBe(true);
    expect(document.activeElement).toBe(input.element);
    input.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await nextTick();
    expect(tabs.find('.sheet-tab-input').exists()).toBe(false);

    // 新增工作表
    expect(S.state.sheets.length).toBe(2);
    fireContext(tabEl(first.name), { clientX: 140, clientY: 600 });
    await nextTick();
    await clickMenu('新增工作表');
    expect(S.state.sheets.length).toBe(3);

    // 删除未激活的工作表（右键第一张）
    await nextTick();
    fireContext(tabEl(first.name), { clientX: 140, clientY: 600 });
    await nextTick();
    await clickMenu('删除工作表');
    expect(S.state.sheets.length).toBe(2);
    expect(S.state.sheets.some((s) => s.id === first.id)).toBe(false);
    expect(S.state.activeSheetId).toBeTruthy();

    // 只剩一张表时「删除工作表」禁用
    while (S.state.sheets.length > 1) S.deleteSheet(S.state.sheets[S.state.sheets.length - 1].id);
    await nextTick();
    const only = S.state.sheets[0];
    fireContext(tabEl(only.name), { clientX: 140, clientY: 600 });
    await nextTick();
    const del = menuItem('删除工作表');
    expect(del).toBeTruthy();
    expect(del.disabled).toBe(true);
    del.click();
    await nextTick();
    expect(S.state.sheets.length).toBe(1);
    expect(S.state.sheets[0].id).toBe(only.id);
  });
});

// =====================================================================
// 六、App：格式对话框与快捷键
// =====================================================================
describe('App：设置单元格格式对话框与快捷键', () => {
  it('Ctrl+1 打开格式对话框并一次应用（可撤销）；Esc / 取消不改动；Ctrl+G 聚焦名称框并跳转', async () => {
    freshStore();
    const S = StaticStore;
    S.addSheet('格式对话框');
    const w = mountComp(App);
    await nextTick();
    S.setRaw(0, 0, '标题');
    S.selectCell(0, 0);
    await nextTick();

    // Ctrl+1：打开对话框
    press(window, { key: '1', ctrlKey: true });
    await nextTick();
    expect(S.ui.formatDialog).toBe(true);
    const dialog = w.find('.fmt-dialog');
    expect(dialog.exists()).toBe(true);
    expect(dialog.attributes('role')).toBe('dialog');
    expect(dialog.attributes('aria-modal')).toBe('true');
    // 对话框打开时窗口快捷键不生效（Ctrl+G 不会跑去聚焦名称框）
    press(window, { key: 'g', ctrlKey: true });
    await nextTick();
    expect(document.activeElement).not.toBe(w.find('.name-box').element);

    await w.find('.fmt-dialog-fmt').setValue('percent');
    await w.find('.fmt-dialog-bold').trigger('click');
    await w.find('.fmt-dialog-italic').trigger('click');
    await w.find('.fmt-dialog-strike').trigger('click');
    await w.find('.fmt-dialog-size').setValue('16');
    await w.find('.fmt-dialog-valign').setValue('middle');
    await w.find('.fmt-dialog-align').setValue('center');
    await w.find('.fmt-dialog-wrap').setValue(true);
    await w.find('.fmt-dialog-border').setValue('outer');
    await w.find('.fmt-dialog-color[data-color="#b42318"]').trigger('click');
    await w.find('.fmt-dialog-fill[data-color="#fdf3d8"]').trigger('click');
    await w.find('.fmt-dialog-ok').trigger('click');
    await nextTick();
    expect(S.ui.formatDialog).toBe(false);
    expect(w.find('.fmt-dialog').exists()).toBe(false);
    expect(S.state.cells.A1.style).toMatchObject({
      fmt: 'percent',
      bold: true,
      italic: true,
      strike: true,
      size: 16,
      valign: 'middle',
      align: 'center',
      wrap: true,
      color: '#b42318',
      fill: '#fdf3d8',
    });
    expect(S.state.cells.A1.style.border.t).toEqual({ s: 'thin', c: S.BORDER_DEFAULT_COLOR });
    expect(S.state.cells.A1.style.border.l).toEqual({ s: 'thin', c: S.BORDER_DEFAULT_COLOR });
    // 单格选区的「外侧框线」即四边
    expect(S.state.cells.A1.style.border.r).toEqual({ s: 'thin', c: S.BORDER_DEFAULT_COLOR });
    expect(S.state.cells.A1.style.border.b).toEqual({ s: 'thin', c: S.BORDER_DEFAULT_COLOR });
    expect(S.state.cells.A1.raw).toBe('标题');

    // 一步撤销（样式与边框一起撤销），重做恢复
    S.undo();
    expect(S.state.cells.A1.style).toBeUndefined();
    S.redo();
    expect(S.state.cells.A1.style.bold).toBe(true);

    // 再开一次：回显当前样式；Esc 关闭不改动
    press(window, { key: '1', ctrlKey: true });
    await nextTick();
    expect(S.ui.formatDialog).toBe(true);
    expect(w.find('.fmt-dialog-bold').classes()).toContain('is-on');
    expect(w.find('.fmt-dialog-fmt').element.value).toBe('percent');
    expect(w.find('.fmt-dialog-fill[data-color="#fdf3d8"]').classes()).toContain('is-on');
    await w.find('.fmt-dialog-bold').trigger('click'); // 改了但取消
    await w.find('.fmt-dialog-mask').trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(S.ui.formatDialog).toBe(false);
    expect(S.state.cells.A1.style.bold).toBe(true);

    // 再开一次：点击遮罩与「取消」关闭
    press(window, { key: '1', ctrlKey: true });
    await nextTick();
    await w.find('.fmt-dialog-cancel').trigger('click');
    await nextTick();
    expect(S.ui.formatDialog).toBe(false);
    press(window, { key: '1', ctrlKey: true });
    await nextTick();
    await w.find('.fmt-dialog-mask').trigger('click');
    await nextTick();
    expect(S.ui.formatDialog).toBe(false);
    expect(S.state.cells.A1.style.bold).toBe(true);
    await nextTick();
    expect(document.activeElement).toBe(w.find('.grid-scroll').element);

    // Ctrl+1 在名称框里也生效（先提交编辑、打开对话框）
    const nameInput = w.find('.name-box').element;
    nameInput.focus();
    press(nameInput, { key: '1', ctrlKey: true });
    await nextTick();
    expect(S.ui.formatDialog).toBe(true);
    await w.find('.fmt-dialog-cancel').trigger('click');
    await nextTick();

    // Ctrl+G：聚焦名称框；输入 C5 回车跳转
    await nextTick();
    press(window, { key: 'g', ctrlKey: true });
    await nextTick();
    expect(document.activeElement).toBe(nameInput);
    nameInput.value = 'C5';
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    press(nameInput, { key: 'Enter' });
    await nextTick();
    expect(S.ui.anchor).toEqual({ r: 4, c: 2 });
    expect(S.ui.focus).toEqual({ r: 4, c: 2 });
  });

  it('Ctrl+D / Ctrl+R / Ctrl+Enter / Ctrl+; / F4（网格、编辑器、公式栏）', async () => {
    freshStore();
    const S = StaticStore;
    S.addSheet('快捷键');
    const w = mountComp(App);
    await nextTick();
    const scroller = w.find('.grid-scroll').element;

    // Ctrl+D 向下填充（公式按行平移）
    S.setRaw(0, 0, '3');
    S.setRaw(0, 1, '=A1*2');
    S.selectCell(0, 0);
    S.moveSelection(1, 1, true); // A1:B2
    await nextTick();
    press(scroller, { key: 'd', ctrlKey: true });
    expect(S.state.cells.A2.raw).toBe('3');
    expect(S.state.cells.B2.raw).toBe('=A2*2');
    expect(S.results.value.B2.value).toBe(6);
    S.undo();
    expect(S.state.cells.A2).toBeUndefined();

    // Ctrl+R 向右填充
    S.setRaw(2, 0, '8');
    S.selectCell(2, 0);
    S.moveSelection(0, 2, true); // A3:C3
    await nextTick();
    press(scroller, { key: 'r', ctrlKey: true });
    expect(S.state.cells.B3.raw).toBe('8');
    expect(S.state.cells.C3.raw).toBe('8');

    // Ctrl+Enter：B1 填入 B1:C2 选区
    S.setRaw(0, 1, '9');
    S.selectCell(0, 1);
    S.moveSelection(1, 1, true);
    await nextTick();
    press(scroller, { key: 'Enter', ctrlKey: true });
    expect(S.state.cells.B1.raw).toBe('9');
    expect(S.state.cells.C1.raw).toBe('9');
    expect(S.state.cells.B2.raw).toBe('9');
    expect(S.state.cells.C2.raw).toBe('9');

    // Ctrl+; 插入当前日期（静态文本）
    S.selectCell(6, 0);
    await nextTick();
    press(scroller, { key: ';', ctrlKey: true });
    const d = new Date();
    expect(S.state.cells.A7.raw).toBe(`${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`);

    // F4（非编辑态）：活动格公式第一个引用循环切换
    S.setRaw(5, 0, '=SUM(A1:A2)');
    S.setRaw(1, 0, '3');
    S.selectCell(5, 0);
    await nextTick();
    press(scroller, { key: 'F4' });
    expect(S.state.cells.A6.raw).toBe('=SUM($A$1:A2)');
    press(scroller, { key: 'F4' });
    expect(S.state.cells.A6.raw).toBe('=SUM(A$1:A2)');
    press(scroller, { key: 'F4' });
    expect(S.state.cells.A6.raw).toBe('=SUM($A1:A2)');
    press(scroller, { key: 'F4' });
    expect(S.state.cells.A6.raw).toBe('=SUM(A1:A2)');

    // F4（单元格内编辑器）：切换光标处引用并保持光标位置
    S.startEditing(5, 0, '=SUM(A1:A2)', true);
    await nextTick();
    const editor = w.find('.cell-editor');
    expect(editor.exists()).toBe(true);
    const editorEl = editor.element;
    editorEl.setSelectionRange(6, 6);
    press(editorEl, { key: 'F4' });
    await nextTick();
    expect(S.ui.editing.draft).toBe('=SUM($A$1:A2)');
    expect(editorEl.selectionStart).toBe(9);
    // Ctrl+Enter：提交草稿（A6）后填入选区 A6:B6（公式按列平移）
    S.selectCell(5, 0);
    S.moveSelection(0, 1, true);
    press(editorEl, { key: 'Enter', ctrlKey: true });
    await nextTick();
    expect(S.ui.editing).toBe(null);
    expect(S.state.cells.A6.raw).toBe('=SUM($A$1:A2)');
    expect(S.state.cells.B6.raw).toBe('=SUM($A$1:B2)');

    // 公式栏 F4：未在编辑时以切换后的文本进入编辑，光标放回引用末尾；Ctrl+Enter 提交
    S.setRaw(9, 0, '=SUM(A1:A2)');
    S.selectCell(9, 0);
    await nextTick();
    const finput = w.find('input.formula-input').element;
    expect(finput.value).toBe('=SUM(A1:A2)');
    finput.focus();
    finput.setSelectionRange(6, 6);
    press(finput, { key: 'F4' });
    await nextTick();
    expect(S.ui.editing).toBeTruthy();
    expect(S.ui.editing.draft).toBe('=SUM($A$1:A2)');
    expect(document.activeElement).toBe(finput);
    expect(finput.value).toBe('=SUM($A$1:A2)');
    press(finput, { key: 'Enter', ctrlKey: true });
    await nextTick();
    expect(S.ui.editing).toBe(null);
    expect(S.state.cells.A10.raw).toBe('=SUM($A$1:A2)');
    expect(S.results.value.A10.error).toBeUndefined();
  });
});
