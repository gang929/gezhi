// @vitest-environment happy-dom
// 单元格布局：垂直对齐、自动换行（含 Alt+Enter）、行高、自动 / 标准列宽、隐藏与取消隐藏行列、xlsx 与组件交互。
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { unzipSync, strFromU8 } from 'fflate';
import Toolbar from '../src/components/Toolbar.vue';
import Grid from '../src/components/Grid.vue';
import { readXLSX } from '../src/core/xlsx.js';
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

describe('单元格布局：样式与清洗', () => {
  it('sanitizeStyle 接受合法垂直对齐与自动换行；sanitizeRowHeights / sanitizeHidden 清洗边界', async () => {
    const { S } = await loadStore();
    expect(S.sanitizeStyle({ valign: 'top', wrap: true })).toEqual({ valign: 'top', wrap: true });
    expect(S.sanitizeStyle({ valign: 'middle', wrap: false })).toEqual({ valign: 'middle' });
    expect(S.sanitizeStyle({ valign: 'center', wrap: 'yes' })).toBe(null);
    expect(
      S.sanitizeRowHeights({ 0: 10, 2: 56.4, 3: 28, 4: 900, x: 40, 5: 'nope', '-1': 40, 2000: 40 })
    ).toEqual({ 0: 16, 2: 56, 4: 400 });
    expect(S.sanitizeHidden({ 0: true, 1: false, 2: 'yes', 2000: true, x: true }, 2000)).toEqual({
      0: true,
      2: true,
    });
  });
});

describe('单元格布局：行高、隐藏行列与撤销', () => {
  it('设置 / 预览行高、批量行高与隐藏取消隐藏，支持撤销且禁止隐藏全部行列', async () => {
    const { S } = await loadStore();
    S.addSheet('行高');
    expect(S.rowHeightAt(2)).toBe(S.ROW_H);
    S.setRowHeight(2, 60);
    expect(S.rowHeightAt(2)).toBe(60);
    expect(S.state.rowHeights[2]).toBe(60);
    S.previewRowHeight(2, 80);
    expect(S.rowHeightAt(2)).toBe(80);
    // 预览不记历史：拖回已提交的值后撤销，回到设置前（默认行高）
    S.previewRowHeight(2, 60);
    expect(S.undo()).toBe(true);
    expect(S.rowHeightAt(2)).toBe(S.ROW_H);
    expect(S.redo()).toBe(true);
    expect(S.rowHeightAt(2)).toBe(60);

    // 批量行高一步撤销
    S.setRowsHeight([0, 1], 44);
    expect(S.state.rowHeights).toEqual({ 0: 44, 1: 44, 2: 60 });
    expect(S.undo()).toBe(true);
    expect(S.rowHeightAt(0)).toBe(S.ROW_H);
    expect(S.rowHeightAt(1)).toBe(S.ROW_H);
    expect(S.rowHeightAt(2)).toBe(60);

    // 不能把整张表全部隐藏
    expect(S.hideRows(0, S.ROWS - 1)).toBe(false);
    expect(S.hideCols(0, S.COLS - 1)).toBe(false);
    expect(S.hideRows(1, 2)).toBe(true);
    expect(S.state.hiddenRows).toEqual({ 1: true, 2: true });
    expect(S.undo()).toBe(true);
    expect(S.state.hiddenRows).toEqual({});
    expect(S.redo()).toBe(true);
    expect(S.state.hiddenRows).toEqual({ 1: true, 2: true });

    expect(S.hideCols(3, 4)).toBe(true);
    expect(S.state.hiddenCols).toEqual({ 3: true, 4: true });
    expect(S.unhideRows(2, 3)).toBe(true);
    expect(S.state.hiddenRows).toEqual({ 1: true });
    expect(S.unhideCols(3, 4)).toBe(true);
    expect(S.state.hiddenCols).toEqual({});
  });
});

describe('单元格布局：自动列宽、标准列宽与自动行高', () => {
  it('autoFitColumns 按内容宽度设置列宽（空列恢复默认），resetColumnWidths 恢复标准；autoFitRows 按换行内容估算行高', async () => {
    const { S } = await loadStore();
    S.addSheet('自适应');
    S.setRaw(0, 0, '短');
    S.setRaw(0, 1, '这是一段比较长的中文内容');
    S.setColumnWidth(2, 200);
    S.autoFitColumns([0, 1, 2]);
    expect(S.state.colWidths[0]).toBeGreaterThanOrEqual(S.MIN_COL_W);
    expect(S.state.colWidths[1]).toBeGreaterThan(S.state.colWidths[0]);
    expect(S.state.colWidths[2]).toBeUndefined();
    S.resetColumnWidths([0, 1]);
    expect(S.state.colWidths[0]).toBeUndefined();
    expect(S.state.colWidths[1]).toBeUndefined();

    // 自动换行后长文本撑高行高；内容变短后自动行高恢复默认
    S.setRaw(0, 3, '一二三四五六七八九十');
    S.selectCell(0, 3);
    S.applyStyleToSelection({ wrap: true });
    S.autoFitRows([0]);
    expect(S.rowHeightAt(0)).toBeGreaterThan(S.ROW_H);
    S.setRaw(0, 3, '短');
    S.autoFitRows([0]);
    expect(S.rowHeightAt(0)).toBe(S.ROW_H);
  });
});

