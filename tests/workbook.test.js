import { describe, it, expect, vi, afterEach } from 'vitest';

const KEY = 'gezhi.workbook.v1';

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
    expect(payload.version).toBe(1);
    expect(payload.title).toBe('家庭预算 · 示例');
    expect(payload.cells.B2).toEqual({ raw: '3200', style: { fmt: 'currency' } });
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

  it('刷新后从 localStorage 恢复内容', async () => {
    const first = await loadStore();
    first.S.setRaw(0, 6, '备注'); // G1
    expect(first.S.flushSave()).toBe(true);
    const saved = first.storage.getItem(KEY);

    const second = await loadStore({ [KEY]: saved });
    expect(second.S.state.cells.G1).toEqual({ raw: '备注' });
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
      version: 1,
      title: '  我的表  ',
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
    };
    const { S } = await loadStore({ [KEY]: JSON.stringify(dirty) });
    expect(S.state.title).toBe('我的表');
    expect(Object.keys(S.state.cells).sort()).toEqual(['A1', 'B2', 'C3', 'E5', 'F6']);
    expect(S.state.cells.B2).toEqual({ raw: '123' });
    expect(S.state.cells.C3).toEqual({ raw: '', style: { bold: true } });
    expect(S.state.cells.E5).toEqual({ raw: 'x', style: { underline: true, color: '#112233' } });
    expect(S.state.cells.F6).toEqual({ raw: 'y' });
    expect(S.state.colWidths).toEqual({ 0: 120, 1: 40, 4: 480 });
    expect(S.results.value.B2).toEqual({ value: 123 });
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


});

