// @vitest-environment happy-dom
// 字体与字符格式：样式清洗、删除线 / 上下标、工作簿默认字体、xlsx 字体往返、工具栏与网格渲染。
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { zipSync, strToU8, strFromU8, unzipSync } from 'fflate';
import Toolbar from '../src/components/Toolbar.vue';
import Grid from '../src/components/Grid.vue';
import { readXLSX } from '../src/core/xlsx.js';
import * as StaticStore from '../src/stores/workbook.js';

const KEY = 'gezhi.workbook.v2';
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

async function loadStore(saved = {}) {
  const storage = makeStorage();
  for (const [k, v] of Object.entries(saved)) storage.setItem(k, v);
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

describe('字体与字符格式：样式清洗', () => {
  it('sanitizeStyle 接受合法字体 / 字号 / 删除线 / 上下标并拒绝非法值', async () => {
    const { S } = await loadStore();
    expect(S.sanitizeStyle({ font: ' 宋体 ', size: 16.9, strike: true, script: 'super' })).toEqual({
      font: '宋体',
      size: 16,
      strike: true,
      script: 'super',
    });
    expect(S.sanitizeStyle({ font: 'Times New Roman', size: 6, script: 'sub' })).toEqual({
      font: 'Times New Roman',
      size: 6,
      script: 'sub',
    });
    expect(S.sanitizeStyle({ font: 'x'.repeat(41), size: 97, strike: 'yes', script: 'mid' })).toBe(null);
    expect(S.sanitizeStyle({ font: 'Arial<script>', size: 5 })).toBe(null);
    expect(S.sanitizeStyle({ font: '   ', size: Number.NaN, strike: false })).toBe(null);
    // 与原样式字段共存
    expect(S.sanitizeStyle({ bold: true, font: '黑体', size: 18, strike: true, script: 'sub' })).toEqual({
      bold: true,
      font: '黑体',
      size: 18,
      strike: true,
      script: 'sub',
    });
  });
});

describe('字体与字符格式：删除线 / 上标下标', () => {
  it('toggleStyleOnSelection 切换删除线；script 上标下标互斥并可清除', async () => {
    const { S } = await loadStore();
    S.addSheet('字符');
    S.setRaw(0, 0, 'A');
    S.setRaw(1, 0, 'B');
    S.selectCell(0, 0);
    S.moveSelection(1, 0, true); // 选中 A1:A2
    S.applyStyleToSelection({ font: 'Arial', size: 16 });
    S.toggleStyleOnSelection('strike');
    expect(S.state.cells.A1.style).toMatchObject({ font: 'Arial', size: 16, strike: true });
    expect(S.state.cells.A2.style).toMatchObject({ font: 'Arial', size: 16, strike: true });

    S.applyStyleToSelection({ script: 'super' });
    expect(S.state.cells.A1.style.script).toBe('super');
    S.applyStyleToSelection({ script: 'sub' });
    expect(S.state.cells.A1.style.script).toBe('sub');
    S.applyStyleToSelection({ script: null });
    expect(S.state.cells.A1.style.script).toBeUndefined();

    // 删除线能撤销
    S.undo();
    expect(S.state.cells.A1.style.script).toBe('sub');
    S.undo();
    expect(S.state.cells.A1.style.script).toBe('super');
    S.undo();
    expect(S.state.cells.A1.style.script).toBeUndefined();
    S.undo();
    expect(S.state.cells.A1.style.strike).toBeUndefined();
    expect(S.state.cells.A1.style).toMatchObject({ font: 'Arial', size: 16 });
  });
});

describe('字体与字符格式：工作簿默认字体', () => {
  it('setDefaultFont 持久化、撤销重做，并随存档恢复；sanitizeDefaultFont 过滤非法值', async () => {
    const { S, storage } = await loadStore();
    expect(S.DEFAULT_FONT).toEqual({ font: '', size: 13 });
    expect(S.state.defaultFont).toEqual({ font: '', size: 13 });

    S.setDefaultFont({ font: '宋体', size: 18 });
    expect(S.state.defaultFont).toEqual({ font: '宋体', size: 18 });
    S.flushSave();
    const saved = storage.getItem(KEY);
    expect(JSON.parse(saved).defaultFont).toEqual({ font: '宋体', size: 18 });

    expect(S.undo()).toBe(true);
    expect(S.state.defaultFont).toEqual({ font: '', size: 13 });
    expect(S.redo()).toBe(true);
    expect(S.state.defaultFont).toEqual({ font: '宋体', size: 18 });

    // 重新载入存档后默认字体保留
    const { S: S2 } = await loadStore({ [KEY]: saved });
    expect(S2.state.defaultFont).toEqual({ font: '宋体', size: 18 });

    expect(S.sanitizeDefaultFont({ font: 'x'.repeat(41), size: 200 })).toEqual({ font: '', size: 13 });
    expect(S.sanitizeDefaultFont({ font: '<b>', size: 5 })).toEqual({ font: '', size: 13 });
    expect(S.sanitizeDefaultFont({ font: ' 黑体 ', size: 20.9 })).toEqual({ font: '黑体', size: 20 });
    expect(S.sanitizeDefaultFont(null)).toEqual({ font: '', size: 13 });

    // 非法存档值回退默认
    const bad = JSON.parse(saved);
    bad.defaultFont = { font: 'bad<>', size: 999 };
    const { S: S3 } = await loadStore({ [KEY]: JSON.stringify(bad) });
    expect(S3.state.defaultFont).toEqual({ font: '', size: 13 });
  });
});

describe('字体与字符格式：xlsx 字体读写', () => {
  it('导出字体族 / 字号（px→pt）/ 删除线 / 上下标，回读还原；默认 Calibri 11 不产生显式样式', async () => {
    const { S } = await loadStore();
    S.addSheet('字体导出');
    S.setRaw(0, 0, '粗体');
    S.setStyle(0, 0, { font: '宋体', size: 16, strike: true, script: 'super' });
    S.setRaw(0, 1, '默认');
    const out = S.exportXLSX();
    const styles = strFromU8(unzipSync(out.bytes)['xl/styles.xml']);
    expect(styles).toContain('<name val="宋体"/>');
    expect(styles).toContain('<sz val="12"/>'); // 16px × 0.75 = 12pt
    expect(styles).toContain('<strike/>');
    expect(styles).toContain('<vertAlign val="superscript"/>');
    expect(styles).toContain('<name val="Calibri"/>');
    expect(styles).toContain('<sz val="11"/>');

    const book = readXLSX(out.bytes);
    const cells = book.sheets.find((s) => s.name === '字体导出').cells;
    expect(cells.A1).toEqual({ raw: '粗体', style: { font: '宋体', size: 16, strike: true, script: 'super' } });
    expect(cells.B1).toEqual({ raw: '默认' });

    // store 导入后再导出仍保留
    const before = S.state.sheets.length;
    S.importXLSX(out.bytes, '字体回读.xlsx');
    const sheet = S.state.sheets.slice(before).find((s) => s.name.startsWith('字体导出'));
    expect(sheet.cells.A1.style).toMatchObject({ font: '宋体', size: 16, strike: true, script: 'super' });
  });

  it('导入外部 xlsx 字体：pt→px、下标、默认 Calibri 11 忽略', async () => {
    const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const workbook = `${xmlHead}<workbook xmlns="${ns}" xmlns:r="${relNs}"><sheets><sheet name="表" sheetId="1" r:id="rId1"/></sheets></workbook>`;
    const rels = `${xmlHead}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relNs}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
    const stylesXml =
      `${xmlHead}<styleSheet xmlns="${ns}">` +
      '<fonts count="3">' +
      '<font><sz val="11"/><name val="Calibri"/></font>' +
      '<font><strike/><vertAlign val="subscript"/><sz val="14"/><name val="微软雅黑"/></font>' +
      '<font><b/><sz val="11"/><name val="Calibri"/></font>' +
      '</fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf fontId="1" fillId="0" borderId="0" applyFont="1"/><xf fontId="2" fillId="0" borderId="0" applyFont="1"/></cellXfs>' +
      '</styleSheet>';
    const sheetXml =
      `${xmlHead}<worksheet xmlns="${ns}"><sheetData>` +
      '<row r="1"><c r="A1" s="1" t="inlineStr"><is><t>文字</t></is></c><c r="B1" s="2" t="inlineStr"><is><t>加粗</t></is></c></row>' +
      '</sheetData></worksheet>';
    const bytes = zipSync({
      'xl/workbook.xml': strToU8(workbook),
      'xl/_rels/workbook.xml.rels': strToU8(rels),
      'xl/worksheets/sheet1.xml': strToU8(sheetXml),
      'xl/styles.xml': strToU8(stylesXml),
    });
    const { S } = await loadStore();
    const book = readXLSX(bytes);
    const cells = book.sheets[0].cells;
    // 14pt × 4/3 = 18.67 → 19px
    expect(cells.A1).toEqual({ raw: '文字', style: { font: '微软雅黑', size: 19, strike: true, script: 'sub' } });
    expect(cells.B1).toEqual({ raw: '加粗', style: { bold: true } });
  });
});

describe('字体与字符格式：工具栏与网格渲染', () => {
  it('工具栏字体面板选择字体 / 字号、A+ 增大、删除线与上下标按钮；网格应用内联字体并显示字符格式类', async () => {
    Object.defineProperty(globalThis, 'localStorage', { value: makeStorage(), configurable: true, writable: true });
    const S = StaticStore;
    S.initWorkbook();
    S.addSheet('工具栏');
    S.setRaw(0, 0, '文本');
    S.selectCell(0, 0);
    const toolbar = mountComp(Toolbar);

    const openBtn = toolbar.find('.tb-font-btn');
    expect(openBtn.text()).toContain('默认字体');
    expect(openBtn.text()).toContain('13');
    await openBtn.trigger('click');
    expect(toolbar.find('.tb-font-panel').exists()).toBe(true);

    const pickByText = (selector, text) => toolbar.findAll(selector).find((w) => w.text().trim() === text);
    await pickByText('.tb-font-item', '宋体').trigger('click');
    expect(S.state.cells.A1.style.font).toBe('宋体');
    expect(toolbar.find('.tb-font-panel').exists()).toBe(true); // 选择后保持面板打开

    await pickByText('.tb-font-size', '16').trigger('click');
    expect(S.state.cells.A1.style.size).toBe(16);

    // 增大 / 减小字号、删除线、上标、下标收在字体「更多」菜单里：每次点完菜单会自动收起，需重新打开
    const openMore = async () => { await toolbar.find('.tb-font-more-btn').trigger('click'); };
    await openMore();
    await toolbar.find('.tb-size-up').trigger('click');
    expect(S.state.cells.A1.style.size).toBe(18);
    await openMore();
    await toolbar.find('.tb-size-down').trigger('click');
    expect(S.state.cells.A1.style.size).toBe(16);

    await openMore();
    await toolbar.find('.tb-strike').trigger('click');
    expect(S.state.cells.A1.style.strike).toBe(true);
    await openMore();
    await toolbar.find('.tb-super').trigger('click');
    expect(S.state.cells.A1.style.script).toBe('super');
    await openMore();
    await toolbar.find('.tb-sub').trigger('click');
    expect(S.state.cells.A1.style.script).toBe('sub');
    await openMore();
    await toolbar.find('.tb-sub').trigger('click');
    expect(S.state.cells.A1.style.script).toBeUndefined();

    // 网格按样式渲染字体族 / 字号与字符格式类
    S.applyStyleToSelection({ strike: true, script: 'super' });
    const grid = mountComp(Grid);
    const cell = grid.find('.cell[data-r="0"][data-c="0"]');
    expect(cell.exists()).toBe(true);
    expect(cell.classes()).toContain('is-strike');
    expect(cell.classes()).toContain('is-super');
    expect(cell.classes()).not.toContain('is-sub');
    expect(cell.element.style.fontFamily).toContain('宋体');
    expect(cell.element.style.fontSize).toBe('16px');

    // 工作簿默认字体：没有显式字体 / 字号的格子跟随默认
    S.setRaw(0, 1, '跟随');
    S.setDefaultFont({ font: '黑体', size: 20 });
    const grid2 = mountComp(Grid);
    const cellB1 = grid2.find('.cell[data-r="0"][data-c="1"]');
    expect(cellB1.element.style.fontFamily).toContain('黑体');
    expect(cellB1.element.style.fontSize).toBe('20px');
  });
});