describe('单元格布局：行列增删位移', () => {
  it('插入 / 删除行列时行高、隐藏行、列宽与隐藏列跟随位移或移除', async () => {
    const { S } = await loadStore();
    S.addSheet('位移');
    S.setRowHeight(2, 60);
    S.hideRows(3, 3);
    S.setColumnWidth(2, 140);
    S.hideCols(3, 3);

    expect(S.insertRows(0, 1)).toBe(true);
    expect(S.state.rowHeights).toEqual({ 3: 60 });
    expect(S.state.hiddenRows).toEqual({ 4: true });
    expect(S.deleteRows(1, 1)).toBe(true);
    expect(S.state.rowHeights).toEqual({ 2: 60 });
    expect(S.state.hiddenRows).toEqual({ 3: true });

    expect(S.insertCols(0, 1)).toBe(true);
    expect(S.state.colWidths).toEqual({ 3: 140 });
    expect(S.state.hiddenCols).toEqual({ 4: true });
    expect(S.deleteCols(1, 1)).toBe(true);
    expect(S.state.colWidths).toEqual({ 2: 140 });
    expect(S.state.hiddenCols).toEqual({ 3: true });

    // 删除被隐藏的行：隐藏标记移除，其他自定义行高保留
    expect(S.deleteRows(3, 1)).toBe(true);
    expect(S.state.hiddenRows).toEqual({});
    expect(S.state.rowHeights).toEqual({ 2: 60 });
  });
});

describe('单元格布局：xlsx 读写', () => {
  it('导出行高（px→pt）、隐藏行列、垂直对齐 / 自动换行，回读还原；含换行符的原文自动带 wrap', async () => {
    const { S } = await loadStore();
    S.addSheet('布局导出');
    S.setRaw(0, 0, '第一行\n第二行');
    S.selectCell(0, 0);
    S.applyStyleToSelection({ valign: 'top', wrap: true });
    S.setRaw(0, 1, '字母\n换行');
    S.setRowHeight(1, 56);
    S.hideRows(2, 2);
    S.hideCols(3, 3);

    const out = S.exportXLSX();
    const files = unzipSync(out.bytes);
    const sheetXml = strFromU8(files['xl/worksheets/sheet2.xml']);
    const stylesXml = strFromU8(files['xl/styles.xml']);
    expect(stylesXml).toContain('vertical="top"');
    expect(stylesXml).toContain('wrapText="1"');
    expect(sheetXml).toContain('ht="42" customHeight="1"');
    expect(sheetXml).toContain('r="3" hidden="1"');
    expect(sheetXml).toContain('<col min="4" max="4" width="13" hidden="1" customWidth="1"/>');

    const book = readXLSX(out.bytes);
    const back = book.sheets.find((s) => s.name === '布局导出');
    expect(back.cells.A1).toEqual({ raw: '第一行\n第二行', style: { valign: 'top', wrap: true } });
    expect(back.cells.B1).toEqual({ raw: '字母\n换行', style: { wrap: true } });
    expect(back.rowHeights).toEqual({ 1: 56 });
    expect(back.hiddenRows).toEqual({ 2: true });
    expect(back.hiddenCols).toEqual({ 3: true });

    const before = S.state.sheets.length;
    S.importXLSX(out.bytes, '布局回来.xlsx');
    const imported = S.state.sheets.slice(before).find((s) => s.name.startsWith('布局导出'));
    expect(imported.rowHeights).toEqual({ 1: 56 });
    expect(imported.hiddenRows).toEqual({ 2: true });
    expect(imported.hiddenCols).toEqual({ 3: true });
    expect(imported.cells.A1.style).toEqual({ valign: 'top', wrap: true });
    expect(imported.cells.B1.style).toEqual({ wrap: true });
  });
});

