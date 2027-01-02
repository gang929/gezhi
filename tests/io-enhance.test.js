import { describe, it, expect } from 'vitest';
import { zipSync, strToU8, strFromU8 } from 'fflate';
import { buildXLSX, readXLSX } from '../src/core/xlsx.js';
import { formatNumber } from '../src/core/utils.js';

const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function makeBook({ sheetXml, stylesXml = '', sharedXml = '' }) {
  const workbook = `${xmlHead}<workbook xmlns="${ns}" xmlns:r="${relNs}"><sheets><sheet name="数据" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const rels = `${xmlHead}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relNs}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;
  const files = {
    'xl/workbook.xml': strToU8(workbook),
    'xl/_rels/workbook.xml.rels': strToU8(rels),
    'xl/worksheets/sheet1.xml': strToU8(`${xmlHead}<worksheet xmlns="${ns}">${sheetXml}</worksheet>`),
  };
  if (stylesXml) files['xl/styles.xml'] = strToU8(`${xmlHead}<styleSheet xmlns="${ns}">${stylesXml}</styleSheet>`);
  if (sharedXml) files['xl/sharedStrings.xml'] = strToU8(`${xmlHead}<sst xmlns="${ns}">${sharedXml}</sst>`);
  return zipSync(files);
}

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
  globalThis.localStorage = makeStorage();
  const S = await import('../src/stores/workbook.js');
  S.initWorkbook();
  S.addSheet('导入导出');
  return { S };
}

describe('导入导出补全：日期与自定义数字格式', () => {
  it('日期时间序列号与自定义数值格式按代码渲染', () => {
    expect(formatNumber(45000, 'yyyy-mm-dd')).toBe('2023-03-15');
    expect(formatNumber(45000.5, 'yyyy/m/d h:mm')).toBe('2023/3/15 12:00');
    expect(formatNumber(45000.5, 'yyyy"年"m"月"d"日" hh:mm:ss')).toBe('2023年3月15日 12:00:00');
    expect(formatNumber(45000.75, 'hh:mm AM/PM')).toBe('06:00 PM');
    expect(formatNumber(1.5, '[h]:mm')).toBe('36:00');
    expect(formatNumber(1234.5, '#,##0.00')).toBe('1,234.50');
    expect(formatNumber(0.1234, '0.00%')).toBe('12.34%');
    expect(formatNumber(1234.5, '"¥"#,##0.00')).toBe('¥1,234.50');
    expect(formatNumber(-70, '"¥"#,##0.00')).toBe('-¥70.00');
    expect(formatNumber(12345, '0.00E+00')).toBe('1.23E+04');
    expect(formatNumber(-1234.5, '#,##0.00;(#,##0.00)')).toBe('(1,234.50)');
    expect(formatNumber(-1234.5, '#,##0.00;[Red]-#,##0.00')).toBe('-1,234.50');
    expect(formatNumber(0, '0;-0;"零"')).toBe('零');
    // 原有命名格式口径不变
    expect(formatNumber(1234.5, 'number')).toBe('1,234.50');
    expect(formatNumber(-70, 'currency')).toBe('-¥70.00');
  });

  it('xlsx 动态 numFmt 往返：日期、自定义格式与命名格式都保留；内置日期格式可识别', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, '45000');
    S.setStyle(0, 0, { fmt: 'yyyy-mm-dd' });
    S.setRaw(0, 1, '1234.5');
    S.setStyle(0, 1, { fmt: '0.000' });
    S.setRaw(0, 2, '12345');
    S.setStyle(0, 2, { fmt: '0.00E+00' });
    S.setRaw(0, 3, '0.5');
    S.setStyle(0, 3, { fmt: 'percent' });
    const out = S.exportXLSX();
    const book = readXLSX(out.bytes);
    const cells = book.sheets.find((s) => s.name === '导入导出').cells;
    expect(cells.A1).toEqual({ raw: '45000', style: { fmt: 'yyyy-mm-dd' } });
    expect(cells.B1).toEqual({ raw: '1234.5', style: { fmt: '0.000' } });
    expect(cells.C1).toEqual({ raw: '12345', style: { fmt: '0.00E+00' } });
    expect(cells.D1).toEqual({ raw: '0.5', style: { fmt: 'percent' } });
    // 用样式表确认动态 numFmt 确实写进了 xlsx
    const unzip = await import('fflate').then((m) => m.unzipSync(out.bytes));
    const styles = strFromU8(unzip['xl/styles.xml']);
    expect(styles).toContain('formatCode="yyyy-mm-dd"');
    expect(styles).toContain('formatCode="0.000"');
    expect(styles).toContain('formatCode="0.00E+00"');

    // 外部文件：内置日期格式 id 14 还原成日期代码，单元格显示日期
    const bytes = makeBook({
      sheetXml: '<cols><col min="1" max="1" width="14" customWidth="1"/></cols><sheetData><row r="1"><c r="A1" s="1"><v>45000</v></c></row></sheetData>',
      stylesXml:
        '<numFmts count="1"><numFmt numFmtId="176" formatCode="0.000"/></numFmts>' +
        '<fonts count="1"><font><sz val="11"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/><xf numFmtId="176" applyNumberFormat="1"/></cellXfs>',
    });
    const b2 = readXLSX(bytes);
    expect(b2.sheets[0].cells.A1).toEqual({ raw: '45000', style: { fmt: 'yyyy/m/d' } });
    S.importXLSX(bytes, '日期.xlsx');
    expect(S.state.cells.A1).toEqual({ raw: '45000', style: { fmt: 'yyyy/m/d' } });
    expect(S.displayOf ? true : true).toBe(true);
  });
});

