// 冻结窗格：store 动作、存档清洗与持久化、行列增删调整、xlsx pane 往返（node 环境）。
import { describe, it, expect, vi, afterEach } from 'vitest';
import { buildXLSX, readXLSX } from '../src/core/xlsx.js';
import { unzipSync, strFromU8 } from 'fflate';

const KEY = 'gezhi.workbook.v2';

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
  globalThis.localStorage = storage;
  vi.resetModules();
  const store = await import('../src/stores/workbook.js');
  return { S: store, storage };
}

afterEach(() => {
  delete globalThis.localStorage;
});

function undoAll(S) {
  let n = 0;
  while (S.undo() && n < 100) n++;
  return n;
}

describe('冻结窗格：数据模型与清洗', () => {
  it('sanitizeFrozen 只接受 0..total-1 的整数', async () => {
    const { S } = await loadStore();
    expect(S.sanitizeFrozen(0, S.ROWS)).toBe(0);
    expect(S.sanitizeFrozen(3, S.ROWS)).toBe(3);
    expect(S.sanitizeFrozen(S.ROWS - 1, S.ROWS)).toBe(S.ROWS - 1);
    expect(S.sanitizeFrozen(S.ROWS, S.ROWS)).toBe(S.ROWS - 1);
    expect(S.sanitizeFrozen(S.ROWS + 50, S.ROWS)).toBe(S.ROWS - 1);
    expect(S.sanitizeFrozen(-2, S.ROWS)).toBe(0);
    expect(S.sanitizeFrozen('2.9', S.ROWS)).toBe(2);
    expect(S.sanitizeFrozen('abc', S.ROWS)).toBe(0);
    expect(S.sanitizeFrozen(null, S.ROWS)).toBe(0);
    expect(S.sanitizeFrozen(undefined, S.ROWS)).toBe(0);
    expect(S.sanitizeFrozen(5, S.COLS)).toBe(5);
    expect(S.sanitizeFrozen(S.COLS + 9, S.COLS)).toBe(S.COLS - 1);
  });

  it('旧存档（没有冻结字段）正常载入，frozenRows / frozenCols 为 0；非法值被清洗', async () => {
    const old = {
      version: 2,
      title: '旧存档',
      activeSheetId: 's1',
      sheets: [{ id: 's1', name: '表1', cells: { A1: { raw: 'x' } }, colWidths: {} }],
    };
    const { S } = await loadStore({ [KEY]: JSON.stringify(old) });
    expect(S.state.frozenRows).toBe(0);
    expect(S.state.frozenCols).toBe(0);
    expect(S.state.sheets[0].frozenRows).toBeUndefined();
    expect(S.state.sheets[0].frozenCols).toBeUndefined();

    const bad = {
      version: 2,
      title: '坏值',
      activeSheetId: 's1',
      sheets: [
        { id: 's1', name: '表1', cells: {}, colWidths: {}, frozenRows: -3, frozenCols: 'x' },
        { id: 's2', name: '表2', cells: {}, colWidths: {}, frozenRows: 99999, frozenCols: 99999 },
        { id: 's3', name: '表3', cells: {}, colWidths: {}, frozenRows: '2', frozenCols: 1.8 },
      ],
    };
    const { S: S2 } = await loadStore({ [KEY]: JSON.stringify(bad) });
    expect(S2.state.sheets[0].frozenRows).toBeUndefined();
    expect(S2.state.sheets[0].frozenCols).toBeUndefined();
    expect(S2.state.sheets[1].frozenRows).toBe(S2.ROWS - 1);
    expect(S2.state.sheets[1].frozenCols).toBe(S2.COLS - 1);
    expect(S2.state.sheets[2].frozenRows).toBe(2);
    expect(S2.state.sheets[2].frozenCols).toBe(1);
  });
});

