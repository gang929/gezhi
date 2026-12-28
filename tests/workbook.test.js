import { describe, it, expect, vi, afterEach } from 'vitest';

const KEY = 'gezhi.workbook.v2';
const LEGACY_KEY = 'gezhi.workbook.v1';

// 内存版 localStorage，模拟浏览器存储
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

// 每个用例都重新加载一份干净的 store 模块（相当于刷新一次页面）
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

describe('启动：示例工作簿与本地存档', () => {
  it('第一次打开时载入示例预算表并立即落盘', async () => {
    const { S, storage } = await loadStore();
    expect(S.state.title).toBe('家庭预算 · 示例');
    expect(S.state.colWidths).toEqual({ 0: 88, 1: 112, 2: 112, 3: 112, 4: 28, 5: 120 });
    expect(S.results.value.B7).toEqual({ value: 5828 });
    expect(S.results.value.C7).toEqual({ value: 5758 });
    expect(S.results.value.D7).toEqual({ value: -70 });
    expect(S.results.value.D6).toEqual({ value: 120 });
    expect(S.results.value.A11).toEqual({ value: '本月超支' });
    expect(S.results.value.F4).toEqual({ value: 5 });
    expect(S.ui.savedAt).toBeGreaterThan(0);
    expect(S.ui.saveError).toBe(false);
    const payload = JSON.parse(storage.getItem(KEY));
    expect(payload.version).toBe(2);
    expect(payload.title).toBe('家庭预算 · 示例');
    expect(payload.sheets).toHaveLength(1);
    expect(payload.sheets[0].name).toBe('工作表1');
    expect(payload.activeSheetId).toBe(payload.sheets[0].id);
    expect(payload.sheets[0].cells.B2).toEqual({ raw: '3200', style: { fmt: 'currency' } });
    // 新的 v2 存档不再写旧键
    expect(storage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('修改数据后合计、差额与结论自动重算，结论会随数据翻转', async () => {
    const { S } = await loadStore();
    // 把娱乐的实际支出从 520 改成 1500
    S.setRaw(5, 2, '1500');
    expect(S.results.value.D6).toEqual({ value: 1100 });
    expect(S.results.value.C7).toEqual({ value: 6738 });
    expect(S.results.value.D7).toEqual({ value: 910 });
    expect(S.results.value.A11).toEqual({ value: '本月有结余' });
    // 公式结果也随数字格式变化
    expect(S.displayText('D6')).toBe('¥1,100.00');
    expect(S.displayText('B7')).toBe('¥5,828.00');
  });

  it('刷新后从 localStorage 恢复内容、标题与列宽', async () => {
    const first = await loadStore();
    first.S.setRaw(0, 6, '备注'); // G1
    first.S.setTitle('2026 家庭预算');
    first.S.setColumnWidth(6, 160);
    expect(first.S.flushSave()).toBe(true);
    const saved = first.storage.getItem(KEY);

    const second = await loadStore({ [KEY]: saved });
    expect(second.S.state.title).toBe('2026 家庭预算');
    expect(second.S.state.cells.G1).toEqual({ raw: '备注' });
    expect(second.S.colWidthAt(6)).toBe(160);
    expect(second.S.results.value.D7).toEqual({ value: -70 });
    // 刷新后选区回到 A1，历史记录清空
    expect(second.S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(second.S.history.canUndo).toBe(false);
  });

  it('存档损坏时回到示例，不会白屏', async () => {
    const { S, storage } = await loadStore({ [KEY]: '{这不是 JSON' });
    expect(S.state.title).toBe('家庭预算 · 示例');
    expect(S.results.value.B7).toEqual({ value: 5828 });
    expect(JSON.parse(storage.getItem(KEY)).title).toBe('家庭预算 · 示例');
  });

  it('没有可用存储时照样能打开，只是标记保存失败', async () => {
    vi.resetModules();
    delete globalThis.localStorage;
    const S = await import('../src/stores/workbook.js');
    expect(S.state.title).toBe('家庭预算 · 示例');
    expect(S.flushSave()).toBe(false);
    expect(S.ui.saveError).toBe(true);
  });

  it('载入存档时清洗非法数据', async () => {
    const dirty = {
      version: 2,
      title: '  我的表  ',
      activeSheetId: 'not-exist',
      sheets: [
        {
          id: 's1',
          name: '  数据  ',
          cells: {
            A1: { raw: 'ok' },
            B2: { raw: 123 },
            C3: { raw: '', style: { bold: true } },
            D4: { raw: '', style: { color: 'red' } },
            E5: { raw: 'x', style: { color: '#112233', align: 'justify', fmt: 'weird', italic: 'yes', underline: true } },
            bad: { raw: 'x' },
            Z99999: { raw: 'x' },
            F6: { raw: 'y', style: 'oops' },
          },
          colWidths: { 0: 120, 1: 5, 2: 'abc', 3: 96, 4: 9999 },
        },
        'oops',
        { name: '数据', cells: { A1: { raw: '第二张同名表' } } },
        { id: 's1', name: '', cells: { B1: { raw: '重复 id 与空名' } } },
      ],
    };
    const { S } = await loadStore({ [KEY]: JSON.stringify(dirty) });
    expect(S.state.title).toBe('我的表');
    expect(S.state.sheets).toHaveLength(3);
    expect(S.state.sheets[0].name).toBe('数据');
    expect(S.state.sheets[1].name).toBe('数据 (2)'); // 重名自动加后缀
    expect(S.state.sheets[2].name).toBe('工作表3'); // 空名补默认名
    expect(S.state.sheets[2].id).not.toBe('s1'); // 重复 id 换新
    expect(S.state.activeSheetId).toBe('s1'); // activeSheetId 无效时回退第一张
    expect(Object.keys(S.state.cells).sort()).toEqual(['A1', 'B2', 'C3', 'E5', 'F6']);
    expect(S.state.cells.B2).toEqual({ raw: '123' });
    expect(S.state.cells.C3).toEqual({ raw: '', style: { bold: true } });
    expect(S.state.cells.E5).toEqual({ raw: 'x', style: { underline: true, color: '#112233' } });
    expect(S.state.cells.F6).toEqual({ raw: 'y' });
    expect(S.state.colWidths).toEqual({ 0: 120, 1: 40, 4: 480 });
    expect(S.results.value.B2).toEqual({ value: 123 });
  });

  it('读取旧的 v1 单表存档并迁移成 v2，旧键原样保留', async () => {
    const v1 = {
      version: 1,
      title: '旧存档',
      cells: { A1: { raw: '10' }, B1: { raw: '=A1*2' } },
      colWidths: { 0: 140 },
      updatedAt: 1700000000000,
    };
    const { S, storage } = await loadStore({ [LEGACY_KEY]: JSON.stringify(v1) });
    expect(S.state.title).toBe('旧存档');
    expect(S.state.sheets).toHaveLength(1);
    expect(S.state.sheets[0].name).toBe('工作表1');
    expect(S.state.cells.A1).toEqual({ raw: '10' });
    expect(S.results.value.B1).toEqual({ value: 20 });
    expect(S.colWidthAt(0)).toBe(140);
    // 迁移结果立刻写成 v2；旧键内容保持不动
    const v2 = JSON.parse(storage.getItem(KEY));
    expect(v2.version).toBe(2);
    expect(v2.sheets[0].cells.B1).toEqual({ raw: '=A1*2' });
    expect(storage.getItem(LEGACY_KEY)).toBe(JSON.stringify(v1));
  });

  it('v2 存档损坏时回到示例，不会去读 v1 也不会白屏', async () => {
    const { S } = await loadStore({ [KEY]: '{坏', [LEGACY_KEY]: JSON.stringify({ cells: { A1: { raw: '旧数据' } } }) });
    expect(S.state.title).toBe('家庭预算 · 示例');
    expect(S.state.cells.A1.raw).toBe('项目');
  });
});

describe('多工作表：新增、切换、重命名、删除', () => {
  it('新增工作表自动命名并切换过去，各表数据互不影响', async () => {
    const { S } = await loadStore();
    const first = S.state.sheets[0];
    expect(S.addSheet().name).toBe('工作表2');
    expect(S.addSheet().name).toBe('工作表3');
    expect(S.state.sheets).toHaveLength(3);
    const third = S.activeSheet();
    expect(third.name).toBe('工作表3');
    expect(S.state.cells).toEqual({});
    S.setRaw(0, 0, '第三张表');
    expect(S.state.cells.A1).toEqual({ raw: '第三张表' });

    // 切回第一张：数据与选区都回到各自的状态
    S.selectCell(5, 5);
    S.setActiveSheet(first.id);
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(S.state.cells.A1.raw).toBe('项目');
    expect(S.results.value.B7).toEqual({ value: 5828 });
    S.setActiveSheet(third.id);
    expect(S.state.cells.A1).toEqual({ raw: '第三张表' });
    expect(S.results.value.A1).toEqual({ value: '第三张表' });
  });

  it('工作表名去重（不区分大小写）、去空格并截断到 31 个字符', async () => {
    const { S } = await loadStore();
    expect(S.addSheet('预算').name).toBe('预算');
    expect(S.addSheet('预算').name).toBe('预算 (2)');
    expect(S.addSheet('  预算  ').name).toBe('预算 (3)');
    expect(S.addSheet('Q1').name).toBe('Q1');
    expect(S.addSheet('q1').name).toBe('q1 (2)');
    const long = '一二三四五六七八九十'.repeat(4); // 40 个字符
    const s = S.addSheet(long);
    expect(s.name).toHaveLength(31);
    expect(S.addSheet().name).toBe('工作表2');
  });

  it('切换工作表：提交当前草稿，未知 id 忽略', async () => {
    const { S } = await loadStore();
    const first = S.state.sheets[0];
    const second = S.addSheet('第二张');
    S.startEditing(0, 0, '草稿值', false);
    expect(S.setActiveSheet(first.id)).toBe(true);
    // 草稿提交在原来的第二张表上，切过去的第一张表不受影响
    expect(second.cells.A1).toEqual({ raw: '草稿值' });
    expect(S.state.cells.A1.raw).toBe('项目');
    expect(S.ui.editing).toBeNull();
    expect(S.setActiveSheet('nope')).toBe(false);
    expect(S.setActiveSheet(second.id)).toBe(true);
  });

  it('重命名：去空格提交，空名、重名、未变化都返回 false', async () => {
    const { S } = await loadStore();
    const first = S.state.sheets[0];
    const second = S.addSheet('第二张');
    expect(S.renameSheet(second.id, '  预算表  ')).toBe(true);
    expect(second.name).toBe('预算表');
    expect(S.renameSheet(second.id, '   ')).toBe(false);
    expect(S.renameSheet(second.id, '预算表')).toBe(false);
    expect(S.renameSheet(first.id, '预算表')).toBe(false);
    expect(S.renameSheet(first.id, '工作表1')).toBe(false);
    expect(S.renameSheet('nope', 'x')).toBe(false);
    const long = '甲'.repeat(40);
    expect(S.renameSheet(second.id, long)).toBe(true);
    expect(second.name).toHaveLength(31);
    expect(S.renameSheet(first.id, '家庭预算')).toBe(true);
    expect(first.name).toBe('家庭预算');
  });

  it('删除工作表：至少保留一张；删当前表切到相邻表；可撤销', async () => {
    const { S } = await loadStore();
    const first = S.state.sheets[0];
    expect(S.deleteSheet(first.id)).toBe(false);
    expect(S.state.sheets).toHaveLength(1);

    const second = S.addSheet('第二张');
    const third = S.addSheet('第三张');
    S.setRaw(0, 0, '第三张的数据');
    // 删当前（第三张）→ 切到左边的第二张
    expect(S.deleteSheet(third.id)).toBe(true);
    expect(S.state.sheets.map((s) => s.name)).toEqual(['工作表1', '第二张']);
    expect(S.state.activeSheetId).toBe(second.id);
    expect(S.state.cells).toEqual({});
    // 撤销恢复第三张及其数据
    S.undo();
    expect(S.state.sheets.map((s) => s.name)).toEqual(['工作表1', '第二张', '第三张']);
    expect(S.state.activeSheetId).toBe(third.id);
    expect(S.state.cells.A1).toEqual({ raw: '第三张的数据' });
    // 删非当前表：当前表不变
    S.setActiveSheet(first.id);
    expect(S.deleteSheet(second.id)).toBe(true);
    expect(S.state.activeSheetId).toBe(first.id);
    expect(S.state.sheets.map((s) => s.name)).toEqual(['工作表1', '第三张']);
  });

  it('撤销历史跨工作表共享：在别的表上撤销会切回那张表，重做再切回来', async () => {
    const { S } = await loadStore();
    const first = S.state.sheets[0];
    const second = S.addSheet('第二张');
    S.setRaw(0, 0, '表二内容');
    S.setActiveSheet(first.id);
    S.setRaw(1, 1, '9999'); // 改 B2
    const editedFirst = first.id;
    S.setActiveSheet(second.id);
    expect(S.state.activeSheetId).toBe(second.id);
    S.undo();
    expect(S.state.activeSheetId).toBe(editedFirst);
    expect(S.state.cells.B2.raw).toBe('3200');
    S.redo();
    expect(S.state.activeSheetId).toBe(second.id);
    expect(S.state.cells.A1).toEqual({ raw: '表二内容' });
  });

  it('新增的撤销、重做与 v2 存档往返：所有工作表与当前表都保留', async () => {
    const first = await loadStore();
    const s1 = first.S.state.sheets[0].id;
    first.S.addSheet('预算');
    first.S.addSheet('明细');
    first.S.setRaw(0, 0, '明细第一格');
    first.S.setColumnWidth(0, 150);
    first.S.setTitle('多表工作簿');
    first.S.addSheet('第四张');
    first.S.undo(); // 撤销新增第四张
    expect(first.S.state.sheets.map((s) => s.name)).toEqual(['工作表1', '预算', '明细']);
    first.S.flushSave();
    const saved = first.storage.getItem(KEY);
    const second = await loadStore({ [KEY]: saved });
    expect(second.S.state.title).toBe('多表工作簿');
    expect(second.S.state.sheets.map((s) => s.name)).toEqual(['工作表1', '预算', '明细']);
    expect(second.S.state.activeSheetId).toBe(second.S.state.sheets[2].id);
    expect(second.S.state.cells.A1).toEqual({ raw: '明细第一格' });
    expect(second.S.colWidthAt(0)).toBe(150);
    second.S.setActiveSheet(s1);
    expect(second.S.state.cells.B2).toEqual({ raw: '3200', style: { fmt: 'currency' } });
  });

  it('最多 20 张工作表，超出时拒绝并提示', async () => {
    const { S } = await loadStore();
    for (let i = 2; i <= 20; i++) expect(S.addSheet()).not.toBeNull();
    expect(S.state.sheets).toHaveLength(20);
    expect(S.addSheet('超出的')).toBeNull();
    expect(S.state.sheets).toHaveLength(20);
    expect(S.ui.toast).toContain('20');
  });
});

describe('写入与编辑', () => {
  it('setRaw 写入、修改、清空', async () => {
    const { S } = await loadStore();
    expect(S.setRaw(20, 0, '你好')).toBe(true);
    expect(S.state.cells.A21).toEqual({ raw: '你好' });
    expect(S.results.value.A21).toEqual({ value: '你好' });
    // 写入相同内容不算一次修改
    expect(S.setRaw(20, 0, '你好')).toBe(false);
    // 清空没有样式的单元格：整格删除
    S.setRaw(20, 0, '');
    expect(S.state.cells.A21).toBeUndefined();
    // 清空有样式的单元格：保留样式（A7 合计是加粗的）
    S.setRaw(6, 0, '');
    expect(S.state.cells.A7).toEqual({ raw: '', style: { bold: true } });
    // 没有样式的单元格清空后整格删除
    S.setRaw(1, 0, '');
    expect(S.state.cells.A2).toBeUndefined();
  });

  it('行内编辑：startEditing → setDraft → commitEditing 按方向移动选区', async () => {
    const { S } = await loadStore();
    S.selectCell(20, 1);
    S.startEditing(undefined, undefined, 'abc', true);
    expect(S.ui.editing).toEqual({ r: 20, c: 1, draft: 'abc', focus: true });
    expect(S.ui.anchor).toEqual({ r: 20, c: 1 });
    S.setDraft('abcd');
    expect(S.ui.editing.draft).toBe('abcd');
    S.commitEditing(1); // 回车向下
    expect(S.ui.editing).toBeNull();
    expect(S.state.cells.B21).toEqual({ raw: 'abcd' });
    expect(S.ui.anchor).toEqual({ r: 21, c: 1 });
  });

  it('startEditing 不传草稿时取当前原文；cancelEditing 不写入', async () => {
    const { S } = await loadStore();
    S.selectCell(1, 0); // A2 = 房租
    S.startEditing();
    expect(S.ui.editing.draft).toBe('房租');
    expect(S.ui.editing.focus).toBe(false);
    S.setDraft('改掉');
    S.cancelEditing();
    expect(S.ui.editing).toBeNull();
    expect(S.state.cells.A2).toEqual({ raw: '房租' });
  });

  it('超出表格范围的写入被忽略', async () => {
    const { S } = await loadStore();
    expect(S.setRaw(-1, 0, 'x')).toBe(false);
    expect(S.setRaw(0, 52, 'x')).toBe(false);
    expect(S.setRaw(2000, 0, 'x')).toBe(false);
  });
});

describe('选区', () => {
  it('selectCell 把坐标限制在表格内', async () => {
    const { S } = await loadStore();
    S.selectCell(-5, 9999);
    expect(S.ui.anchor).toEqual({ r: 0, c: 51 });
    expect(S.activeKey.value).toBe('AZ1');
    S.selectCell(3, 2);
    expect(S.activeKey.value).toBe('C4');
    expect(S.activeCell.value).toEqual({ raw: '260', style: { fmt: 'currency' } });
    S.selectCell(3, 0);
    expect(S.activeKey.value).toBe('A4');
    expect(S.activeCell.value).toEqual({ raw: '交通' });
  });

  it('方向键移动与 Shift 扩展选区', async () => {
    const { S } = await loadStore();
    S.selectCell(1, 1); // B2
    S.moveSelection(1, 0);
    expect(S.ui.anchor).toEqual({ r: 2, c: 1 });
    S.moveSelection(2, 0, true); // Shift+下
    expect(S.ui.focus).toEqual({ r: 4, c: 1 });
    expect(S.selBounds.value).toEqual({ r1: 2, r2: 4, c1: 1, c2: 1 });
    // 不按 Shift 时收拢为单格，从活动单元格继续移动
    S.moveSelection(1, 0);
    expect(S.ui.anchor).toEqual({ r: 3, c: 1 });
    expect(S.ui.focus).toEqual({ r: 3, c: 1 });
    S.moveSelection(-1, 0, true); // Shift+上：选区跑到活动单元格上方
    expect(S.selBounds.value).toEqual({ r1: 2, r2: 3, c1: 1, c2: 1 });
  });

  it('selectAll 覆盖整张表；区域选区上按 Tab/Enter 会先收拢为单格再移动', async () => {
    const { S } = await loadStore();
    S.selectAll();
    expect(S.selBounds.value).toEqual({ r1: 0, r2: 1999, c1: 0, c2: 51 });
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    // 选中 B2:C3（活动单元格 B2），按 Tab 向右
    S.selectCell(1, 1);
    S.ui.focus.r = 2;
    S.ui.focus.c = 2;
    S.moveSelection(0, 1);
    expect(S.ui.anchor).toEqual({ r: 1, c: 2 });
    expect(S.ui.focus).toEqual({ r: 1, c: 2 });
    expect(S.selBounds.value).toEqual({ r1: 1, r2: 1, c1: 2, c2: 2 });
    // Shift+Tab 向左
    S.moveSelection(0, -1);
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 });
    // 边界处不会越界
    S.selectCell(0, 0);
    S.moveSelection(0, -1);
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
  });
});

describe('选区统计 selStats', () => {
  it('数值区域：计数、数值个数、求和、平均值', async () => {
    const { S } = await loadStore();
    S.selectCell(1, 1); // B2
    S.ui.focus.r = 5; // B6
    expect(S.selStats.value).toEqual({ count: 5, numeric: 5, sum: 5828, avg: 1165.6 });
  });

  it('混合区域与纯文本区域', async () => {
    const { S } = await loadStore();
    S.selectCell(0, 0);
    S.ui.focus.r = 1;
    S.ui.focus.c = 1; // A1:B2
    expect(S.selStats.value).toEqual({ count: 4, numeric: 1, sum: 3200, avg: 3200 });
    S.selectCell(0, 0);
    S.ui.focus.c = 1; // A1:B1 表头
    expect(S.selStats.value).toEqual({ count: 2, numeric: 0, sum: 0, avg: null });
  });

  it('错误值计数但不参与求和，已清空内容的单元格不计', async () => {
    const { S } = await loadStore();
    S.setRaw(30, 0, '=1/0');
    S.setRaw(31, 0, '12');
    S.setRaw(32, 0, '13');
    S.setRaw(31, 0, ''); // 清掉中间的 12
    S.selectCell(30, 0);
    S.ui.focus.r = 32;
    expect(S.selStats.value).toEqual({ count: 2, numeric: 1, sum: 13, avg: 13 });
  });

  it('求和带公式的列：显示值参与统计', async () => {
    const { S } = await loadStore();
    S.selectCell(1, 3); // D2
    S.ui.focus.r = 6; // D7
    // 0 + (-150) + (-40) + 0 + 120 + (-70) = -140
    expect(S.selStats.value).toEqual({ count: 6, numeric: 6, sum: -140, avg: -140 / 6 });
  });
});

describe('撤销与重做', () => {
  it('写入可以撤销和重做，新的修改会清空重做栈', async () => {
    const { S } = await loadStore();
    expect(S.history.canUndo).toBe(false);
    S.setRaw(20, 0, '第一次');
    S.setRaw(20, 1, '第二次');
    expect(S.results.value.A21).toEqual({ value: '第一次' });
    expect(S.history.canUndo).toBe(true);

    expect(S.undo()).toBe(true);
    expect(S.state.cells.B21).toBeUndefined();
    expect(S.state.cells.A21).toEqual({ raw: '第一次' });
    expect(S.history.canRedo).toBe(true);

    expect(S.undo()).toBe(true);
    expect(S.state.cells.A21).toBeUndefined();
    expect(S.undo()).toBe(false); // 已经到头

    expect(S.redo()).toBe(true);
    expect(S.state.cells.A21).toEqual({ raw: '第一次' });
    S.setRaw(20, 2, '新分支');
    expect(S.history.canRedo).toBe(false); // 新修改清空重做栈
    expect(S.redo()).toBe(false);
  });

  it('撤销编辑时先丢弃正在进行的草稿', async () => {
    const { S } = await loadStore();
    S.setRaw(20, 0, 'A');
    S.selectCell(20, 0);
    S.startEditing(20, 0, '草稿', true);
    S.undo();
    expect(S.ui.editing).toBeNull();
    expect(S.state.cells.A21).toBeUndefined();
  });

  it('撤销栈最多保留 100 步', async () => {
    const { S } = await loadStore();
    for (let i = 0; i < 105; i++) S.setRaw(50, 0, 'v' + i);
    let n = 0;
    while (S.undo()) n++;
    expect(n).toBe(100);
    expect(S.state.cells.A51).toEqual({ raw: 'v4' });
    expect(S.history.canUndo).toBe(false);
  });

  it('撤销列宽、样式、标题的修改', async () => {
    const { S } = await loadStore();
    expect(S.colWidthAt(6)).toBe(96);
    S.setColumnWidth(6, 150);
    S.setTitle('新标题');
    S.selectCell(1, 0);
    S.toggleStyleOnSelection('bold');
    expect(S.state.cells.A2).toEqual({ raw: '房租', style: { bold: true } });
    S.undo();
    expect(S.state.cells.A2).toEqual({ raw: '房租' });
    S.undo();
    expect(S.state.title).toBe('家庭预算 · 示例');
    S.undo();
    expect(S.colWidthAt(6)).toBe(96);
  });
});

describe('剪贴板：复制、剪切、粘贴与公式平移', () => {
  it('复制单格公式并粘贴到别处，相对引用按偏移平移，样式一并带过去', async () => {
    const { S } = await loadStore();
    S.selectCell(1, 3); // D2 = C2-B2
    S.copySelection(false);
    expect(S.ui.clipboardActive).toBe(true);
    expect(S.ui.toast).toContain('已复制 1×1');
    expect(S.clip.data.r1).toBe(1);
    expect(S.clip.data.c1).toBe(3);

    // 粘贴到 D9，并先选中多格 D9:D11 → 单格复制会填满整个选区
    S.selectCell(8, 3);
    S.ui.focus.r = 10;
    S.pasteInternal(8, 3);
    expect(S.state.cells.D9.raw).toBe('=C9-B9');
    expect(S.state.cells.D10.raw).toBe('=C10-B10');
    expect(S.state.cells.D11.raw).toBe('=C11-B11');
    expect(S.state.cells.D9.style).toEqual({ fmt: 'currency' });
    expect(S.results.value.D9).toEqual({ value: 0 });
    expect(S.displayText('D9')).toBe('¥0.00');
  });

  it('复制多格区域按原大小粘贴，内容与样式完整', async () => {
    const { S } = await loadStore();
    S.selectCell(0, 0);
    S.ui.focus.r = 1;
    S.ui.focus.c = 1; // A1:B2
    S.copySelection(false);
    expect(S.ui.toast).toContain('已复制 2×2');
    expect(S.clip.data.cells[0][0]).toEqual({ raw: '项目', style: { bold: true, fill: '#e3efe8', color: '#0e5c46', align: 'center' } });

    S.pasteInternal(14, 0); // A15
    expect(S.state.cells.A15.raw).toBe('项目');
    expect(S.state.cells.B15.raw).toBe('预算 (¥)');
    expect(S.state.cells.A16.raw).toBe('房租');
    expect(S.state.cells.B16).toEqual({ raw: '3200', style: { fmt: 'currency' } });
    expect(S.results.value.B16).toEqual({ value: 3200 });
    // 原位置不受影响
    expect(S.state.cells.A1.raw).toBe('项目');
  });

  it('剪切：复制后清空原位置，粘贴到新位置', async () => {
    const { S } = await loadStore();
    S.selectCell(1, 0); // A2 = 房租
    S.copySelection(true);
    expect(S.ui.toast).toContain('已剪切 1×1');
    expect(S.state.cells.A2).toBeUndefined();
    S.pasteInternal(11, 2); // C12
    expect(S.state.cells.C12).toEqual({ raw: '房租' });
    // 剪切和粘贴各是一步操作：第一次撤销撤掉粘贴，第二次撤销恢复被剪走的内容
    S.undo();
    expect(S.state.cells.C12).toBeUndefined();
    expect(S.state.cells.A2).toBeUndefined();
    S.undo();
    expect(S.state.cells.A2).toEqual({ raw: '房租' });
    expect(S.state.cells.C12).toBeUndefined();
  });

  it('外部文本粘贴：制表符与换行拆成行列', async () => {
    const { S } = await loadStore();
    S.pasteExternalText(29, 0, 'a\tb\n1\t2');
    expect(S.state.cells.A30).toEqual({ raw: 'a' });
    expect(S.state.cells.B30).toEqual({ raw: 'b' });
    expect(S.state.cells.A31).toEqual({ raw: '1' });
    expect(S.state.cells.B31).toEqual({ raw: '2' });
    expect(S.results.value.A31).toEqual({ value: 1 });

    // 单个值粘贴到多格选区 → 填满选区
    S.selectCell(19, 2); // C20
    S.ui.focus.r = 21; // C22
    S.pasteExternalText(19, 2, '5');
    expect([S.state.cells.C20, S.state.cells.C21, S.state.cells.C22]).toEqual([{ raw: '5' }, { raw: '5' }, { raw: '5' }]);
  });

  it('粘贴会覆盖目标单元格的旧样式；没有剪贴板内容时什么也不做', async () => {
    const { S } = await loadStore();
    expect(S.pasteInternal(0, 0)).toBe(false);
    S.pasteExternalText(0, 0, '新表头');
    expect(S.state.cells.A1).toEqual({ raw: '新表头' });
    S.pasteInternal(0, 0); // 仍无内部剪贴板
    expect(S.state.cells.A1).toEqual({ raw: '新表头' });
  });
});

describe('样式、清除与列宽、标题', () => {
  it('加粗开关：选区全部有则去掉，否则全部加上', async () => {
    const { S } = await loadStore();
    S.selectCell(1, 0); // A2
    S.toggleStyleOnSelection('bold');
    expect(S.state.cells.A2.style).toEqual({ bold: true });
    S.toggleStyleOnSelection('bold');
    expect(S.state.cells.A2).toEqual({ raw: '房租' });

    S.selectCell(1, 0);
    S.ui.focus.r = 2; // A2:A3
    S.toggleStyleOnSelection('italic');
    expect(S.state.cells.A2.style).toEqual({ italic: true });
    expect(S.state.cells.A3.style).toEqual({ italic: true });
    S.selectCell(1, 0);
    S.toggleStyleOnSelection('bold'); // 只对 A2 加粗 → A2 同时有 italic 和 bold
    expect(S.state.cells.A2.style).toEqual({ italic: true, bold: true });
    S.selectCell(1, 0);
    S.ui.focus.r = 2;
    S.toggleStyleOnSelection('bold'); // A2 有、A3 没有 → 都给加上
    expect(S.state.cells.A3.style).toEqual({ italic: true, bold: true });
  });

  it('数字格式、颜色、对齐只写到有内容的单元格', async () => {
    const { S } = await loadStore();
    S.selectCell(0, 0);
    S.ui.focus.r = 1;
    S.ui.focus.c = 1; // A1:B2
    S.applyStyleToSelection({ fmt: 'percent' });
    expect(S.state.cells.A1.style.fmt).toBe('percent');
    expect(S.state.cells.B2.style).toEqual({ fmt: 'percent' });
    S.applyStyleToSelection({ fmt: null });
    expect(S.state.cells.B2).toEqual({ raw: '3200' }); // 样式全部去掉后不再留空壳
    expect(S.state.cells.A1.style).toEqual({ bold: true, fill: '#e3efe8', color: '#0e5c46', align: 'center' });

    // 全选后加下划线：只给已有内容的单元格加，不会凭空造出空白单元格
    S.selectAll();
    const before = Object.keys(S.state.cells).length;
    S.toggleStyleOnSelection('underline');
    expect(S.state.cells.A1.style.underline).toBe(true);
    expect(S.state.cells.AZ2000).toBeUndefined();
    expect(Object.keys(S.state.cells).length).toBe(before);
  });

  it('setStyle 过滤非法样式值', async () => {
    const { S } = await loadStore();
    S.setStyle(9, 0, { fill: '#f2b84b', color: 'red', align: 'center', fmt: 'bogus', bold: true }); // A10 有文字
    expect(S.state.cells.A10.style).toEqual({ bold: true, fill: '#f2b84b', align: 'center' });
    // 空单元格不收样式
    S.setStyle(50, 10, { fill: '#f2b84b' });
    expect(S.state.cells.K51).toBeUndefined();
  });

  it('清除格式与清除内容各管各的', async () => {
    const { S } = await loadStore();
    S.selectCell(1, 1);
    S.ui.focus.c = 2; // B2:C2
    S.clearSelectionFormatting();
    expect(S.state.cells.B2).toEqual({ raw: '3200' });
    expect(S.state.cells.C2).toEqual({ raw: '3200' });
    expect(S.state.cells.B2.style).toBeUndefined();

    S.toggleStyleOnSelection('bold');
    expect(S.state.cells.B2.style).toEqual({ bold: true });
    S.selectCell(1, 0);
    S.ui.focus.c = 1; // A2:B2
    S.clearSelectionContent();
    expect(S.state.cells.A2).toBeUndefined(); // 没有样式 → 整格删除
    expect(S.state.cells.B2).toEqual({ raw: '', style: { bold: true } }); // 有样式 → 留壳
    expect(S.selStats.value.count).toBe(0);
  });

  it('调整列宽：限制范围、默认宽度不记录、可撤销', async () => {
    const { S } = await loadStore();
    S.setColumnWidth(6, 150);
    expect(S.colWidthAt(6)).toBe(150);
    S.setColumnWidth(6, 160.4);
    expect(S.colWidthAt(6)).toBe(160);
    S.setColumnWidth(6, 5);
    expect(S.colWidthAt(6)).toBe(40);
    S.setColumnWidth(6, 9999);
    expect(S.colWidthAt(6)).toBe(480);
    S.setColumnWidth(6, 96);
    expect(6 in S.state.colWidths).toBe(false);
    expect(S.colWidthAt(6)).toBe(96);
    expect(S.setColumnWidth(52, 100)).toBe(false);
    S.undo();
    expect(S.colWidthAt(6)).toBe(480);
  });

  it('列宽拖拽：拖动中只预览，松手后合并为一条撤销记录', async () => {
    const { S } = await loadStore();
    const startW = S.colWidthAt(6);
    // 拖动中每一帧只预览：宽度跟着变，但不记历史
    S.previewColumnWidth(6, 100);
    S.previewColumnWidth(6, 110);
    expect(S.colWidthAt(6)).toBe(110);
    expect(S.history.canUndo).toBe(false);
    // 松手：先还原起点宽度，再提交最终宽度
    S.previewColumnWidth(6, startW);
    S.setColumnWidth(6, 110);
    expect(S.colWidthAt(6)).toBe(110);
    expect(S.history.canUndo).toBe(true);
    // 撤销一步就回到拖拽前，再没有与这次拖拽相关的记录
    S.undo();
    expect(S.colWidthAt(6)).toBe(startW);
    expect(S.history.canUndo).toBe(false);
    expect(S.history.canRedo).toBe(true);
  });

  it('重命名：去掉首尾空格，空标题回退为“未命名表格”', async () => {
    const { S } = await loadStore();
    expect(S.setTitle('  2026 年度预算  ')).toBe(true);
    expect(S.state.title).toBe('2026 年度预算');
    expect(S.setTitle('2026 年度预算')).toBe(false);
    S.setTitle('   ');
    expect(S.state.title).toBe('未命名表格');
  });
});

describe('插入与删除行列', () => {
  it('插入行：下方数据下移，公式引用随之调整，选区跟着下移，一次撤销即可还原', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.setRaw(0, 0, '1'); // A1
    S.setRaw(1, 0, '2'); // A2
    S.setRaw(2, 0, '=A1+A2'); // A3
    S.setRaw(0, 1, '=SUM(A1:A2)'); // B1
    S.setRaw(1, 1, '=A2*10'); // B2
    S.selectCell(1, 0); // A2
    expect(S.insertRows(1, 1)).toBe(true);

    expect(S.state.cells.A1).toEqual({ raw: '1' });
    expect(S.state.cells.A2).toBeUndefined(); // 新插入的空行
    expect(S.state.cells.A3).toEqual({ raw: '2' });
    expect(S.state.cells.A4).toEqual({ raw: '=A1+A3' });
    expect(S.results.value.A4).toEqual({ value: 3 });
    expect(S.state.cells.B1).toEqual({ raw: '=SUM(A1:A3)' }); // 区间包含插入点，扩大
    expect(S.state.cells.B3).toEqual({ raw: '=A3*10' });
    expect(S.results.value.B3).toEqual({ value: 20 });
    expect(S.ui.anchor).toEqual({ r: 2, c: 0 }); // 选区跟着下移一行

    S.undo();
    expect(S.state.cells.A2).toEqual({ raw: '2' });
    expect(S.state.cells.A3).toEqual({ raw: '=A1+A2' });
    expect(S.state.cells.A4).toBeUndefined();
    expect(S.state.cells.B1).toEqual({ raw: '=SUM(A1:A2)' });
    expect(S.state.cells.B2).toEqual({ raw: '=A2*10' });
    S.redo();
    expect(S.state.cells.A4).toEqual({ raw: '=A1+A3' });
  });

  it('删除行：被删行清掉、下方上移，公式单格变 #REF!、区间收缩，选区收拢', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.setRaw(0, 0, '10'); // A1
    S.setRaw(1, 0, '20'); // A2
    S.setRaw(2, 0, '30'); // A3
    S.setRaw(0, 1, '=A2*2'); // B1
    S.setRaw(2, 1, '=SUM(A1:A2)'); // B3（被删行下方，会随上移）
    S.setRaw(3, 1, '=A3'); // B4
    S.selectCell(3, 1); // B4
    expect(S.deleteRows(1, 1)).toBe(true); // 删第 2 行

    expect(S.state.cells.A1).toEqual({ raw: '10' });
    expect(S.state.cells.A2).toEqual({ raw: '30' });
    expect(S.state.cells.B1).toEqual({ raw: '=#REF!*2' });
    expect(S.results.value.B1.error).toBe('#REF!');
    expect(S.state.cells.B2).toEqual({ raw: '=SUM(A1:A1)' }); // 原 B3 上移，区间收缩
    expect(S.results.value.B2).toEqual({ value: 10 });
    expect(S.state.cells.B3).toEqual({ raw: '=A2' }); // 原 B4 上移，引用 A3 → A2
    expect(S.results.value.B3).toEqual({ value: 30 });
    expect(S.state.cells.B4).toBeUndefined();
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 }); // 选区收拢到接替位置的单格
    expect(S.ui.focus).toEqual({ r: 1, c: 1 });

    S.undo();
    expect(S.state.cells.A2).toEqual({ raw: '20' });
    expect(S.state.cells.B1).toEqual({ raw: '=A2*2' });
    expect(S.results.value.B1).toEqual({ value: 40 });
    expect(S.state.cells.B4).toEqual({ raw: '=A3' });
  });

  it('整段被删掉时区间公式变成 #REF!', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.setRaw(1, 0, '1');
    S.setRaw(2, 0, '2');
    S.setRaw(3, 0, '3');
    S.setRaw(0, 1, '=SUM(A2:A4)');
    expect(S.deleteRows(1, 3)).toBe(true);
    expect(S.state.cells.B1).toEqual({ raw: '=SUM(#REF!)' });
    expect(S.results.value.B1.error).toBe('#REF!');
    expect(S.state.cells.A1).toBeUndefined();
  });

  it('插入与删除列：列宽一起搬移，公式引用与选区同步更新', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.setRaw(0, 0, '1'); // A1
    S.setRaw(0, 1, '2'); // B1
    S.setRaw(0, 2, '=A1+B1'); // C1
    S.setColumnWidth(1, 150); // B 列宽 150
    S.setColumnWidth(3, 120); // D 列宽 120
    S.selectCell(0, 1);

    expect(S.insertCols(1, 1)).toBe(true); // 在 B 左侧插入一列
    expect(S.state.cells.A1).toEqual({ raw: '1' });
    expect(S.state.cells.B1).toBeUndefined();
    expect(S.state.cells.C1).toEqual({ raw: '2' });
    expect(S.state.cells.D1).toEqual({ raw: '=A1+C1' });
    expect(S.results.value.D1).toEqual({ value: 3 });
    expect(S.colWidthAt(2)).toBe(150); // 原 B 的列宽跟着搬到 C
    expect(S.colWidthAt(4)).toBe(120); // 原 D → E
    expect(S.colWidthAt(1)).toBe(S.DEFAULT_COL_W);
    expect(S.colWidthAt(3)).toBe(S.DEFAULT_COL_W);
    expect(S.ui.anchor).toEqual({ r: 0, c: 2 });

    expect(S.deleteCols(0, 2)).toBe(true); // 删 A、B 两列
    expect(S.state.cells.A1).toEqual({ raw: '2' }); // 原 C → A
    expect(S.state.cells.B1).toEqual({ raw: '=#REF!+A1' }); // 原 D → B，公式里 A1 被删、C1 → A1
    expect(S.results.value.B1.error).toBe('#REF!');
    expect(S.colWidthAt(0)).toBe(150); // 原 C 的列宽 → A
    expect(S.colWidthAt(2)).toBe(120); // 原 E → C
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(S.ui.focus).toEqual({ r: 0, c: 0 });

    S.undo(); // 一次撤销回到删除前
    expect(S.state.cells.A1).toEqual({ raw: '1' });
    expect(S.state.cells.D1).toEqual({ raw: '=A1+C1' });
    expect(S.colWidthAt(2)).toBe(150);
    expect(S.colWidthAt(4)).toBe(120);
  });

  it('插入会挤出表格末尾数据时拒绝并提示，清理后再插入成功', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.setRaw(S.ROWS - 1, 0, '末尾');
    expect(S.insertRows(0, 1)).toBe(false);
    expect(S.ui.toast).toContain('超出');
    expect(S.state.cells[`A${S.ROWS}`]).toEqual({ raw: '末尾' });
    expect(S.insertRows(S.ROWS - 1, 1)).toBe(false);
    expect(S.history.canUndo).toBe(true); // 之前的写入还在历史里，但插入没有产生新记录
    expect(S.deleteRows(S.ROWS - 1, 1)).toBe(true); // 清掉末尾行
    expect(S.state.cells[`A${S.ROWS}`]).toBeUndefined();
    S.setRaw(0, 0, '开头');
    expect(S.insertRows(0, 1)).toBe(true); // 末尾清理后可以插入，原 A1 下移
    expect(S.state.cells.A2).toEqual({ raw: '开头' });

    S.addSheet('列测试');
    S.setRaw(0, S.COLS - 1, '最右');
    expect(S.insertCols(0, 1)).toBe(false);
    expect(S.ui.toast).toContain('超出');
    expect(S.state.cells.A1).toBeUndefined();
    expect(S.deleteCols(S.COLS - 1, 1)).toBe(true);
    expect(S.state.cells.A1).toBeUndefined();
    S.setRaw(0, 0, '左边');
    expect(S.insertCols(0, 1)).toBe(true); // 末尾为空后可以插入，原 A1 右移
    expect(S.state.cells.B1).toEqual({ raw: '左边' });
  });

  it('正在编辑的草稿先提交并跟着行移动；非法参数直接返回 false', async () => {
    const { S } = await loadStore();
    S.addSheet('测试');
    S.startEditing(0, 5, '草稿', false); // F1
    expect(S.insertRows(0, 1)).toBe(true);
    expect(S.ui.editing).toBeNull();
    expect(S.state.cells.F2).toEqual({ raw: '草稿' });
    expect(S.state.cells.F1).toBeUndefined();

    expect(S.insertRows(-1)).toBe(false);
    expect(S.insertRows(S.ROWS)).toBe(false);
    expect(S.deleteRows(0, 0)).toBe(false);
    expect(S.deleteCols(1.5)).toBe(false);
    expect(S.insertCols(S.COLS, 1)).toBe(false);
  });
});

