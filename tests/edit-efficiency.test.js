// @vitest-environment happy-dom
// 编辑效率：格式刷（单击 / 双击锁定 / 清除样式）、选择性粘贴（值 / 公式 / 格式 / 列宽 / 转置 / 链接 / 运算 / 跳过空单元格）、自动求和（Alt+=）
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import Toolbar from '../src/components/Toolbar.vue';
import Grid from '../src/components/Grid.vue';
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

function mountComp(comp) {
  const wrapper = mount(comp, { attachTo: document.body });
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

describe('编辑效率：格式刷', () => {
  it('单击用一次后退出，双击锁定连续应用；无样式源格清除目标样式；可撤销', async () => {
    const { S } = await loadStore();
    S.addSheet('格式刷');
    S.setRaw(0, 0, '源');
    S.setStyle(0, 0, { bold: true, fill: '#f2b84b' });
    S.setRaw(0, 1, '甲');
    S.setRaw(0, 2, '乙');
    S.setRaw(1, 1, '丙');
    S.setRaw(1, 2, '丁');
    S.setRaw(2, 2, '空样式源');

    S.selectCell(0, 0);
    expect(S.startFormatPainter(false)).toBe(true);
    expect(S.ui.formatPainter).toEqual({ style: { bold: true, fill: '#f2b84b' }, locked: false });
    expect(S.applyFormatPainter(0, 1, 0, 1)).toBe(true);
    expect(S.state.cells.B1.style).toEqual({ bold: true, fill: '#f2b84b' });
    expect(S.ui.formatPainter).toBe(null); // 单击只应用一次
    S.applyFormatPainter(0, 2, 0, 2);
    expect(S.state.cells.C1.style).toBeUndefined();

    // 双击锁定：连续应用到 B2、B3 仍保持激活，直到取消
    S.startFormatPainter(true);
    expect(S.ui.formatPainter.locked).toBe(true);
    S.applyFormatPainter(1, 1, 1, 1);
    S.applyFormatPainter(1, 2, 1, 2);
    expect(S.state.cells.B2.style).toEqual({ bold: true, fill: '#f2b84b' });
    expect(S.state.cells.C2.style).toEqual({ bold: true, fill: '#f2b84b' });
    expect(S.ui.formatPainter.locked).toBe(true);
    expect(S.cancelFormatPainter()).toBe(true);
    expect(S.ui.formatPainter).toBe(null);

    // 源格没有样式时清除目标样式
    S.selectCell(2, 2);
    S.startFormatPainter(false);
    S.applyFormatPainter(0, 1, 0, 1);
    expect(S.state.cells.B1).toEqual({ raw: '甲' });
    // 撤销恢复
    expect(S.undo()).toBe(true);
    expect(S.state.cells.B1.style).toEqual({ bold: true, fill: '#f2b84b' });
    // 空白目标不创建单元格
    S.selectCell(0, 0);
    S.startFormatPainter(false);
    S.applyFormatPainter(5, 5, 5, 5);
    expect(S.state.cells.F6).toBeUndefined();
  });
});

describe('编辑效率：选择性粘贴', () => {
  it('粘贴值 / 公式（平移）/ 格式 / 列宽 / 转置 / 链接 / 运算 / 跳过空单元格，均一步撤销', async () => {
    const { S } = await loadStore();
    S.addSheet('选择性粘贴');
    S.setRaw(0, 0, '2');
    S.setRaw(0, 1, '=A1*3');
    S.setStyle(0, 0, { bold: true, fill: '#e3efe8' });
    S.setRaw(1, 0, '4');
    S.setRaw(1, 1, '=A2*3');
    S.selectCell(0, 0);
    S.moveSelection(1, 1, true); // A1:B2
    S.copySelection();

    // 只粘贴值：公式变结果文本，目标原有样式保留
    S.setRaw(2, 0, '旧');
    S.setStyle(2, 0, { italic: true });
    S.selectCell(2, 0);
    S.pasteSpecial({ what: 'values' });
    expect(S.state.cells.A3).toEqual({ raw: '2', style: { italic: true } });
    expect(S.state.cells.B3.raw).toBe('6');
    expect(S.state.cells.B4.raw).toBe('12');
    expect(S.undo()).toBe(true);
    expect(S.state.cells.A3.raw).toBe('旧');

    // 只粘贴公式：公式相对平移，目标样式保留
    S.selectCell(2, 2);
    S.pasteSpecial({ what: 'formulas' });
    expect(S.state.cells.C3.raw).toBe('2'); // A1 常数值原样粘贴
    expect(S.state.cells.D3.raw).toBe('=C3*3'); // B1 的 =A1*3 → D3（行 +2 列 +2）
    expect(S.state.cells.D4.raw).toBe('=C4*3'); // B2 的 =A2*3 → D4

    // 只粘贴格式
    S.setRaw(2, 4, '保持原文');
    S.selectCell(2, 4);
    S.pasteSpecial({ what: 'formats' });
    expect(S.state.cells.E3).toEqual({ raw: '保持原文', style: { bold: true, fill: '#e3efe8' } });

    // 转置粘贴：2×2 → 2×2 但行列互换（B1 的公式 =A1*3 转置到 A2? 源 B1 → 目标 F1/G2 布局）
    S.selectCell(0, 5);
    S.pasteSpecial({ what: 'all', transpose: true });
    // 源 (0,0)='2' → (0,0)；源 (0,1)='=A1*3' → 目标 (1,0) 即 F2；源 (1,0)='4' → (0,1) 即 G1
    expect(S.state.cells.F1.raw).toBe('2');
    expect(S.state.cells.G1.raw).toBe('4');
    expect(S.state.cells.F2.raw).toBe('=E2*3'); // 转置后按新位置平移：F2 = E2*3

    // 粘贴列宽
    S.setColumnWidth(0, 180);
    S.selectCell(0, 0);
    S.moveSelection(1, 1, true);
    S.copySelection(); // 重新复制 A1:B2
    S.selectCell(0, 7);
    S.pasteSpecial({ what: 'colWidths' });
    expect(S.colWidthAt(7)).toBe(180);

    // 粘贴链接（同表引用）
    S.selectCell(0, 9);
    S.pasteSpecial({ what: 'link' });
    expect(S.state.cells.J1.raw).toBe('=A1');
    expect(S.results.value.J1.value).toBe(2);

    // 跳过空单元格
    S.setRaw(4, 0, '5');
    S.setRaw(4, 1, '');
    S.selectCell(4, 0);
    S.moveSelection(0, 1, true);
    S.copySelection();
    S.setRaw(5, 0, '保留');
    S.setRaw(5, 1, '保留2');
    S.selectCell(5, 0);
    S.pasteSpecial({ what: 'all', skipBlanks: true });
    expect(S.state.cells.A6.raw).toBe('5');
    expect(S.state.cells.B6.raw).toBe('保留2');

    // 运算粘贴：目标 D7=10 × 粘贴 A7=10
    S.setRaw(6, 0, '10');
    S.selectCell(6, 0);
    S.copySelection();
    S.setRaw(6, 3, '10');
    S.selectCell(6, 3);
    S.pasteSpecial({ what: 'values', operation: 'multiply' });
    expect(S.state.cells.D7.raw).toBe('100');
    // 除以 0 写出错误
    S.setRaw(6, 4, '8');
    S.setRaw(6, 5, '0');
    S.selectCell(6, 5);
    S.copySelection();
    S.selectCell(6, 4);
    S.pasteSpecial({ what: 'values', operation: 'divide' });
    expect(S.results.value.E7.error).toBe('#DIV/0!');

    // 剪贴板为空：直接返回 false，不改动任何单元格
    S.clip.data = null;
    S.clip.sysText = null;
    S.ui.clipboardActive = false;
    S.selectCell(0, 0);
    expect(S.pasteSpecial({ what: 'values' })).toBe(false);
    expect(S.state.cells.A1.raw).toBe('2');
  });
});

describe('编辑效率：自动求和', () => {
  it('单格向上 / 向左找连续数字区域；多格选区写到下方；支持平均值 / 计数 / 最大 / 最小；无数据返回 false', async () => {
    const { S } = await loadStore();
    S.addSheet('求和');
    S.setRaw(0, 0, '10');
    S.setRaw(1, 0, '20');
    S.setRaw(2, 0, '30');
    S.setRaw(0, 1, '1');
    S.setRaw(0, 2, '2');

    S.selectCell(3, 0);
    expect(S.autoSum('sum')).toBe(true);
    expect(S.state.cells.A4.raw).toBe('=SUM(A1:A3)');
    expect(S.results.value.A4.value).toBe(60);
    expect(S.ui.anchor).toEqual({ r: 3, c: 0 });

    // 所在行左侧有连续数字时横向求和
    S.selectCell(0, 3);
    S.autoSum('sum');
    expect(S.state.cells.D1.raw).toBe('=SUM(A1:C1)');
    expect(S.results.value.D1.value).toBe(13);

    // 多格选区：写到选区下方
    S.selectCell(0, 0);
    S.moveSelection(2, 0, true); // A1:A3
    S.autoSum('average');
    expect(S.state.cells.A4.raw).toBe('=AVERAGE(A1:A3)');
    expect(S.results.value.A4.value).toBe(20);

    S.selectCell(0, 5);
    expect(S.autoSum('max')).toBe(false); // 上方和左侧都没有数字

    S.setRaw(8, 8, '3');
    S.setRaw(9, 8, '9');
    S.selectCell(8, 8);
    S.moveSelection(1, 0, true);
    S.autoSum('max');
    expect(S.state.cells.I11.raw).toBe('=MAX(I9:I10)');
    expect(S.results.value.I11.value).toBe(9);
    S.selectCell(8, 8);
    S.moveSelection(1, 0, true);
    S.autoSum('min');
    expect(S.state.cells.I11.raw).toBe('=MIN(I9:I10)');
    S.selectCell(8, 8);
    S.moveSelection(1, 0, true);
    S.autoSum('count');
    expect(S.state.cells.I11.raw).toBe('=COUNT(I9:I10)');
  });
});

describe('编辑效率：工具栏与网格交互', () => {
  it('工具栏格式刷按钮（单击 / 双击锁定 / 再次点击退出）、粘贴面板与自动求和面板', async () => {
    Object.defineProperty(globalThis, 'localStorage', { value: makeStorage(), configurable: true, writable: true });
    const S = StaticStore;
    S.initWorkbook();
    S.addSheet('工具');
    S.setRaw(0, 0, '1');
    S.setStyle(0, 0, { bold: true });
    S.setRaw(0, 1, '2');
    S.setRaw(1, 0, '3');
    S.setRaw(2, 0, '4');
    S.selectCell(0, 0);
    const toolbar = mountComp(Toolbar);

    // 格式刷单击 → 单次；双击 → 锁定；再次点击取消
    await toolbar.find('.tb-format-painter').trigger('click');
    expect(S.ui.formatPainter).toEqual({ style: { bold: true }, locked: false });
    await toolbar.find('.tb-format-painter').trigger('click');
    expect(S.ui.formatPainter).toBe(null);
    await toolbar.find('.tb-format-painter').trigger('click', { detail: 2 });
    expect(S.ui.formatPainter.locked).toBe(true);
    await toolbar.find('.tb-format-painter').trigger('click');
    expect(S.ui.formatPainter).toBe(null);
    // 真实双击的 click 序列（detail=1 后紧跟 detail=2）：应锁定而不是互相抵消
    await toolbar.find('.tb-format-painter').trigger('click', { detail: 1 });
    expect(S.ui.formatPainter).toEqual({ style: { bold: true }, locked: false });
    await toolbar.find('.tb-format-painter').trigger('click', { detail: 2 });
    expect(S.ui.formatPainter).toEqual({ style: { bold: true }, locked: true });
    await toolbar.find('.tb-format-painter').trigger('click', { detail: 1 });
    expect(S.ui.formatPainter).toBe(null);

    // 复制 A1 后，粘贴面板「只粘贴值」
    S.selectCell(0, 0);
    S.copySelection();
    S.selectCell(1, 1);
    await nextTick();
    await toolbar.find('.tb-paste-btn').trigger('click');
    expect(toolbar.find('.tb-paste-panel').exists()).toBe(true);
    await toolbar.find('.tb-paste-values').trigger('click');
    expect(S.state.cells.B2.raw).toBe('1');
    expect(S.state.cells.B2.style).toBeUndefined();

    // 自动求和面板
    S.selectCell(3, 0);
    await nextTick();
    await toolbar.find('.tb-autosum-btn').trigger('click');
    expect(toolbar.find('.tb-autosum-panel').exists()).toBe(true);
    await toolbar.find('.tb-autosum-sum').trigger('click');
    expect(S.state.cells.A4.raw).toBe('=SUM(A1:A3)');
    expect(S.results.value.A4.value).toBe(8);
  });

  it('网格格式刷拖动应用样式，Alt+= 自动求和，Esc 取消格式刷', async () => {
    Object.defineProperty(globalThis, 'localStorage', { value: makeStorage(), configurable: true, writable: true });
    const S = StaticStore;
    S.initWorkbook();
    S.addSheet('网格效率');
    S.setRaw(0, 0, '源');
    S.setStyle(0, 0, { bold: true, fill: '#f2b84b' });
    S.setRaw(0, 1, 'B1');
    S.setRaw(0, 2, 'C1');
    S.setRaw(1, 1, 'B2');
    S.setRaw(1, 2, 'C2');
    S.setRaw(4, 0, '5');
    S.setRaw(5, 0, '7');
    S.selectCell(0, 0);
    const grid = mountComp(Grid);
    await nextTick();
    const scroller = grid.find('.grid-scroll').element;
    scroller.getBoundingClientRect = () => ({ left: 100, top: 50, right: 900, bottom: 550, width: 800, height: 500, x: 100, y: 50 });

    S.startFormatPainter(false);
    await nextTick();
    expect(grid.find('.grid-scroll').classes()).toContain('is-format-painter');
    // 从 B1 (x=100,y=10 → client 200,60) 拖到 C2 (x=202,y=38 → client 302,88)
    firePointer(grid.find('.cell[data-r="0"][data-c="1"]').element, 'pointerdown', { clientX: 200, clientY: 60 });
    firePointer(window, 'pointermove', { clientX: 302, clientY: 88 });
    firePointer(window, 'pointerup', { clientX: 302, clientY: 88 });
    await nextTick();
    for (const k of ['B1', 'C1', 'B2', 'C2']) expect(S.state.cells[k].style).toEqual({ bold: true, fill: '#f2b84b' });
    expect(S.ui.formatPainter).toBe(null);
    expect(grid.find('.grid-scroll').classes()).not.toContain('is-format-painter');

    // Esc 取消格式刷
    S.selectCell(0, 0);
    S.startFormatPainter(true);
    await nextTick();
    press(scroller, { key: 'Escape' });
    expect(S.ui.formatPainter).toBe(null);

    // Alt+= 在 A7 自动求和上方连续数字
    S.selectCell(6, 0);
    press(scroller, { key: '=', altKey: true });
    await nextTick();
    expect(S.state.cells.A7.raw).toBe('=SUM(A5:A6)');
    expect(S.results.value.A7.value).toBe(12);
  });
});