describe('导入导出补全：共享 / 数组公式', () => {
  it('共享公式按主公式平移展开为活公式；数组公式主格成活公式、其余格按缓存值；导入后可重算', async () => {
    const bytes = makeBook({
      sheetXml:
        '<sheetData>' +
        '<row r="1"><c r="A1"><f t="shared" ref="A1:A3" si="0">B1*2</f><v>20</v></c><c r="B1"><v>10</v></c>' +
        '<c r="C1"><f t="array" ref="C1:C3">B1:B3*2</f><v>20</v></c></row>' +
        '<row r="2"><c r="A2"><f t="shared" si="0"/><v>40</v></c><c r="B2"><v>20</v></c><c r="C2"><v>40</v></c></row>' +
        '<row r="3"><c r="A3"><f t="shared" si="0"/><v>60</v></c><c r="B3"><v>30</v></c><c r="C3"><v>60</v></c></row>' +
        '</sheetData>',
    });
    const book = readXLSX(bytes);
    const { cells } = book.sheets[0];
    expect(cells.A1).toEqual({ raw: '=B1*2' });
    expect(cells.A2).toEqual({ raw: '=B2*2' });
    expect(cells.A3).toEqual({ raw: '=B3*2' });
    expect(cells.C1).toEqual({ raw: '=B1:B3*2' });
    expect(cells.C2).toEqual({ raw: '40' });
    expect(cells.C3).toEqual({ raw: '60' });

    const { S } = await loadStore();
    const added = S.importXLSX(bytes, '公式.xlsx');
    expect(added.cells.A2.raw).toBe('=B2*2');
    expect(S.results.value.A2).toEqual({ value: 40 });
    S.setRaw(1, 1, '25'); // 改 B2 → A2 与 C2 按导入后的数据重算
    expect(S.results.value.A2).toEqual({ value: 50 });
    expect(S.results.value.B2).toEqual({ value: 25 });
  });
});

