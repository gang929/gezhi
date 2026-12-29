// @vitest-environment happy-dom
// 数据验证（批次 2 第 14 项）组件与接入测试：
// DataValidationDialog、Grid 序列下拉 / 输入提示 / 无效数据红圈 / 右键入口、Toolbar 入口、App 快捷键屏蔽。
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import DataValidationDialog from '../src/components/DataValidationDialog.vue';
import Grid from '../src/components/Grid.vue';
import Toolbar from '../src/components/Toolbar.vue';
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

const rawAt = (S, r, c) => {
  const cell = S.state.cells[(r === 0 ? 'A' : 'B') + (r + 1)];
  return cell && cell.raw !== undefined && cell.raw !== null ? String(cell.raw) : '';
};

async function openDialog(rule = null, range = [0, 0, 4, 0]) {
  const S = StaticStore;
  S.addSheet('验证');
  S.setRaw(0, 0, '5');
  S.selectCell(range[0], range[1]);
  S.moveSelection(range[2] - range[0], range[3] - range[1], true);
  if (rule) {
    S.saveValidation(rule);
    S.selectCell(range[0], range[1]);
  }
  S.openDataValidationDialog();
  const w = mountComp(DataValidationDialog);
  await flush();
  return { S, w };
}

async function setupGrid(rule, cells = {}) {
  freshStore();
  const S = StaticStore;
  S.addSheet('表格');
  for (const [key, raw] of Object.entries(cells)) {
    const m = /^([A-Z])(\d+)$/.exec(key);
    const c = m[1].charCodeAt(0) - 65;
    const r = Number(m[2]) - 1;
    S.setRaw(r, c, raw);
  }
  if (rule) S.saveValidation(rule);
  const grid = mountComp(Grid);
  await flush();
  const scroller = grid.find('.grid-scroll').element;
  scroller.getBoundingClientRect = () => ({ left: 100, top: 50, right: 900, bottom: 550, width: 800, height: 500, x: 100, y: 50 });
  return { S, grid, scroller };
}

beforeEach(() => {
  document.body.innerHTML = '';
  for (const [prop, value] of [['clientWidth', 800], ['clientHeight', 520]]) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
});

afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
  document.body.innerHTML = '';
  delete globalThis.localStorage;
});

