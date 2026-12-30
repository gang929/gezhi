import { describe, it, expect, afterEach, vi } from 'vitest';
import { zipSync, strToU8, strFromU8, unzipSync } from 'fflate';
import { readXLSX } from '../src/core/xlsx.js';

const KEY = 'gezhi.workbook.v2';
const RED = '#b42318';
const BLUE = '#1d4ed8';
const GREEN = '#0e5c46';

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
  globalThis.localStorage = storage;
  vi.resetModules();
  const S = await import('../src/stores/workbook.js');
  S.initWorkbook();
  S.addSheet('边框');
  return { S, storage };
}
afterEach(() => {
  delete globalThis.localStorage;
});

describe('单元格边框：样式清洗', () => {
  it('sanitizeBorder 清洗四边与斜线，sanitizeStyle 保留合法 border', async () => {
    const { S } = await loadStore();
    expect(
      S.sanitizeStyle({
        border: {
          t: { s: 'thin', c: '#112233' },
          b: { s: 'bogus', c: '#112233' },
          d: { s: 'dashed', c: RED, dir: 'up' },
        },
      })
    ).toEqual({
      border: {
        t: { s: 'thin', c: '#112233' },
        d: { s: 'dashed', c: RED, dir: 'up' },
      },
    });
    // 非法颜色回退默认色；斜线缺省方向为 down
    expect(S.sanitizeStyle({ border: { t: { s: 'thin', c: 'red' }, d: { s: 'double' } } })).toEqual({
      border: { t: { s: 'thin', c: '#1b2a23' }, d: { s: 'double', c: '#1b2a23', dir: 'down' } },
    });
    expect(S.sanitizeStyle({ border: { t: { s: 'nope' } } })).toBe(null);
    expect(S.sanitizeBorder(null)).toBe(null);
    expect(S.sanitizeStyle({ bold: true, border: { r: { s: 'medium', c: BLUE } } })).toEqual({
      bold: true,
      border: { r: { s: 'medium', c: BLUE } },
    });
  });
});