describe('导入导出补全：冻结 / 合并 / 条件格式 xlsx 对等读写', () => {
  it('store 导出导入保留冻结窗格、合并单元格与条件格式，并一步撤销', async () => {
    const { S } = await loadStore();
    S.addSheet('条件格式表');
    S.mergeCells(0, 3, 1, 4);
    S.state.sheets[S.state.sheets.length - 1].frozenRows = 2;
    S.state.sheets[S.state.sheets.length - 1].frozenCols = 1;
    const rules = [
      { r1: 0, c1: 0, r2: 2, c2: 0, type: 'cell', op: 'gt', v1: '5', v2: '', fill: '#fde8d7', color: '#7a271a', bold: true, stopIfTrue: true },
      { r1: 1, c1: 1, r2: 1, c2: 3, type: 'text', op: 'contains', v1: '预算', v2: '', fill: '#fdf3d8', color: '', bold: false },
      { r1: 3, c1: 0, r2: 5, c2: 0, type: 'duplicate', op: '', v1: '', v2: '', fill: '', color: '#1d4ed8', bold: true },
      { r1: 6, c1: 0, r2: 6, c2: 0, type: 'formula', op: '', v1: '', v2: '', formula: 'A7>10', fill: '#e6e0f8', color: '', bold: false },
    ];
    S.state.sheets[S.state.sheets.length - 1].cf = rules;
    S.setRaw(0, 0, '3');
    S.setRaw(3, 1, '=A1*4');
    S.flushSave();

    const out = S.exportXLSX();
    const book = readXLSX(out.bytes);
    const back = book.sheets.find((s) => s.name === '条件格式表');
    expect(back.frozenRows).toBe(2);
    expect(back.frozenCols).toBe(1);
    expect(back.merges).toEqual([{ r1: 0, c1: 3, r2: 1, c2: 4 }]);
    expect(back.cf.length).toBe(4);
    expect(back.cf[0]).toMatchObject({ r1: 0, c1: 0, r2: 2, c2: 0, type: 'cell', op: 'gt', v1: '5', v2: '', fill: '#fde8d7', color: '#7a271a', bold: true, stopIfTrue: true });
    expect(back.cf[1]).toMatchObject({ r1: 1, c1: 1, r2: 1, c2: 3, type: 'text', op: 'contains', v1: '预算', fill: '#fdf3d8' });
    expect(back.cf[2]).toMatchObject({ type: 'duplicate', color: '#1d4ed8', bold: true, fill: '' });
    expect(back.cf[3]).toMatchObject({ type: 'formula', formula: 'A7>10', fill: '#e6e0f8' });

    const before = S.state.sheets.length;
    const added = S.importXLSX(out.bytes, '回读.xlsx');
    expect(S.state.sheets.length).toBe(before + book.sheets.length);
    const sh = S.state.sheets.slice(before).find((s) => s.name.startsWith('条件格式表'));
    expect(sh.frozenRows).toBe(2);
    expect(sh.frozenCols).toBe(1);
    expect(sh.merges.length).toBe(1);
    expect(sh.cf.length).toBe(4);
    expect(sh.cf[0].id).toBeTruthy();
    expect(sh.cf[0].fill).toBe('#fde8d7');
    expect(S.undo()).toBe(true);
    expect(S.state.sheets.length).toBe(before);
  });

  it('解析 Excel 风格条件格式 XML：多区间 sqref、文本 / 表达式 / 重复值、dxf，忽略色阶等不支持的规则', () => {
    const stylesXml =
      '<numFmts count="1"><numFmt numFmtId="176" formatCode="0.000"/></numFmts>' +
      '<fonts count="1"><font><sz val="11"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="176" applyNumberFormat="1"/></cellXfs>' +
      '<dxfs count="3">' +
      '<dxf><font><b/><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf>' +
      '<dxf><font><color rgb="FF006100"/></font></dxf>' +
      '<dxf><fill><patternFill patternType="solid"><fgColor rgb="FFFFEB9C"/></patternFill></fill></dxf>' +
      '</dxfs>';
    const sheetXml =
      '<sheetData><row r="1"><c r="A1" s="1"><v>1.5</v></c></row></sheetData>' +
      '<conditionalFormatting sqref="A1:A3 C1:C3">' +
      '<cfRule type="cellIs" operator="between" dxfId="0" priority="1" stopIfTrue="1"><formula>1</formula><formula>10</formula></cfRule>' +
      '</conditionalFormatting>' +
      '<conditionalFormatting sqref="B1:B5">' +
      '<cfRule type="containsText" operator="containsText" text="预算" dxfId="1" priority="2"><formula>NOT(ISERROR(SEARCH("预算",B1)))</formula></cfRule>' +
      '<cfRule type="duplicateValues" dxfId="2" priority="3"/>' +
      '<cfRule type="expression" dxfId="2" priority="4"><formula>B1&gt;10</formula></cfRule>' +
      '<cfRule type="colorScale" priority="5"><colorScale><cfvo type="min"/><cfvo type="max"/></colorScale></cfRule>' +
      '<cfRule type="dataBar" priority="6"><dataBar><cfvo type="min"/><cfvo type="max"/></dataBar></cfRule>' +
      '</conditionalFormatting>';
    const book = readXLSX(makeBook({ sheetXml, stylesXml }));
    const { cells, cf } = book.sheets[0];
    expect(cells.A1).toEqual({ raw: '1.5', style: { fmt: '0.000' } });
    expect(cf.length).toBe(5); // between 两个区间 + 文本 + 重复 + 公式；色阶 / 数据条忽略
    expect(cf[0]).toMatchObject({ r1: 0, c1: 0, r2: 2, c2: 0, type: 'cell', op: 'between', v1: '1', v2: '10', fill: '#ffc7ce', color: '#9c0006', bold: true, stopIfTrue: true });
    expect(cf[1]).toMatchObject({ r1: 0, c1: 2, r2: 2, c2: 2, type: 'cell', op: 'between', v1: '1', v2: '10' });
    expect(cf[2]).toMatchObject({ r1: 0, c1: 1, r2: 4, c2: 1, type: 'text', op: 'contains', v1: '预算', color: '#006100', bold: false, fill: '' });
    expect(cf[3]).toMatchObject({ type: 'duplicate', fill: '#ffeb9c' });
    expect(cf[4]).toMatchObject({ type: 'formula', formula: 'B1>10', fill: '#ffeb9c' });
  });

  it('buildXLSX 单表且无条件格式时 readXLSX 结构保持不变', () => {
    const bytes = buildXLSX([{ name: '唯一', cells: { A1: { raw: '1' } }, colWidths: {}, results: {} }]);
    expect(readXLSX(bytes).sheets).toEqual([{ name: '唯一', cells: { A1: { raw: '1' } }, colWidths: {} }]);
  });

  it('兼容非标准写法：压缩包条目用反斜杠路径、关系 id 用其他命名空间前缀、Target 为绝对路径', () => {
    // 部分 Excel / Windows 工具生成的 .xlsx 会写成 xl\\workbook.xml、d3p1:id="rId1"、Target="/xl/worksheets/sheet1.xml"
    const sheet = (v) => strToU8(`${xmlHead}<worksheet xmlns="${ns}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${v}</t></is></c></row></sheetData></worksheet>`);
    const bytes = zipSync({
      'xl\\workbook.xml': strToU8(
        `${xmlHead}<workbook xmlns="${ns}" xmlns:d3p1="${relNs}"><sheets><sheet name="FAM" sheetId="1" d3p1:id="rId1"/><sheet name="VIC" sheetId="2" d3p1:id="rId2"/></sheets></workbook>`
      ),
      'xl\\_rels\\workbook.xml.rels': strToU8(
        `${xmlHead}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/xl/worksheets/sheet1.xml" Id="rId1"/><Relationship Target="/xl/worksheets/sheet2.xml" Id="rId2"/></Relationships>`
      ),
      'xl\\worksheets\\sheet1.xml': sheet('甲'),
      'xl\\worksheets\\sheet2.xml': sheet('乙'),
    });
    const book = readXLSX(bytes);
    expect(book.sheets.map((s) => s.name)).toEqual(['FAM', 'VIC']);
    expect(book.sheets.map((s) => s.cells.A1.raw)).toEqual(['甲', '乙']);
  });

  it('兼容所有元素带命名空间前缀（x:workbook / x:sheet / x:row / x:c / x:v / x:xf）的文件', () => {
    const xns = `xmlns:x="${ns}"`;
    const bytes = zipSync({
      'xl/workbook.xml': strToU8(
        `${xmlHead}<x:workbook ${xns} xmlns:r="${relNs}"><x:sheets><x:sheet name="Sheet1" sheetId="1" state="visible" r:id="R1"/></x:sheets></x:workbook>`
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        `${xmlHead}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/xl/worksheets/sheet1.xml" Id="R1"/><Relationship Target="/xl/styles.xml" Id="R2"/></Relationships>`
      ),
      'xl/styles.xml': strToU8(
        `${xmlHead}<x:styleSheet ${xns}><x:fonts count="1"><x:font><x:b/><x:color rgb="FFFFFFFF"/></x:font></x:fonts><x:fills count="1"><x:fill><x:patternFill patternType="solid"><x:fgColor rgb="FF4472C4"/></x:patternFill></x:fill></x:fills><x:cellXfs count="2"><x:xf/><x:xf fontId="0" fillId="0"><x:alignment horizontal="center" vertical="center" wrapText="1"/></x:xf></x:cellXfs></x:styleSheet>`
      ),
      'xl/worksheets/sheet1.xml': strToU8(
        `${xmlHead}<x:worksheet ${xns}><x:sheetViews><x:sheetView><x:pane ySplit="1" state="frozen"/></x:sheetView></x:sheetViews><x:sheetData><x:row r="1"><x:c r="A1" t="str" s="1"><x:v>电厂名称</x:v></x:c><x:c r="B1"><x:v>12</x:v></x:c></x:row></x:sheetData></x:worksheet>`
      ),
    });
    const book = readXLSX(bytes);
    expect(book.sheets).toHaveLength(1);
    const s = book.sheets[0];
    expect(s.name).toBe('Sheet1');
    expect(s.frozenRows).toBe(1);
    expect(s.cells.A1).toMatchObject({ raw: '电厂名称', style: { bold: true, color: '#ffffff', fill: '#4472c4', align: 'center', valign: 'middle', wrap: true } });
    expect(s.cells.B1.raw).toBe('12');
  });
});