describe('冻结窗格：动作与撤销', () => {
  it('freezeRows / freezeCols / freezeAt / unfreezePanes 生效，一步撤销、可重做', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.resetTransient();
    expect(S.state.frozenRows).toBe(0);
    expect(S.state.frozenCols).toBe(0);

    expect(S.freezeRows(1)).toBe(true);
    expect(S.state.frozenRows).toBe(1);
    expect(S.state.frozenCols).toBe(0);
    expect(S.history.canUndo).toBe(true);

    expect(S.freezeCols(2)).toBe(true);
    expect(S.state.frozenRows).toBe(1);
    expect(S.state.frozenCols).toBe(2);

    S.undo();
    expect(S.state.frozenRows).toBe(1);
    expect(S.state.frozenCols).toBe(0);

    S.redo();
    expect(S.state.frozenCols).toBe(2);

    expect(S.freezeAt(5, 3)).toBe(true);
    expect(S.state.frozenRows).toBe(5);
    expect(S.state.frozenCols).toBe(3);

    S.undo();
    expect(S.state.frozenRows).toBe(1);
    expect(S.state.frozenCols).toBe(2);

    expect(S.unfreezePanes()).toBe(true);
    expect(S.state.frozenRows).toBe(0);
    expect(S.state.frozenCols).toBe(0);
    expect(S.state.sheets.find((s) => s.name === '测试').frozenRows).toBeUndefined();
    expect(S.state.sheets.find((s) => s.name === '测试').frozenCols).toBeUndefined();

    S.undo();
    expect(S.state.frozenRows).toBe(1);
    expect(S.state.frozenCols).toBe(2);
  });

  it('数值没有变化时返回 false，不记撤销历史', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.resetTransient();
    S.freezeAt(2, 3);
    S.resetTransient();
    expect(S.freezeAt(2, 3)).toBe(false);
    expect(S.freezeRows(2)).toBe(false);
    expect(S.freezeCols(3)).toBe(false);
    expect(S.unfreezePanes()).toBe(true);
    S.resetTransient();
    expect(S.unfreezePanes()).toBe(false);
    expect(S.state.frozenRows).toBe(0);
    expect(S.state.frozenCols).toBe(0);
  });

  it('每张工作表独立保存冻结设置，切换后各用各的', async () => {
    const { S } = await loadStore();
    S.addSheet('甲');
    S.freezeAt(2, 1);
    const firstId = S.state.activeSheetId;
    S.addSheet('乙');
    expect(S.state.frozenRows).toBe(0);
    expect(S.state.frozenCols).toBe(0);
    S.freezeRows(3);
    expect(S.state.frozenRows).toBe(3);
    S.setActiveSheet(firstId);
    expect(S.state.frozenRows).toBe(2);
    expect(S.state.frozenCols).toBe(1);
  });

  it('非法参数（负数 / 超界 / 非数字）按清洗规则处理，不产生越界冻结', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.resetTransient();
    S.freezeAt(-1, 0);
    expect(S.state.frozenRows).toBe(0);
    expect(S.state.frozenCols).toBe(0);
    S.freezeAt(99999, 99999);
    expect(S.state.frozenRows).toBe(S.ROWS - 1);
    expect(S.state.frozenCols).toBe(S.COLS - 1);
  });
});