describe('单元格边框：预设与撤销', () => {
  it('全部 / 外侧 / 上 / 下 / 左 / 右 / 无边框 按选区应用，一步撤销', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, 'a');
    S.setRaw(0, 1, 'b');
    S.setRaw(1, 0, 'c');
    S.setRaw(1, 1, 'd');
    S.selectCell(0, 0);
    S.moveSelection(1, 1, true); // A1:B2
    const thin = { s: 'thin', c: '#112233' };
    S.applySelectionBorder('all', thin);
    for (const k of ['A1', 'B1', 'A2', 'B2']) {
      expect(S.state.cells[k].style.border).toEqual({ t: thin, r: thin, b: thin, l: thin });
    }
    const med = { s: 'medium', c: RED };
    S.applySelectionBorder('outer', med);
    expect(S.state.cells.A1.style.border).toEqual({ t: med, l: med });
    expect(S.state.cells.B1.style.border).toEqual({ t: med, r: med });
    expect(S.state.cells.A2.style.border).toEqual({ l: med, b: med });
    expect(S.state.cells.B2.style.border).toEqual({ r: med, b: med });
    S.applySelectionBorder('none');
    for (const k of ['A1', 'B1', 'A2', 'B2']) expect(S.state.cells[k].style).toBeUndefined();

    const side = { s: 'dashed', c: GREEN };
    S.applySelectionBorder('top', side);
    expect(S.state.cells.A1.style.border).toEqual({ t: side });
    expect(S.state.cells.B1.style.border).toEqual({ t: side });
    expect(S.state.cells.A2.style).toBeUndefined();
    S.applySelectionBorder('none');
    S.applySelectionBorder('bottom', side);
    expect(S.state.cells.A2.style.border).toEqual({ b: side });
    expect(S.state.cells.B2.style.border).toEqual({ b: side });
    expect(S.state.cells.A1.style).toBeUndefined();
    S.applySelectionBorder('none');
    S.applySelectionBorder('left', side);
    expect(S.state.cells.A1.style.border).toEqual({ l: side });
    expect(S.state.cells.A2.style.border).toEqual({ l: side });
    expect(S.state.cells.B1.style).toBeUndefined();
    S.applySelectionBorder('none');
    S.applySelectionBorder('right', side);
    expect(S.state.cells.B1.style.border).toEqual({ r: side });
    expect(S.state.cells.B2.style.border).toEqual({ r: side });
    expect(S.state.cells.A1.style).toBeUndefined();

    expect(S.undo()).toBe(true);
    expect(S.state.cells.B1.style).toBeUndefined();
    expect(S.undo()).toBe(true);
    expect(S.state.cells.A1.style.border).toEqual({ l: side });
    expect(S.state.cells.A2.style.border).toEqual({ l: side });
    expect(S.state.cells.B1.style).toBeUndefined();
  });

  it('斜线上 / 斜线下 / 清除斜线；applyBorderToCells 绘制边框一步撤销', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, 'a');
    S.setRaw(1, 1, 'b');
    S.selectCell(0, 0);
    const thick = { s: 'thick', c: BLUE };
    S.applySelectionBorder('diagUp', thick);
    expect(S.state.cells.A1.style.border).toEqual({ d: { ...thick, dir: 'up' } });
    S.applySelectionBorder('diagDown', thick);
    expect(S.state.cells.A1.style.border).toEqual({ d: { ...thick, dir: 'down' } });
    S.applySelectionBorder('diagNone');
    expect(S.state.cells.A1.style).toBeUndefined();

    const dot = { s: 'dotted', c: GREEN };
    S.applyBorderToCells(['A1', 'B2', 'Z9'], dot);
    for (const k of ['A1', 'B2']) {
      expect(S.state.cells[k].style.border).toEqual({ t: dot, r: dot, b: dot, l: dot });
    }
    // 空白格也能画出边框（Excel 行为）
    expect(S.state.cells.Z9).toEqual({ raw: '', style: { border: { t: dot, r: dot, b: dot, l: dot } } });
    expect(S.undo()).toBe(true);
    expect(S.state.cells.A1.style).toBeUndefined();
    expect(S.state.cells.B2.style).toBeUndefined();
    expect(S.state.cells.Z9).toBeUndefined();
    expect(S.state.cells.A1.raw).toBe('a');
  });

  it('空白单元格也能加边框：全部 / 外侧只画边 / 无边框清除 / 撤销', async () => {
    const { S } = await loadStore();
    S.selectCell(4, 2); // C5
    S.moveSelection(2, 2, true); // C5:E7（全部是空白格）
    const thin = { s: 'thin', c: '#112233' };
    S.applySelectionBorder('outer', thin);
    expect(S.state.cells.C5).toEqual({ raw: '', style: { border: { t: thin, l: thin } } });
    expect(S.state.cells.E7.style.border).toEqual({ r: thin, b: thin });
    expect(S.state.cells.D6).toBeUndefined(); // 中间空白格没算出边框，不建格
    S.applySelectionBorder('all', thin);
    const nine = ['C5', 'D5', 'E5', 'C6', 'D6', 'E6', 'C7', 'D7', 'E7'];
    for (const k of nine) {
      expect(S.state.cells[k].raw).toBe('');
      expect(S.state.cells[k].style.border).toEqual({ t: thin, r: thin, b: thin, l: thin });
    }
    S.applySelectionBorder('none');
    for (const k of nine) expect(S.state.cells[k]).toBeUndefined();
    expect(S.undo()).toBe(true);
    expect(S.state.cells.D6.style.border).toEqual({ t: thin, r: thin, b: thin, l: thin });
    // 绘制边框（拖拽）同样作用于空白格
    S.applyBorderToCells(['H9'], thin);
    expect(S.state.cells.H9).toEqual({ raw: '', style: { border: { t: thin, r: thin, b: thin, l: thin } } });
    expect(S.undo()).toBe(true);
    expect(S.state.cells.H9).toBeUndefined();
  });
});