describe('DataValidationDialog 数据验证对话框', () => {
  it('打开时新建默认整数介于当前选区；回显活动格已有规则及其范围', async () => {
    freshStore();
    const { S, w } = await openDialog();
    expect(w.find('.dv-dialog').exists()).toBe(true);
    expect(w.find('.dv-range-text').text()).toBe('A1:A5');
    expect(w.find('.dv-type').element.value).toBe('whole');
    expect(w.find('.dv-op').element.value).toBe('between');
    expect(w.find('.dv-v1-label').text()).toBe('最小值');
    expect(w.find('.dv-v2-label').text()).toBe('最大值');
    expect(w.find('.dv-allow-blank').element.checked).toBe(true);
    expect(w.find('.dv-show-input').element.checked).toBe(true);
    expect(w.find('.dv-style').element.value).toBe('stop');

    // 填整数区间并保存
    setInput(w.find('.dv-v1').element, '1');
    setInput(w.find('.dv-v2').element, '10');
    setInput(w.find('.dv-input-title').element, '数量');
    setInput(w.find('.dv-input-msg').element, '填 1 到 10');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.ui.dvDialog).toBe(false);
    expect(S.state.validations).toHaveLength(1);
    expect(S.state.validations[0]).toMatchObject({
      r1: 0, c1: 0, r2: 4, c2: 0, type: 'whole', op: 'between', v1: 1, v2: 10,
      title: '数量', message: '填 1 到 10', allowBlank: true, style: 'stop',
    });
    w.unmount();
    mounted.pop();

    // 再次打开（活动格 A2，在规则内）：回显原规则及范围
    S.selectCell(1, 0);
    S.openDataValidationDialog();
    const w2 = mountComp(DataValidationDialog);
    await flush();
    expect(w2.find('.dv-range-text').text()).toBe('A1:A5');
    expect(w2.find('.dv-v1').element.value).toBe('1');
    expect(w2.find('.dv-v2').element.value).toBe('10');
    expect(w2.find('.dv-input-title').element.value).toBe('数量');
    expect(w2.find('.dv-input-msg').element.value).toBe('填 1 到 10');

    // 切换类型：重置条件与取值
    setSelect(w2.find('.dv-type').element, 'list');
    await flush();
    expect(w2.find('.dv-list').exists()).toBe(true);
    expect(w2.find('.dv-op').exists()).toBe(false);
    expect(w2.find('.dv-list').element.value).toBe('');
    setSelect(w2.find('.dv-type').element, 'custom');
    await flush();
    expect(w2.find('.dv-formula').exists()).toBe(true);
    expect(w2.find('.dv-v1').exists()).toBe(false);
  });

  it('保存序列字面量 / 区域、自定义公式、日期、时间、小数、文本长度；小数与条件回显成文本', async () => {
    freshStore();
    const { S, w } = await openDialog();
    // 列表字面量：分隔符统一成半角逗号
    setSelect(w.find('.dv-type').element, 'list');
    await flush();
    setInput(w.find('.dv-list').element, '红，黄、绿');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.state.validations[0]).toMatchObject({ type: 'list', v1: '红,黄,绿', op: '', v2: '' });

    // 自定义公式：去掉前导 =
    S.selectCell(0, 1);
    S.openDataValidationDialog();
    await flush();
    setSelect(w.find('.dv-type').element, 'custom');
    await flush();
    setInput(w.find('.dv-formula').element, '=A1>0');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.state.validations[1]).toMatchObject({ type: 'custom', v1: 'A1>0', c1: 1, c2: 1 });

    // 日期（大于等于 2026-12-01）
    S.selectCell(0, 2);
    S.openDataValidationDialog();
    await flush();
    setSelect(w.find('.dv-type').element, 'date');
    await flush();
    setSelect(w.find('.dv-op').element, 'ge');
    await flush();
    setInput(w.find('.dv-v1').element, '2026-12-01');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.state.validations[2]).toMatchObject({ type: 'date', op: 'ge', v1: 46357 });

    // 时间（介于 09:00 与 18:00）
    S.selectCell(0, 3);
    S.openDataValidationDialog();
    await flush();
    setSelect(w.find('.dv-type').element, 'time');
    await flush();
    setInput(w.find('.dv-v1').element, '09:00');
    setInput(w.find('.dv-v2').element, '18:00');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.state.validations[3]).toMatchObject({ type: 'time', op: 'between', v1: 0.375, v2: 0.75 });

    // 小数（小于等于 0.5）+ 警告样式 + 关闭输入提示
    S.selectCell(0, 4);
    S.openDataValidationDialog();
    await flush();
    setSelect(w.find('.dv-type').element, 'decimal');
    await flush();
    setSelect(w.find('.dv-op').element, 'le');
    await flush();
    expect(w.find('.dv-v2').exists()).toBe(false);
    expect(w.find('.dv-v1-label').text()).toBe('值');
    setInput(w.find('.dv-v1').element, '0.5');
    setSelect(w.find('.dv-style').element, 'warning');
    setCheck(w.find('.dv-show-input').element, false);
    setInput(w.find('.dv-error-title').element, '超出范围');
    setInput(w.find('.dv-error-msg').element, '最多 0.5');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.state.validations[4]).toMatchObject({
      type: 'decimal', op: 'le', v1: 0.5, style: 'warning', showInput: false, errorTitle: '超出范围', errorMsg: '最多 0.5',
    });

    // 文本长度（小于等于 5）
    S.selectCell(0, 5);
    S.openDataValidationDialog();
    await flush();
    setSelect(w.find('.dv-type').element, 'textLength');
    await flush();
    setSelect(w.find('.dv-op').element, 'le');
    await flush();
    setInput(w.find('.dv-v1').element, '5');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.state.validations[5]).toMatchObject({ type: 'textLength', op: 'le', v1: 5 });

    // 回显日期与时间成可读文本
    S.selectCell(0, 3);
    S.openDataValidationDialog();
    await flush();
    expect(w.find('.dv-v1').element.value).toBe('09:00');
    expect(w.find('.dv-v2').element.value).toBe('18:00');
    S.selectCell(0, 2);
    await flush();
    S.openDataValidationDialog();
    await flush();
    S.selectCell(0, 2);
    S.closeDataValidationDialog();
    const w2 = mountComp(DataValidationDialog);
    S.openDataValidationDialog();
    await flush();
    expect(w2.find('.dv-v1').element.value).toBe('2026-12-01');
  });

  it('非法输入提示并保持对话框打开：序列空、自定义空、整数值非法、区间逆序、日期时间非法', async () => {
    freshStore();
    const { S, w } = await openDialog();
    // 整数小数 / 非数字 / 大于
    setInput(w.find('.dv-v1').element, '1.5');
    setInput(w.find('.dv-v2').element, '10');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.ui.dvDialog).toBe(true);
    expect(S.ui.toast).toBe('最小值必须是整数');
    expect(S.state.validations).toHaveLength(0);

    setInput(w.find('.dv-v1').element, '9');
    setInput(w.find('.dv-v2').element, '2');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.ui.toast).toBe('最小值不能大于最大值');
    expect(S.ui.dvDialog).toBe(true);

    // 缺少最大值
    setInput(w.find('.dv-v1').element, '1');
    setInput(w.find('.dv-v2').element, '');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.ui.toast).toBe('请填写最大值');

    // 小数非数值
    setSelect(w.find('.dv-type').element, 'decimal');
    await flush();
    setSelect(w.find('.dv-op').element, 'le');
    await flush();
    setInput(w.find('.dv-v1').element, 'abc');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.ui.toast).toBe('值必须是数值');

    // 序列空 / 只有分隔符
    setSelect(w.find('.dv-type').element, 'list');
    await flush();
    setInput(w.find('.dv-list').element, '   ');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.ui.toast).toBe('请填写序列来源，如 红,黄,绿 或 A1:A5');
    setInput(w.find('.dv-list').element, '，，、');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.ui.toast).toBe('序列至少需要一个选项（用逗号分隔）');
    expect(S.ui.dvDialog).toBe(true);

    // 自定义空
    setSelect(w.find('.dv-type').element, 'custom');
    await flush();
    setInput(w.find('.dv-formula').element, ' = ');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.ui.toast).toBe('请填写自定义公式，如 A1>0');

    // 日期非法
    setSelect(w.find('.dv-type').element, 'date');
    await flush();
    setSelect(w.find('.dv-op').element, 'ge');
    await flush();
    setInput(w.find('.dv-v1').element, '2026-13-40');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.ui.toast).toBe('值不是有效日期，请输入如 2026-12-01');

    // 时间非法
    setSelect(w.find('.dv-type').element, 'time');
    await flush();
    setInput(w.find('.dv-v1').element, '25:00');
    await flush();
    await w.find('.dv-ok').trigger('click');
    await flush();
    expect(S.ui.toast).toBe('最小值不是有效时间，请输入如 09:00 或 18:30');
    expect(S.ui.dvDialog).toBe(true);
    expect(S.state.validations).toHaveLength(0);
  });

  it('取消 / Esc / 点遮罩关闭且不改动；全部清除；圈释无效数据', async () => {
    freshStore();
    const rule = { r1: 0, c1: 0, r2: 4, c2: 0, type: 'whole', op: 'gt', v1: 10 };
    const { S, w } = await openDialog(rule);

    // 取消
    setInput(w.find('.dv-v1').element, '99');
    await flush();
    await w.find('.dv-cancel').trigger('click');
    await flush();
    expect(S.ui.dvDialog).toBe(false);
    expect(S.state.validations[0].v1).toBe(10);

    // Esc
    S.openDataValidationDialog();
    await flush();
    setInput(w.find('.dv-v1').element, '88');
    await flush();
    press(w.find('.dv-dialog').element, { key: 'Escape' });
    await flush();
    expect(S.ui.dvDialog).toBe(false);
    expect(S.state.validations[0].v1).toBe(10);

    // 点遮罩
    S.openDataValidationDialog();
    await flush();
    firePointer(w.find('.dv-mask').element, 'pointerdown');
    await flush();
    expect(S.ui.dvDialog).toBe(false);

    // 圈释无效数据：关闭对话框并打开红圈
    S.openDataValidationDialog();
    await flush();
    await w.find('.dv-circle').trigger('click');
    await flush();
    expect(S.ui.dvDialog).toBe(false);
    expect(S.ui.circleInvalid).toBe(true);

    // 没有无效数据时圈释给出提示（A1=5 不合规 → 改为合规值）
    S.setRaw(0, 0, '20');
    S.toggleCircleInvalid(); // 关
    S.openDataValidationDialog();
    await flush();
    await w.find('.dv-circle').trigger('click');
    await flush();
    expect(S.ui.circleInvalid).toBe(true);
    expect(S.ui.toast).toBe('没有发现无效数据');

    // 全部清除
    S.openDataValidationDialog();
    await flush();
    await w.find('.dv-clear').trigger('click');
    await flush();
    expect(S.ui.dvDialog).toBe(false);
    expect(S.state.validations).toHaveLength(0);

    // 无规则时全部清除提示
    S.openDataValidationDialog();
    await flush();
    await w.find('.dv-clear').trigger('click');
    await flush();
    expect(S.ui.toast).toBe('当前工作表没有数据验证');
  });
});