describe('填充柄：fillBoundsTo 与 autoFillTo', () => {
  it('fillBoundsTo：只在超出选区更多的那个方向上扩展，选区内/越界/超上限返回 null', async () => {
    const { S } = await loadStore();
    S.selectCell(0, 0);
    expect(S.fillBoundsTo(0, 0)).toBeNull(); // 目标在选区内
    expect(S.fillBoundsTo(3, 0)).toMatchObject({ r1: 0, r2: 3, c1: 0, c2: 0, vertical: true, down: true });
    expect(S.fillBoundsTo(1, 4)).toMatchObject({ r1: 0, r2: 0, c1: 0, c2: 4, vertical: false, right: true });
    // 两个方向都超出时取超出更多的方向：行多按列方向？不——行超出 3、列超出 2 → 纵向
    expect(S.fillBoundsTo(3, 2)).toMatchObject({ r1: 0, r2: 3, c1: 0, c2: 0, vertical: true });
    expect(S.fillBoundsTo(1, 4)).toMatchObject({ vertical: false });
    expect(S.fillBoundsTo(-1, 0)).toBeNull();
    expect(S.fillBoundsTo(S.ROWS + 5, 0)).toBeNull();
    expect(S.fillBoundsTo(1.5, 0)).toBeNull();

    // 整列选区（2000 行）向右拖：6 列共 12000 格允许，12 列共 24000 格超过上限
    S.selectCell(0, 0);
    S.ui.focus.r = S.ROWS - 1;
    expect(S.fillBoundsTo(0, 5)).not.toBeNull();
    expect(S.fillBoundsTo(0, 11)).toBeNull();
    expect(S.autoFillTo(0, 11)).toBe(false);
  });

  it('向下复制：按源区域平铺，样式复制，公式随偏移平移，选区扩为并集', async () => {
    const { S } = await loadStore();
    S.addSheet('填充');
    S.setRaw(0, 0, '甲');
    S.setStyle(0, 0, { bold: true });
    S.setRaw(1, 0, '乙');
    S.setRaw(0, 2, '=A1&"-"'); // C1
    S.setRaw(1, 2, '=A2&"-"'); // C2
    S.setRaw(0, 3, '=C1'); // D1
    S.setRaw(1, 3, '=D1+1'); // D2

    S.selectCell(0, 0);
    S.moveSelection(1, 0, true); // A1:A2
    expect(S.autoFillTo(4, 0)).toBe(true); // 填到 A5
    expect(S.state.cells.A3).toEqual({ raw: '甲', style: { bold: true } });
    expect(S.state.cells.A4).toEqual({ raw: '乙' });
    expect(S.state.cells.A5).toEqual({ raw: '甲', style: { bold: true } });
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(S.ui.focus).toEqual({ r: 4, c: 0 });

    S.selectCell(0, 2);
    S.moveSelection(1, 0, true); // C1:C2
    expect(S.autoFillTo(4, 2)).toBe(true);
    expect(S.state.cells.C3).toEqual({ raw: '=A3&"-"' });
    expect(S.state.cells.C4).toEqual({ raw: '=A4&"-"' });
    expect(S.state.cells.C5).toEqual({ raw: '=A5&"-"' });
    expect(S.results.value.C3).toEqual({ value: '甲-' });
    expect(S.results.value.C4).toEqual({ value: '乙-' });

    // 相对引用按「源格 → 目标格」平移；D2 自己公式里的 D1 也一起平移
    S.selectCell(0, 3);
    S.moveSelection(1, 0, true); // D1:D2
    expect(S.autoFillTo(3, 3)).toBe(true);
    expect(S.state.cells.D3).toEqual({ raw: '=C3' });
    expect(S.state.cells.D4).toEqual({ raw: '=D3+1' });
  });

  it('纵向等差序列：按最后两个纯数字的差外推，向上填充递减延续，小数不带浮点噪声', async () => {
    const { S } = await loadStore();
    S.addSheet('填充');
    S.setRaw(0, 0, '1');
    S.setRaw(1, 0, '3'); // 步长 2
    S.selectCell(0, 0);
    S.moveSelection(1, 0, true);
    expect(S.autoFillTo(3, 0)).toBe(true);
    expect(S.state.cells.A3.raw).toBe('5');
    expect(S.state.cells.A4.raw).toBe('7');

    // 向上填充：E3=10、E4=12 往上填到 E1 → E2=8、E1=6
    S.setRaw(2, 4, '10');
    S.setRaw(3, 4, '12');
    S.selectCell(2, 4);
    S.moveSelection(1, 0, true);
    expect(S.autoFillTo(0, 4)).toBe(true);
    expect(S.state.cells.E1.raw).toBe('6');
    expect(S.state.cells.E2.raw).toBe('8');
    expect(S.ui.anchor).toEqual({ r: 0, c: 4 });
    expect(S.ui.focus).toEqual({ r: 3, c: 4 });

    // 小数：0.1、0.2 → 0.3（不是 0.30000000000000004）
    S.setRaw(0, 5, '0.1');
    S.setRaw(1, 5, '0.2');
    S.selectCell(0, 5);
    S.moveSelection(1, 0, true);
    expect(S.autoFillTo(2, 5)).toBe(true);
    expect(S.state.cells.F3.raw).toBe('0.3');

    // 多列各自成序列，样式取靠近填充方向的那一格
    S.setRaw(0, 6, '1');
    S.setRaw(1, 6, '2');
    S.setRaw(0, 7, '10');
    S.setRaw(1, 7, '20');
    S.setStyle(1, 7, { fmt: 'currency' });
    S.selectCell(0, 6);
    S.moveSelection(1, 0, true);
    S.moveSelection(0, 1, true); // G1:H2
    expect(S.autoFillTo(3, 6)).toBe(true); // 目标落在选区的列范围内、行在下方 → 纵向填到第 4 行
    expect(S.state.cells.G3.raw).toBe('3');
    expect(S.state.cells.G4.raw).toBe('4');
    expect(S.state.cells.H3).toEqual({ raw: '30', style: { fmt: 'currency' } });
    expect(S.state.cells.H4).toEqual({ raw: '40', style: { fmt: 'currency' } });
  });

  it('横向等差序列与单数字复制；混合文本按复制平铺', async () => {
    const { S } = await loadStore();
    S.addSheet('填充');
    S.setRaw(0, 0, '1');
    S.setRaw(0, 1, '2');
    S.selectCell(0, 0);
    S.moveSelection(0, 1, true); // A1:B1
    expect(S.autoFillTo(0, 4)).toBe(true); // 向右到 E1：3、4、5
    expect(S.state.cells.C1.raw).toBe('3');
    expect(S.state.cells.D1.raw).toBe('4');
    expect(S.state.cells.E1.raw).toBe('5');

    // 单数字（1×1）向下/向右拖动是复制，不递增，并复制样式
    S.setRaw(2, 0, '5');
    S.setStyle(2, 0, { fmt: 'currency' });
    S.selectCell(2, 0);
    expect(S.autoFillTo(4, 0)).toBe(true);
    expect(S.state.cells.A4).toEqual({ raw: '5', style: { fmt: 'currency' } });
    expect(S.state.cells.A5).toEqual({ raw: '5', style: { fmt: 'currency' } });

    // 文本 + 数字混排 → 整列按复制平铺
    S.setRaw(0, 7, '标签');
    S.setRaw(1, 7, '10');
    S.selectCell(0, 7);
    S.moveSelection(1, 0, true);
    expect(S.autoFillTo(3, 7)).toBe(true);
    expect(S.state.cells.H3.raw).toBe('标签');
    expect(S.state.cells.H4.raw).toBe('10');
  });

  it('填充覆盖目标格、源空格清空目标、一次撤销还原；草稿先提交', async () => {
    const { S } = await loadStore();
    S.addSheet('填充');
    S.setRaw(0, 0, 'x');
    S.setRaw(2, 0, '旧数据');
    S.selectCell(0, 0);
    expect(S.autoFillTo(3, 0)).toBe(true);
    expect(S.state.cells.A3).toEqual({ raw: 'x' });
    expect(S.state.cells.A4).toEqual({ raw: 'x' });

    // B1 有值、B2 为空：向下平铺时 B3 复制 B1，B4 对应源里的空格 → 清空已有内容
    S.setRaw(0, 1, 'y');
    S.setRaw(3, 1, '旧');
    S.selectCell(0, 1);
    S.moveSelection(1, 0, true);
    expect(S.autoFillTo(3, 1)).toBe(true);
    expect(S.state.cells.B3).toEqual({ raw: 'y' });
    expect(S.state.cells.B4).toBeUndefined();

    S.undo(); // 撤销整次填充
    expect(S.state.cells.B3).toBeUndefined();
    expect(S.state.cells.B4).toEqual({ raw: '旧' });
    S.redo();
    expect(S.state.cells.B4).toBeUndefined();

    // 填到选区内/非法目标：不产生修改
    S.selectCell(0, 0);
    const histLen = S.history.canUndo;
    expect(S.autoFillTo(0, 0)).toBe(false);
    expect(S.autoFillTo(S.ROWS + 2, 0)).toBe(false);
    expect(S.history.canUndo).toBe(histLen);

    // 正在编辑的草稿先提交到原格，再参与填充
    S.selectCell(2, 2); // C3
    S.startEditing(2, 2, '草稿', false);
    expect(S.autoFillTo(4, 2)).toBe(true);
    expect(S.ui.editing).toBeNull();
    expect(S.state.cells.C3).toEqual({ raw: '草稿' });
    expect(S.state.cells.C4).toEqual({ raw: '草稿' });
    expect(S.state.cells.C5).toEqual({ raw: '草稿' });
  });
});