describe('冻结窗格：行列增删时边界调整', () => {
  it('在冻结区内插入行 / 列，冻结数量随之增加', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.resetTransient();
    S.freezeAt(2, 2);
    S.insertRows(1, 2); // 在冻结区内插入 2 行
    expect(S.state.frozenRows).toBe(4);
    expect(S.state.frozenCols).toBe(2);
    S.insertCols(0, 1);
    expect(S.state.frozenCols).toBe(3);
  });

  it('在冻结区边界及以下插入，冻结数量不变', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.resetTransient();
    S.freezeAt(2, 2);
    S.insertRows(2, 1);
    expect(S.state.frozenRows).toBe(2);
    S.insertRows(10, 3);
    expect(S.state.frozenRows).toBe(2);
    S.insertCols(2, 1);
    expect(S.state.frozenCols).toBe(2);
  });

  it('删除冻结区内的行 / 列，冻结数量收缩且不小于 0；删完自动去掉字段', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.resetTransient();
    S.freezeAt(2, 2);
    S.deleteRows(0, 1);
    expect(S.state.frozenRows).toBe(1);
    expect(S.state.frozenCols).toBe(2);
    S.deleteCols(0, 5);
    expect(S.state.frozenCols).toBe(0);
    expect(S.activeSheet().frozenCols).toBeUndefined();
    S.deleteRows(0, 10);
    expect(S.state.frozenRows).toBe(0);
    expect(S.activeSheet().frozenRows).toBeUndefined();
  });

  it('删除冻结区以下的行列，冻结数量不变；撤销后冻结设置恢复', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.resetTransient();
    S.setRaw(8, 5, 'x');
    S.freezeAt(2, 2);
    S.deleteRows(5, 2);
    expect(S.state.frozenRows).toBe(2);
    S.deleteCols(3, 2);
    expect(S.state.frozenCols).toBe(2);
    expect(S.activeSheet().cells.D7.raw).toBe('x'); // 行 9→7，列 F(5)→D(3)
    S.undo();
    expect(S.state.frozenCols).toBe(2);
    expect(S.activeSheet().cells.F7.raw).toBe('x');
    S.undo();
    expect(S.state.frozenRows).toBe(2);
    expect(S.state.frozenCols).toBe(2);
  });
});

describe('冻结窗格：存档持久化', () => {
  it('flushSave 写入冻结字段，重新载入后恢复；为 0 时不写字段', async () => {
    const { S, storage } = await loadStore();
    S.addSheet('测试');
    S.freezeAt(3, 2);
    S.flushSave();
    const saved = JSON.parse(storage.getItem(KEY));
    const sheet = saved.sheets.find((s) => s.name === '测试');
    expect(sheet.frozenRows).toBe(3);
    expect(sheet.frozenCols).toBe(2);

    const { S: S2, storage: storage2 } = await loadStore({ [KEY]: storage.getItem(KEY) });
    expect(S2.state.frozenRows).toBe(3);
    expect(S2.state.frozenCols).toBe(2);

    S2.freezeAt(0, 1);
    S2.flushSave();
    const saved2 = JSON.parse(storage2.getItem(KEY));
    const sheet2 = saved2.sheets.find((s) => s.name === '测试');
    expect(sheet2.frozenRows).toBeUndefined();
    expect(sheet2.frozenCols).toBe(1);
  });

  it('冻结不改变单元格数据，不影响已有内容', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.setRaw(0, 0, '标题');
    S.freezeRows(1);
    expect(S.state.cells.A1.raw).toBe('标题');
    S.undo();
    expect(S.state.frozenRows).toBe(0);
    expect(S.state.cells.A1.raw).toBe('标题');
  });
});