describe('Grid 数据验证交互', () => {
  it('序列规则活动格显示下拉按钮；点击展开选项、选择后写入并关闭；非序列格不显示', async () => {
    const { S, grid } = await setupGrid(
      { r1: 0, c1: 0, r2: 2, c2: 0, type: 'list', v1: '红,黄,绿' },
      { A1: '红', B1: 'x' }
    );
    S.selectCell(0, 0);
    await flush();
    const btn = grid.find('.dv-list-btn');
    expect(btn.exists()).toBe(true);
    btn.element.getBoundingClientRect = () => ({ left: 250, top: 80, right: 266, bottom: 96, width: 16, height: 16, x: 250, y: 80 });
    await btn.trigger('click');
    await flush();
    expect(grid.find('.dv-list-menu').exists()).toBe(true);
    const items = grid.findAll('.dv-list-item');
    expect(items.map((b) => b.text())).toEqual(['红', '黄', '绿']);
    // 菜单定位在按钮下方
    expect(grid.find('.dv-list-menu').attributes('style')).toContain('top: 98px');

    await items[1].trigger('click');
    await flush();
    expect(S.state.cells.A1.raw).toBe('黄');
    expect(grid.find('.dv-list-menu').exists()).toBe(false);

    // 点外关闭
    await grid.find('.dv-list-btn').trigger('click');
    await flush();
    expect(grid.find('.dv-list-menu').exists()).toBe(true);
    firePointer(document.body, 'pointerdown');
    await flush();
    expect(grid.find('.dv-list-menu').exists()).toBe(false);

    // 非序列格：B1 不显示下拉按钮
    S.selectCell(0, 1);
    await flush();
    expect(grid.find('.dv-list-btn').exists()).toBe(false);

    // 区域来源的序列：从 A1:A2 读取选项
    S.addSheet('区域序列');
    S.setRaw(0, 0, '甲');
    S.setRaw(1, 0, '乙');
    S.setRaw(0, 1, '');
    S.selectCell(0, 1);
    S.saveValidation({ r1: 0, c1: 1, r2: 2, c2: 1, type: 'list', v1: '=A1:A2' });
    await flush();
    await grid.find('.dv-list-btn').trigger('click');
    await flush();
    expect(grid.findAll('.dv-list-item').map((b) => b.text())).toEqual(['甲', '乙']);
  });

  it('输入提示显示标题与消息；关闭输入提示后隐藏；圈释无效数据在无效格渲染红圈', async () => {
    const { S, grid } = await setupGrid(
      { r1: 0, c1: 0, r2: 2, c2: 0, type: 'whole', op: 'between', v1: 1, v2: 10, title: '数量', message: '填 1 到 10 的整数' },
      { A1: '5', A2: '99', A3: '3' }
    );
    S.selectCell(0, 0);
    await flush();
    expect(grid.find('.dv-prompt').exists()).toBe(true);
    expect(grid.find('.dv-prompt-title').text()).toBe('数量');
    expect(grid.find('.dv-prompt-msg').text()).toBe('填 1 到 10 的整数');

    // 切到无效格 A2：提示跟随；开启圈释后只给无效格 A2 画圈
    S.selectCell(1, 0);
    await flush();
    expect(grid.find('.dv-prompt-title').text()).toBe('数量');
    S.toggleCircleInvalid();
    await flush();
    expect(grid.findAll('.dv-circle').length).toBe(1);
    const circle = grid.find('.dv-circle');
    const cell = grid.find('.cell[data-r="1"][data-c="0"]');
    expect(circle.attributes('style')).toContain('left:');
    // 红圈样式跟随格子的位置与尺寸
    expect(circle.element.style.left).toBe(cell.element.style.left);
    expect(circle.element.style.top).toBe(cell.element.style.top);
    expect(circle.element.style.width).toBe(cell.element.style.width);

    // 关闭圈释：红圈消失
    S.toggleCircleInvalid();
    await flush();
    expect(grid.findAll('.dv-circle').length).toBe(0);

    // 关闭输入提示 / 只有标题 / 编辑时隐藏
    S.saveValidation({ ...S.state.validations[0], showInput: false });
    await flush();
    expect(grid.find('.dv-prompt').exists()).toBe(false);
    S.saveValidation({ ...S.state.validations[0], showInput: true, message: '' });
    await flush();
    expect(grid.find('.dv-prompt-title').text()).toBe('数量');
    expect(grid.find('.dv-prompt-msg').exists()).toBe(false);
    S.startEditing(0, 0, '8', true);
    await flush();
    expect(grid.find('.dv-prompt').exists()).toBe(false);
    expect(grid.find('.dv-list-btn').exists()).toBe(false);
  });

  it('单元格右键菜单含「数据验证…」，点击打开数据验证对话框', async () => {
    const { S, grid } = await setupGrid(null, { A1: '5' });
    S.selectCell(0, 0);
    await flush();
    const cell = grid.find('.cell[data-r="0"][data-c="0"]').element;
    fireContext(cell, { clientX: 240, clientY: 120 });
    await flush();
    const labels = [...document.querySelectorAll('.ctx-menu .ctx-item')].map((b) => b.textContent.trim());
    expect(labels).toContain('数据验证…');
    const item = [...document.querySelectorAll('.ctx-menu .ctx-item')].find((b) => b.textContent.trim() === '数据验证…');
    item.click();
    await flush();
    expect(S.ui.dvDialog).toBe(true);
  });
});