describe('单元格边框：xlsx 读写', () => {
  it('导出四边与斜线（样式 / 颜色 / 方向），回读还原；默认无边框不产生 border', async () => {
    const { S } = await loadStore();
    S.addSheet('边框导出');
    S.setRaw(0, 0, 'x');
    S.setRaw(0, 1, 'y');
    S.selectCell(0, 0);
    S.applySelectionBorder('all', { s: 'medium', c: RED });
    S.applySelectionBorder('diagDown', { s: 'dotted', c: BLUE });
    const out = S.exportXLSX();
    const stylesXml = strFromU8(unzipSync(out.bytes)['xl/styles.xml']);
    expect(stylesXml).toContain('<borders count="2">');
    expect(stylesXml).toContain('<left style="medium"><color rgb="FFB42318"/></left>');
    expect(stylesXml).toContain('<top style="medium"><color rgb="FFB42318"/></top>');
    expect(stylesXml).toContain('diagonalDown="1"');
    expect(stylesXml).toContain('<diagonal style="dotted"><color rgb="FF1D4ED8"/></diagonal>');

    const book = readXLSX(out.bytes);
    const cells = book.sheets.find((s) => s.name === '边框导出').cells;
    const side = { s: 'medium', c: RED };
    expect(cells.A1).toEqual({
      raw: 'x',
      style: {
        border: {
          t: side,
          r: side,
          b: side,
          l: side,
          d: { s: 'dotted', c: BLUE, dir: 'down' },
        },
      },
    });
    expect(cells.B1).toEqual({ raw: 'y' });

    const before = S.state.sheets.length;
    S.importXLSX(out.bytes, '边框回读.xlsx');
    const sheet = S.state.sheets.slice(before).find((s) => s.name.startsWith('边框导出'));
    expect(sheet.cells.A1.style.border.d).toEqual({ s: 'dotted', c: BLUE, dir: 'down' });
    expect(sheet.cells.A1.style.border.l).toEqual(side);
  });

  it('导入外部 xlsx 边框：thick / dashed / diagonalUp 映射到 border 样式', async () => {
    const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const workbook = `${xmlHead}<workbook xmlns="${ns}" xmlns:r="${relNs}"><sheets><sheet name="表" sheetId="1" r:id="rId1"/></sheets></workbook>`;
    const rels = `${xmlHead}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relNs}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
    const stylesXml =
      `${xmlHead}<styleSheet xmlns="${ns}">` +
      '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="2">' +
      '<border><left/><right/><top/><bottom/><diagonal/></border>' +
      '<border diagonalUp="1"><left style="thick"><color rgb="FF0E5C46"/></left><bottom style="dashed"><color rgb="FFB42318"/></bottom><diagonal style="thin"><color rgb="FF112233"/></diagonal></border>' +
      '</borders>' +
      '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1"/></cellXfs>' +
      '</styleSheet>';
    const sheetXml =
      `${xmlHead}<worksheet xmlns="${ns}"><sheetData>` +
      '<row r="1"><c r="A1" s="1" t="inlineStr"><is><t>字</t></is></c><c r="B1" s="0"/></row>' +
      '</sheetData></worksheet>';
    const bytes = zipSync({
      'xl/workbook.xml': strToU8(workbook),
      'xl/_rels/workbook.xml.rels': strToU8(rels),
      'xl/worksheets/sheet1.xml': strToU8(sheetXml),
      'xl/styles.xml': strToU8(stylesXml),
    });
    const book = readXLSX(bytes);
    const cells = book.sheets[0].cells;
    expect(cells.A1).toEqual({
      raw: '字',
      style: {
        border: {
          l: { s: 'thick', c: '#0e5c46' },
          b: { s: 'dashed', c: '#b42318' },
          d: { s: 'thin', c: '#112233', dir: 'up' },
        },
      },
    });
    expect(cells.B1).toBeUndefined();

    const { S } = await loadStore();
    const added = S.importXLSX(bytes, '外部边框.xlsx');
    expect(added.cells.A1.style.border.l).toEqual({ s: 'thick', c: '#0e5c46' });
  });
});