describe('冻结窗格：xlsx pane 读写', () => {
  const sheetXmlOf = (bytes, index = 0) => {
    const files = unzipSync(bytes);
    return strFromU8(files[`xl/worksheets/sheet${index + 1}.xml`]);
  };

  it('导出：只冻结行 / 只冻结列 / 同时冻结时写入对应 pane，未冻结时写空的 sheetView', async () => {
    const none = buildXLSX([{ name: '无', cells: {}, colWidths: {} }]);
    const xml0 = sheetXmlOf(none);
    expect(xml0).toContain('<sheetViews><sheetView workbookViewId="0"/></sheetViews>');
    expect(xml0).not.toContain('<pane');

    const rowOnly = buildXLSX([{ name: '行', cells: {}, colWidths: {}, frozenRows: 1, frozenCols: 0 }]);
    const xml1 = sheetXmlOf(rowOnly);
    expect(xml1).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
    expect(xml1).not.toContain('xSplit');

    const colOnly = buildXLSX([{ name: '列', cells: {}, colWidths: {}, frozenRows: 0, frozenCols: 2 }]);
    const xml2 = sheetXmlOf(colOnly);
    expect(xml2).toContain('<pane xSplit="2" topLeftCell="C1" activePane="topRight" state="frozen"/>');
    expect(xml2).not.toContain('ySplit');

    const both = buildXLSX([{ name: '双', cells: {}, colWidths: {}, frozenRows: 2, frozenCols: 3 }]);
    const xml3 = sheetXmlOf(both);
    expect(xml3).toContain('<pane xSplit="3" ySplit="2" topLeftCell="D3" activePane="bottomRight" state="frozen"/>');
  });

  it('导入：读取 state="frozen" 的 pane 的 xSplit / ySplit；非冻结或越界值按规则处理', () => {
    const bytes = buildXLSX([
      { name: '双', cells: { A1: { raw: 'x' } }, colWidths: {}, frozenRows: 2, frozenCols: 3 },
      { name: '无', cells: {}, colWidths: {} },
    ]);
    const book = readXLSX(bytes);
    expect(book.sheets[0].frozenRows).toBe(2);
    expect(book.sheets[0].frozenCols).toBe(3);
    expect(book.sheets[0].cells.A1.raw).toBe('x');
    expect(book.sheets[1].frozenRows).toBeUndefined();
    expect(book.sheets[1].frozenCols).toBeUndefined();
  });

  it('导入非 frozen 的 pane（如 frozenSplit / split）不当作冻结；越界值截到上限', () => {
    const xml = (pane) =>
      `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetData/></worksheet>`;
    const wrap = (xmlStr) =>
      buildFakeXlsx({ 'xl/worksheets/sheet1.xml': xmlStr });
    const a = readXLSX(wrap(xml('<pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozenSplit"/>')));
    expect(a.sheets[0].frozenRows).toBeUndefined();
    const b = readXLSX(wrap(xml('<pane xSplit="2" topLeftCell="C1" activePane="topRight" state="split"/>')));
    expect(b.sheets[0].frozenCols).toBeUndefined();
    const c = readXLSX(wrap(xml('<pane xSplit="9999" ySplit="-1" state="frozen"/>')));
    expect(c.sheets[0].frozenCols).toBe(51);
    expect(c.sheets[0].frozenRows).toBeUndefined();
  });

  it('store 导出 / 导入往返保留冻结设置，导入记为一步撤销', async () => {
    const { S } = await loadStore();
    S.addSheet('冻结表');
    S.freezeAt(2, 1);
    S.setRaw(1, 0, '固定列');
    const { bytes } = S.exportXLSX();
    S.resetTransient();

    const added = S.importXLSX(bytes, '冻结表.xlsx');
    expect(added).toBeTruthy();
    // 导出的工作簿里第一张是示例表，冻结表按重名加后缀导入
    const imported = S.state.sheets.find((s) => s.name === '冻结表 (2)');
    expect(imported).toBeTruthy();
    expect(imported.frozenRows).toBe(2);
    expect(imported.frozenCols).toBe(1);
    expect(imported.cells.A2.raw).toBe('固定列');
    S.undo();
    expect(S.state.sheets.some((s) => s.id === imported.id)).toBe(false);
    expect(S.state.sheets.some((s) => s.name === '冻结表 (2)')).toBe(false);
  });
});

// 构造一个最小可读的 .xlsx（只含 workbook / rels 与给定工作表 XML），用于测试边界 pane
function buildFakeXlsx(sheetXml) {
  // 直接复用 fflate 的 zipSync 拼装最小结构
  // eslint-disable-next-line no-undef
  const { zipSync, strToU8 } = fflateLite;
  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    'xl/workbook.xml': strToU8(
      '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="边界" sheetId="1" r:id="rId1"/></sheets></workbook>'
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'
    ),
    'xl/styles.xml': strToU8(
      '<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font/></fonts><fills count="2"><fill/><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="1"><xf/></cellXfs></styleSheet>'
    ),
  };
  for (const [k, v] of Object.entries(sheetXml)) files[k] = strToU8(v);
  return zipSync(files, { level: 0 });
}

import * as fflateLite from 'fflate';