describe('Toolbar 入口与 App 快捷键屏蔽', () => {
  it('工具栏「数据验证」按钮打开对话框，并收起已打开的下拉面板', async () => {
    freshStore();
    const S = StaticStore;
    S.addSheet('工具栏');
    const tb = mountComp(Toolbar);
    await flush();
    // 先打开一个下拉面板
    await tb.find('.tb-sort-btn').trigger('click');
    await flush();
    expect(tb.find('.tb-sort-panel').exists()).toBe(true);
    await tb.find('.tb-dv-btn').trigger('click');
    await flush();
    expect(S.ui.dvDialog).toBe(true);
    expect(tb.find('.tb-sort-panel').exists()).toBe(false);
  });

  it('数据验证对话框打开时全局快捷键被屏蔽；关闭后 Ctrl+F 恢复', async () => {
    freshStore();
    const S = StaticStore;
    S.addSheet('快捷键');
    const app = mountComp(App);
    await flush();

    S.openDataValidationDialog();
    await flush();
    expect(app.find('.dv-dialog').exists()).toBe(true);
    press(document.body, { key: 'f', ctrlKey: true });
    await flush();
    expect(S.find.open).toBe(false);
    press(document.body, { key: '1', ctrlKey: true });
    await flush();
    expect(S.ui.formatDialog).toBe(false);
    press(document.body, { key: 'l', ctrlKey: true, shiftKey: true });
    await flush();
    expect(S.state.filter).toBeNull();

    // 对话框内 Esc 关闭，不改动内容
    press(app.find('.dv-dialog').element, { key: 'Escape' });
    await flush();
    expect(S.ui.dvDialog).toBe(false);
    expect(app.find('.dv-dialog').exists()).toBe(false);

    // 关闭后 Ctrl+F 恢复
    press(document.body, { key: 'f', ctrlKey: true });
    await flush();
    expect(S.find.open).toBe(true);
  });

  it('样式隔离：红圈定位样式只作用于网格内 .dv-circle，不命中对话框底部「圈释无效数据」按钮', () => {
    // 回归：曾因 .dv-circle 同时命中对话框按钮与网格红圈，按钮被绝对定位、缩成红圈且 pointer-events:none，无法点击
    const raw = readFileSync(resolve(process.cwd(), 'src/styles/main.css'), 'utf8');
    const css = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /\bdv-circle\b/.test(m[1]) && /position\s*:\s*absolute/.test(m[2]));
    expect(rules.length).toBeGreaterThan(0);
    for (const [, sel] of rules) {
      for (const part of sel.split(',')) expect(part).toMatch(/\.grid-scroll\s+\.dv-circle\b/);
    }
  });
});