describe('单元格布局：工具栏与网格组件', () => {
  it('工具栏布局面板设置垂直对齐 / 换行 / 行高 / 自动调整 / 隐藏取消隐藏', async () => {
    Object.defineProperty(globalThis, 'localStorage', { value: makeStorage(), configurable: true, writable: true });
    const S = StaticStore;
    S.initWorkbook();
    S.addSheet('布局工具');
    S.setRaw(0, 0, '文本');
    S.setRaw(1, 0, '下一行');
    S.selectCell(0, 0);
    const toolbar = mountComp(Toolbar);

    await toolbar.find('.tb-layout-btn').trigger('click');
    expect(toolbar.find('.tb-layout-panel').exists()).toBe(true);

    await toolbar.find('.tb-valign-top').trigger('click');
    expect(S.state.cells.A1.style.valign).toBe('top');
    await toolbar.find('.tb-valign-bottom').trigger('click');
    expect(S.state.cells.A1.style.valign).toBe('bottom');
    await toolbar.find('.tb-valign-middle').trigger('click');
    expect(S.state.cells.A1.style && S.state.cells.A1.style.valign).toBeUndefined();
    await toolbar.find('.tb-wrap').trigger('click');
    expect(S.state.cells.A1.style.wrap).toBe(true);

    await toolbar.find('.tb-row-h').setValue('72');
    await toolbar.find('.tb-row-h-apply').trigger('click');
    expect(S.rowHeightAt(0)).toBe(72);

    await toolbar.find('.tb-layout-btn').trigger('click');
    await toolbar.find('.tb-col-w').setValue('150');
    await toolbar.find('.tb-col-w-apply').trigger('click');
    expect(S.colWidthAt(0)).toBe(150);

    await toolbar.find('.tb-layout-btn').trigger('click');
    await toolbar.find('.tb-col-autofit').trigger('click');
    expect(S.colWidthAt(0)).toBeGreaterThanOrEqual(S.MIN_COL_W);
    await toolbar.find('.tb-col-reset').trigger('click');
    expect(S.colWidthAt(0)).toBe(S.DEFAULT_COL_W);
    await toolbar.find('.tb-row-autofit').trigger('click');
    expect(S.rowHeightAt(0)).toBe(S.ROW_H);

    S.selectCell(1, 0);
    await nextTick();
    await toolbar.find('.tb-layout-btn').trigger('click');
    await toolbar.find('.tb-row-hide').trigger('click');
    expect(S.state.hiddenRows[1]).toBe(true);
    await toolbar.find('.tb-row-unhide').trigger('click');
    expect(S.state.hiddenRows[1]).toBeUndefined();

    S.selectCell(0, 1);
    await nextTick();
    await toolbar.find('.tb-layout-btn').trigger('click');
    await toolbar.find('.tb-col-hide').trigger('click');
    expect(S.state.hiddenCols[1]).toBe(true);
    await toolbar.find('.tb-col-unhide').trigger('click');
    expect(S.state.hiddenCols[1]).toBeUndefined();
  });

  it('网格按行高表布局、跳过隐藏行列、渲染换行与垂直对齐类；编辑框为 textarea 且 Alt+Enter 插入换行', async () => {
    Object.defineProperty(globalThis, 'localStorage', { value: makeStorage(), configurable: true, writable: true });
    const S = StaticStore;
    S.initWorkbook();
    S.addSheet('布局网格');
    S.setRaw(0, 0, '一\n二');
    S.selectCell(0, 0);
    S.applyStyleToSelection({ valign: 'bottom' });
    S.setRowHeight(0, 64);
    S.hideRows(1, 1);
    S.hideCols(2, 2);
    const grid = mountComp(Grid);
    await nextTick();

    const cell = grid.find('.cell[data-r="0"][data-c="0"]');
    expect(cell.exists()).toBe(true);
    expect(cell.classes()).toContain('is-wrap');
    expect(cell.classes()).toContain('is-valign-bottom');
    expect(cell.element.style.height).toBe('64px');
    expect(grid.find('.cell[data-r="1"]').exists()).toBe(false);
    expect(grid.find('.cell[data-c="2"]').exists()).toBe(false);

    const heads = grid.findAll('.row-head');
    const head1 = heads.find((w) => w.text().trim() === '1');
    expect(head1).toBeTruthy();
    expect(head1.element.style.height).toBe('64px');
    expect(heads.some((w) => w.text().trim() === '2')).toBe(false);
    expect(head1.find('.row-resize').exists()).toBe(true);

    S.selectCell(0, 0);
    S.startEditing(0, 0, '第一行', true);
    await nextTick();
    const editor = grid.find('textarea.cell-editor');
    expect(editor.exists()).toBe(true);
    const el = editor.element;
    el.setSelectionRange(3, 3);
    await editor.trigger('keydown', { key: 'Enter', altKey: true });
    await nextTick();
    expect(S.ui.editing.draft).toBe('第一行\n');
    await editor.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(S.ui.editing).toBeNull();
    expect(S.state.cells.A1.raw).toBe('第一行\n');
  });
});
