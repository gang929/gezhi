import { describe, it, expect, vi, afterEach } from 'vitest';
import { zipSync, strToU8, strFromU8, unzipSync } from 'fflate';
import { parseCSV, toCSV, withBOM, safeFileName, sheetNameFromFile, detectDelimiter } from '../src/core/csv.js';
import { buildXLSX, readXLSX } from '../src/core/xlsx.js';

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

describe('CSV 解析与生成', () => {
  it('parseCSV：去掉 BOM，自动识别逗号 / 分号 / 制表符分隔', () => {
    expect(parseCSV('\ufeffa,b,c\n1,2,3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
    expect(parseCSV('a;b;c\r\n1;2;3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
    expect(parseCSV('a\tb\tc\n1\t2\t3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
    // 单列没有分隔符时按逗号处理，整行就是一个字段
    expect(parseCSV('名称\n苹果\n香蕉')).toEqual([['名称'], ['苹果'], ['香蕉']]);
    expect(detectDelimiter('x;y\n1;2')).toBe(';');
    expect(detectDelimiter('"a,b";c\n1;2')).toBe(';'); // 引号里的逗号不算
    expect(parseCSV('')).toEqual([]);
    expect(parseCSV('   \n  ')).toEqual([]);
  });

  it('parseCSV：支持带引号的字段、"" 转义、字段内换行与 CRLF', () => {
    const text = '名称,备注,金额\r\n"苹,果","他说""你好""",12\r\n"多行\n备注",,34\r\n';
    expect(parseCSV(text)).toEqual([
      ['名称', '备注', '金额'],
      ['苹,果', '他说"你好"', '12'],
      ['多行\n备注', '', '34'],
    ]);
    // 指定分隔符时不再自动识别
    expect(parseCSV('a,b;c', ';')).toEqual([['a,b', 'c']]);
  });

  it('toCSV：含分隔符 / 引号 / 换行的字段加引号并转义，行列用 CRLF 连接，可被 parseCSV 读回', () => {
    const matrix = [
      ['名称', '备注', '金额'],
      ['苹,果', '他说"你好"', 12],
      ['多行\n备注', '分号;不影响', ''],
    ];
    const csv = toCSV(matrix);
    expect(csv).toBe('名称,备注,金额\r\n"苹,果","他说""你好""",12\r\n"多行\n备注",分号;不影响,');
    expect(parseCSV(csv)).toEqual(matrix.map((row) => row.map(String)));
    expect(toCSV([['a', 'b']], ';')).toBe('a;b');
  });

  it('withBOM / safeFileName / sheetNameFromFile', () => {
    expect(withBOM('a,b')).toBe('\ufeffa,b');
    expect(safeFileName('家庭预算 · 示例')).toBe('家庭预算 · 示例');
    expect(safeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe('a_b_c_d_e_f_g_h_i_j');
    expect(safeFileName('   ')).toBe('未命名');
    expect(safeFileName('...', '表格')).toBe('表格');
    expect(safeFileName('x'.repeat(120), '表格').length).toBeLessThanOrEqual(80);
    expect(sheetNameFromFile('C:\\Users\\me\\2026 预算.csv')).toBe('2026 预算');
    expect(sheetNameFromFile('报表.v2.final.xlsx')).toBe('报表.v2.final');
    expect(sheetNameFromFile('.csv')).toBe('导入的工作表');
  });
});

describe('导入导出 CSV（store）', () => {
  it('exportCSV：导出当前工作表的显示值，文件名带标题与表名，内容带 BOM', async () => {
    const { S } = await loadStore();
    S.setTitle('我的/预算');
    S.addSheet('九月');
    S.setRaw(0, 0, '项目');
    S.setRaw(0, 1, '1200');
    S.setStyle(0, 1, { fmt: 'currency' });
    S.setRaw(0, 2, '=B2*2');
    S.setRaw(0, 3, '0.988');
    S.setStyle(0, 3, { fmt: 'percent' });
    S.setRaw(1, 0, '含,逗号');
    S.setRaw(1, 1, '=1/0');
    const out = S.exportCSV();
    expect(out.filename).toBe('我的_预算-九月.csv');
    expect(out.content[0]).toBe('\ufeff');
    expect(parseCSV(out.content)).toEqual([
      ['项目', S.displayText('B1'), S.displayText('C1'), S.displayText('D1')],
      ['含,逗号', '#DIV/0!', '', ''],
    ]);
    expect(S.displayText('B1')).toContain('1,200.00');
    expect(S.displayText('D1')).toBe('98.8%');

    // 指定其他工作表导出：导出的是那张表的数据，与当前选区无关
    const first = S.state.sheets[0];
    const out1 = S.exportCSV(first.id);
    expect(out1.filename).toBe('我的_预算-工作表1.csv');
    expect(parseCSV(out1.content)[0][0]).toBe('项目');
  });

  it('exportCSV：空工作表导出空内容', async () => {
    const { S } = await loadStore();
    S.addSheet('空白');
    const out = S.exportCSV();
    expect(out.filename).toBe('家庭预算 · 示例-空白.csv');
    expect(out.content).toBe('\ufeff');
  });

  it('importCSV：新增工作表并切换、不覆盖现有数据；= 开头按公式；数字文本参与计算；可一次撤销', async () => {
    const { S } = await loadStore();
    const before = S.state.sheets.length;
    const oldCells = JSON.stringify(S.state.sheets[0].cells);
    const sheet = S.importCSV('名称,数量,单价,小计\n苹果,3,4.5,=B2*C2\n"香,蕉",2,6.25,=B3*C3\n合计,,,=SUM(D2:D3)\n', '新数据.csv');
    expect(sheet).toBeTruthy();
    expect(S.state.sheets.length).toBe(before + 1);
    expect(S.state.activeSheetId).toBe(sheet.id);
    expect(sheet.name).toBe('新数据');
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(sheet.cells).toMatchObject({
      A1: { raw: '名称' },
      B2: { raw: '3' },
      C2: { raw: '4.5' },
      D2: { raw: '=B2*C2' },
      A3: { raw: '香,蕉' },
      D3: { raw: '=B3*C3' },
      D4: { raw: '=SUM(D2:D3)' },
    });
    expect(S.results.value.D2).toEqual({ value: 13.5 });
    expect(S.results.value.D3).toEqual({ value: 12.5 });
    expect(S.results.value.D4).toEqual({ value: 26 });
    // 原有工作表数据不变
    expect(JSON.stringify(S.state.sheets[0].cells)).toBe(oldCells);
    // 一次撤销把整次导入撤回（新增的表消失、回到原来的表），重做又回来
    expect(S.undo()).toBe(true);
    expect(S.state.sheets.length).toBe(before);
    expect(S.state.activeSheetId).toBe(S.state.sheets[0].id);
    expect(S.redo()).toBe(true);
    expect(S.state.sheets.length).toBe(before + 1);
    expect(S.state.activeSheetId).toBe(sheet.id);
  });

  it('importCSV：读取前先提交草稿；重名自动加后缀；空文件 / 无内容不新增工作表', async () => {
    const { S } = await loadStore();
    S.selectCell(19, 1);
    S.startEditing(19, 1, '=1+1', false);
    const a = S.importCSV('x\n1\n', '工作表1.csv');
    expect(S.ui.editing).toBeNull(); // 草稿已提交到原表
    expect(a.name).toBe('工作表1 (2)'); // 示例里已有「工作表1」
    expect(S.state.sheets[0].cells.B20).toEqual({ raw: '=1+1' });

    const b = S.importCSV('y', '工作表1.csv');
    expect(b.name).toBe('工作表1 (3)');

    const count = S.state.sheets.length;
    expect(S.importCSV('', '空.csv')).toBeNull();
    expect(S.importCSV('\n\n', '空.csv')).toBeNull();
    expect(S.importCSV(',,\n,,', '空.csv')).toBeNull();
    expect(S.state.sheets.length).toBe(count);
    expect(S.ui.toast).toContain('没有可导入的内容');
  });

  it('importCSV：识别分号 / 制表符分隔，超出表格范围的列被截掉', async () => {
    const { S } = await loadStore();
    const semi = S.importCSV('a;b;c\n1;2;3', '分号.csv');
    expect(semi.cells.C2).toEqual({ raw: '3' });
    const tab = S.importCSV('a\tb\n1\t2', '制表符.txt');
    expect(tab.cells.B2).toEqual({ raw: '2' });

    const wide = 'c,'.repeat(S.COLS + 5) + 'x';
    const sheet = S.importCSV(wide, '超宽.csv');
    expect(Object.keys(sheet.cells).length).toBe(S.COLS);
    expect(sheet.cells.AZ1).toEqual({ raw: 'c' });
    expect(S.ui.toast).toContain('截掉');
  });
});

describe('导入导出 .xlsx', () => {
  it('buildXLSX / readXLSX：多工作表、样式、列宽、公式与缓存值往返一致', async () => {
    const { S } = await loadStore();
    S.addSheet('预算 & 明细');
    const sh = S.activeSheet();
    S.setRaw(0, 0, '项目');
    S.setStyle(0, 0, { bold: true, fill: '#e3efe8', color: '#0e5c46', align: 'center' });
    S.setRaw(0, 1, '金额 <元>');
    S.setRaw(0, 2, '=B2*2');
    S.setStyle(0, 2, { fmt: 'number', italic: true, underline: true });
    S.setRaw(1, 0, '餐饮');
    S.setRaw(1, 1, '1200');
    S.setStyle(1, 1, { fmt: 'currency' });
    S.setRaw(1, 3, '0.988');
    S.setStyle(1, 3, { fmt: 'percent' });
    S.setRaw(1, 4, '3.5');
    S.setStyle(1, 4, { fmt: 'integer' });
    S.setRaw(1, 5, '001'); // 保留文本，不转成数字
    S.setRaw(1, 6, 'line1\nline2 "q" & <x>');
    S.setRaw(1, 7, '=1/0');
    S.setStyle(1, 0, { fill: '#f2b84b' });
    if (S.setColumnWidth) S.setColumnWidth(5, 144);
    S.flushSave();

    const out = S.exportXLSX();
    expect(out.filename).toBe('家庭预算 · 示例.xlsx');
    expect(out.bytes).toBeInstanceOf(Uint8Array);
    const files = unzipSync(out.bytes);
    const sheet1Xml = strFromU8(files['xl/worksheets/sheet2.xml']); // 新加的第二张表
    expect(sheet1Xml).toContain('<f>B2*2</f><v>2400</v>'); // 公式带缓存值
    expect(sheet1Xml).toContain('<c r="F2" t="inlineStr"><is><t xml:space="preserve">001</t></is></c>'); // 带前导零的保持文本
    expect(sheet1Xml).toContain('line1\nline2 &quot;q&quot; &amp; &lt;x&gt;');

    const book = readXLSX(out.bytes);
    expect(book.sheets.map((x) => x.name)).toEqual(S.state.sheets.map((x) => x.name));
    const back = book.sheets[1];
    expect(back.cells.A1).toEqual({ raw: '项目', style: { bold: true, color: '#0e5c46', fill: '#e3efe8', align: 'center' } });
    expect(back.cells.B1).toEqual({ raw: '金额 <元>' });
    expect(back.cells.C1).toEqual({ raw: '=B2*2', style: { italic: true, underline: true, fmt: 'number' } });
    expect(back.cells.B2).toEqual({ raw: '1200', style: { fmt: 'currency' } });
    expect(back.cells.D2).toEqual({ raw: '0.988', style: { fmt: 'percent' } });
    expect(back.cells.E2).toEqual({ raw: '3.5', style: { fmt: 'integer' } });
    expect(back.cells.F2).toEqual({ raw: '001' });
    expect(back.cells.G2).toEqual({ raw: 'line1\nline2 "q" & <x>', style: { wrap: true } });
    expect(back.cells.H2).toEqual({ raw: '=1/0' });
    expect(back.cells.A2).toEqual({ raw: '餐饮', style: { fill: '#f2b84b' } });
    expect(back.cells.I2).toBeUndefined();
    expect(back.colWidths).toEqual(sh.colWidths);
  });

  it('importXLSX（store）：把工作簿所有工作表追加为新表并切到第一张；重名加后缀；一次撤销', async () => {
    const { S } = await loadStore();
    // 用当前示例工作簿导出，再导入回同一个工作簿
    const out = S.exportXLSX();
    const before = S.state.sheets.length;
    const beforeNames = S.state.sheets.map((s) => s.name);
    const added = S.importXLSX(out.bytes, '回来.xlsx');
    expect(added.name).toBe('工作表1 (2)'); // 原有表重名，自动加后缀
    expect(S.state.sheets.length).toBe(before + beforeNames.length);
    expect(S.state.activeSheetId).toBe(added.id);
    expect(S.state.sheets.slice(before).map((s) => s.name)).toEqual([...beforeNames.map((n, i) => (i === 0 ? `${n} (2)` : `${n} (2)`))]);
    // 导入后的示例表数据与计算正常
    expect(S.state.cells.D7).toMatchObject({ raw: '=SUM(D2:D6)' });
    expect(S.state.cells.A11).toMatchObject({ raw: '=IF(D7<0,"本月超支","本月有结余")' });
    expect(S.results.value.A11).toEqual({ value: '本月超支' });
    expect(S.state.colWidths).toEqual({ 0: 88, 1: 112, 2: 112, 3: 112, 4: 40, 5: 120 }); // 第 5 列示例宽度 28px 低于下限 40，导入后收拢到 40
    expect(S.undo()).toBe(true);
    expect(S.state.sheets.length).toBe(before);
    expect(S.state.activeSheetId).toBe(S.state.sheets[0].id);
  });

  it('importXLSX：非 .xlsx 数据提示失败且不改动工作簿；达到工作表上限时拒绝', async () => {
    const { S } = await loadStore();
    const count = S.state.sheets.length;
    expect(S.importXLSX(strToU8('not a zip'), 'bad.xlsx')).toBeNull();
    expect(S.ui.toast).toContain('无法读取文件');
    expect(S.state.sheets.length).toBe(count);

    // 填写到 20 张工作表后，再导入会被拒绝
    while (S.state.sheets.length < S.MAX_SHEETS) S.addSheet();
    const out = S.exportXLSX();
    const full = S.state.sheets.length;
    expect(S.importXLSX(out.bytes, '满了.xlsx')).toBeNull();
    expect(S.state.sheets.length).toBe(full);
    expect(S.ui.toast).toContain('最多 20 张工作表');
  });

  it('readXLSX：兼容 Excel 常见写法（共享字符串、共享公式展开为活公式、布尔、错误值、内置与自定义格式、隐藏工作表跳过图表页）', () => {
    const xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const workbook =
      `${xmlHead}<workbook xmlns="${ns}" xmlns:r="${relNs}"><sheets>` +
      '<sheet name="数据" sheetId="1" r:id="rId1"/><sheet name="图表" sheetId="2" r:id="rId2"/></sheets></workbook>';
    const wbRels =
      `${xmlHead}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/></Relationships>';
    const shared =
      `${xmlHead}<sst xmlns="${ns}" count="3" uniqueCount="3">` +
      '<si><t>名称</t></si><si><r><t>苹果</t></r><r><rPr><b/></rPr><t>派</t></r></si><si><t xml:space="preserve"> 两边空格 </t></si></sst>';
    const styles =
      `${xmlHead}<styleSheet xmlns="${ns}">` +
      '<numFmts count="1"><numFmt numFmtId="176" formatCode="&quot;¥&quot;#,##0.00;/&quot;¥&quot;#,##0.00"/></numFmts>' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><i/><u/><color rgb="FFB42318"/><sz val="11"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFFDF3D8"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0"/><xf numFmtId="10" fontId="0" fillId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="176" fontId="1" fillId="2" applyNumberFormat="1" applyFont="1" applyFill="1"/>' +
      '<xf numFmtId="2" fontId="0" fillId="0" applyAlignment="1"><alignment horizontal="right"/></xf>' +
      '<xf numFmtId="177" fontId="0" fillId="0" applyNumberFormat="1"/></cellXfs></styleSheet>';
    const sheet =
      `${xmlHead}<worksheet xmlns="${ns}"><cols><col min="1" max="2" width="13.857" customWidth="1"/><col min="3" max="3" width="20" hidden="0" customWidth="0"/></cols><sheetData>` +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="b"><v>1</v></c><c r="E1" t="e"><v>#N/A</v></c></row>' +
      '<row r="2"><c r="A2" s="1"><v>0.5</v></c><c r="B2" s="2"><v>1234.5</v></c><c r="C2" s="3"><v>7</v></c><c r="D2" s="4"><v>1000</v></c></row>' +
      // 共享公式：主格带公式文本，从属格按主公式平移展开成活公式
      '<row r="3"><c r="A3"><f t="shared" ref="A3:A4" si="0">B1*2</f><v>20</v></c><c r="B3"><f>SUM(A1:A2)</f><v>3</v></c></row>' +
      '<row r="4"><c r="A4"><f t="shared" si="0"/><v>30</v></c></row>' +
      '</sheetData></worksheet>';
    const bytes = zipSync({
      'xl/workbook.xml': strToU8(workbook),
      'xl/_rels/workbook.xml.rels': strToU8(wbRels),
      'xl/sharedStrings.xml': strToU8(shared),
      'xl/styles.xml': strToU8(styles),
      'xl/worksheets/sheet1.xml': strToU8(sheet),
    });
    const book = readXLSX(bytes);
    expect(book.sheets.length).toBe(1); // 图表页没有工作表 XML，跳过
    const { cells, colWidths } = book.sheets[0];
    expect(cells.A1).toEqual({ raw: '名称' });
    expect(cells.B1).toEqual({ raw: '苹果派' }); // 富文本拼接
    expect(cells.C1).toEqual({ raw: ' 两边空格 ' });
    expect(cells.D1).toEqual({ raw: 'TRUE' });
    expect(cells.E1).toEqual({ raw: '=#N/A' }); // 错误值用公式字面量保留错误显示
    expect(cells.A2).toEqual({ raw: '0.5', style: { fmt: 'percent' } }); // 内置 10 = 0.00%
    expect(cells.B2).toEqual({ raw: '1234.5', style: { fmt: 'currency', bold: true, italic: true, underline: true, color: '#b42318', fill: '#fdf3d8' } });
    expect(cells.C2).toEqual({ raw: '7', style: { fmt: 'number', align: 'right' } }); // 内置 2 = 0.00
    expect(cells.D2).toEqual({ raw: '1000' }); // 无法识别的自定义格式按常规处理
    expect(cells.A3).toEqual({ raw: '=B1*2' });
    expect(cells.A4).toEqual({ raw: '=B2*2' });
    expect(cells.B3).toEqual({ raw: '=SUM(A1:A2)' });
    // 合并的列范围还原成像素：13.857 → 102；customWidth="0" 的列忽略
    expect(colWidths).toEqual({ 0: 102, 1: 102 });
  });

  it('buildXLSX：没有工作表时抛错；单表导出也能被 readXLSX 读回', () => {
    expect(() => buildXLSX([])).toThrow();
    const bytes = buildXLSX([{ name: '唯一', cells: { A1: { raw: '1' }, B1: { raw: '=A1+1' } }, colWidths: {}, results: { B1: { value: 2 } } }]);
    const book = readXLSX(bytes);
    expect(book.sheets).toEqual([{ name: '唯一', cells: { A1: { raw: '1' }, B1: { raw: '=A1+1' } }, colWidths: {} }]);
  });
});
