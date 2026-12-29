import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  sanitizeCriterion,
  sanitizeFilter,
  sanitizeCustomLists,
  parseCustomListText,
  listItems,
  parseRangeRef,
  parseDateMs,
  serialToMs,
  sortValueOf,
  compareSortValues,
  compareSortCells,
  colorRankMap,
  evalCriterion,
  top10Threshold,
  matchTop10,
  matchAdvancedRow,
  matchAdvancedCell,
  CUSTOM_LISTS,
} from '../src/core/sort.js';
import { keyOf } from '../src/core/utils.js';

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

// 新建一张空白表，写一个带标题的小表格，并整块选中
function seed(S, rows, start = [0, 0]) {
  S.addSheet('数据');
  const [r0, c0] = start;
  rows.forEach((row, i) => row.forEach((v, j) => {
    if (v !== null && v !== undefined) S.setRaw(r0 + i, c0 + j, v);
  }));
  S.selectCell(r0, c0);
  S.moveSelection(rows.length - 1, rows[0].length - 1, true);
}

const colValues = (S, c, r1, r2) => {
  const out = [];
  for (let r = r1; r <= r2; r++) {
    const cell = S.state.cells[keyOf(r, c)];
    out.push(cell && cell.raw !== undefined && cell.raw !== null ? String(cell.raw) : '');
  }
  return out;
};

const activeIndex = (payload) => {
  const i = payload.sheets.findIndex((s) => s.id === payload.activeSheetId);
  return i >= 0 ? i : 0;
};

afterEach(() => {
  delete globalThis.localStorage;
});

describe('排序与筛选：纯函数', () => {
  it('sanitizeCriterion / sanitizeFilter / sanitizeCustomLists / parseRangeRef 清洗与解析', () => {
    expect(sanitizeCriterion({ type: 'values', values: ['a', 'a', 'b', 3] })).toEqual({ type: 'values', values: ['a', 'b', '3'] });
    expect(sanitizeCriterion({ type: 'text', op: 'contains', text: 'x' })).toEqual({ type: 'text', op: 'contains', text: 'x' });
    expect(sanitizeCriterion({ type: 'text', op: 'empty', text: '忽略' })).toEqual({ type: 'text', op: 'empty', text: '' });
    expect(sanitizeCriterion({ type: 'text', op: 'nope', text: 'x' })).toBeNull();
    expect(sanitizeCriterion({ type: 'number', op: 'gt', v1: '3' })).toEqual({ type: 'number', op: 'gt', v1: 3 });
    expect(sanitizeCriterion({ type: 'number', op: 'between', v1: 1 })).toBeNull();
    expect(sanitizeCriterion({ type: 'number', op: 'between', v1: 1, v2: '5' })).toEqual({ type: 'number', op: 'between', v1: 1, v2: 5 });
    expect(sanitizeCriterion({ type: 'number', op: 'gt', v1: 'abc' })).toBeNull();
    expect(sanitizeCriterion({ type: 'date', op: 'ge', v1: '2026-12-01' })).toEqual({ type: 'date', op: 'ge', v1: '2026-12-01' });
    expect(sanitizeCriterion({ type: 'date', op: 'gt', v1: '2026-13-40' })).toBeNull();
    expect(sanitizeCriterion({ type: 'top10', n: 5, percent: false, bottom: true })).toEqual({ type: 'top10', n: 5, percent: false, bottom: true });
    expect(sanitizeCriterion({ type: 'top10', n: 0 })).toBeNull();
    expect(sanitizeCriterion(null)).toBeNull();

    expect(sanitizeFilter(null)).toBeNull();
    // 自动筛选：至少两行；条件列必须在范围内
    expect(sanitizeFilter({ kind: 'auto', r1: 0, c1: 0, r2: 0, c2: 2 }, 10, 5)).toBeNull();
    const f = sanitizeFilter({ kind: 'auto', r1: 2, c1: 1, r2: 0, c2: 3, criteria: { 2: { type: 'text', op: 'equals', text: 'x' }, 9: { type: 'text', op: 'equals', text: 'y' } } }, 10, 5);
    expect(f).toEqual({ kind: 'auto', r1: 0, c1: 1, r2: 2, c2: 3, criteria: { 2: { type: 'text', op: 'equals', text: 'x' } } });
    expect(sanitizeFilter({ kind: 'auto', r1: 0, c1: 0, r2: 20, c2: 1 }, 10, 5)).toBeNull();
    // 高级筛选：条件区域也要合法
    expect(sanitizeFilter({ kind: 'advanced', r1: 0, c1: 0, r2: 3, c2: 2, cr1: 5, cc1: 0, cr2: 6, cc2: 1 }, 10, 5)).toMatchObject({ kind: 'advanced', cr1: 5, cr2: 6, cc2: 1 });
    expect(sanitizeFilter({ kind: 'advanced', r1: 0, c1: 0, r2: 3, c2: 2, cr1: 5, cc1: 0, cr2: 99, cc2: 1 }, 10, 5)).toBeNull();

    expect(sanitizeCustomLists([[' 低 ', '中', '低', '', '高'], ['一'], 'x'])).toEqual([['低', '中', '高']]);
    expect(parseCustomListText('低，中、高')).toEqual(['低', '中', '高']);
    expect(parseCustomListText('只有一项')).toBeNull();
    expect(listItems('weekday', [])).toEqual(CUSTOM_LISTS[0].items);
    expect(listItems('custom:0', [['甲', '乙']])).toEqual(['甲', '乙']);
    expect(listItems('custom:5', [])).toBeNull();

    expect(parseRangeRef('b2:c3', 10, 5)).toEqual({ r1: 1, c1: 1, r2: 2, c2: 2 });
    expect(parseRangeRef('C2：B2', 10, 5)).toEqual({ r1: 1, c1: 1, r2: 1, c2: 2 });
    expect(parseRangeRef('A0', 10, 5)).toBeNull();
    expect(parseRangeRef('A1:B2:C3', 10, 5)).toBeNull();
    expect(parseRangeRef('A1', 10, 5)).toEqual({ r1: 0, c1: 0, r2: 0, c2: 0 });
  });

  it('排序值比较：数值 < 文本 < 逻辑 < 错误 < 空白，文本不区分大小写', () => {
    expect(sortValueOf({ value: 3 })).toEqual({ rank: 0, value: 3 });
    expect(sortValueOf({ value: -2.5 })).toEqual({ rank: 0, value: -2.5 });
    expect(sortValueOf({ value: 'abc' })).toEqual({ rank: 1, value: 'abc' });
    expect(sortValueOf({ value: true })).toEqual({ rank: 2, value: 1 });
    expect(sortValueOf({ error: '#DIV/0!' })).toEqual({ rank: 3, value: '#DIV/0!' });
    expect(sortValueOf({ value: '' })).toEqual({ rank: 4, value: null });
    expect(sortValueOf(null)).toEqual({ rank: 4, value: null });
    expect(compareSortValues(sortValueOf({ value: 2 }), sortValueOf({ value: 10 }))).toBeLessThan(0);
    expect(compareSortValues(sortValueOf({ value: 'apple' }), sortValueOf({ value: 'Banana' }))).toBeLessThan(0);
    expect(compareSortValues(sortValueOf({ value: 9 }), sortValueOf({ value: 'a' }))).toBeLessThan(0);
    expect(compareSortValues(sortValueOf({ value: 'z' }), sortValueOf({ value: true }))).toBeLessThan(0);
    expect(compareSortValues(sortValueOf({ value: true }), sortValueOf({ error: '#N/A' }))).toBeLessThan(0);
    expect(compareSortValues(sortValueOf({ error: '#N/A' }), sortValueOf(null))).toBeLessThan(0);
    expect(compareSortValues(sortValueOf(null), sortValueOf(null))).toBe(0);
  });

  it('排序键比较：自定义序列、按填充色 / 字体色与颜色顺序', () => {
    const cell = (raw, style) => ({ sv: sortValueOf({ value: raw }), style: style || null });
    const lists = [['低', '中', '高']];
    const key = { on: 'custom', order: 'asc', listId: 'custom:0' };
    const items = [cell('高'), cell('无'), cell('低'), cell('中')].map((c, i) => ({ c, i }));
    items.sort((a, b) => compareSortCells(a.c, b.c, key, lists) || a.i - b.i);
    expect(items.map((x) => x.c.sv.value)).toEqual(['低', '中', '高', '无']);

    // 星期内置序列不区分大小写
    const wd = { on: 'custom', listId: 'weekdayEn' };
    expect(compareSortCells(cell('Mon'), cell('feb'), wd, [])).toBeLessThan(0);
    expect(compareSortCells(cell('fri'), cell('Sun'), wd, [])).toBeGreaterThan(0);

    // 按填充色：指定颜色时匹配的在前，其余按有颜色 / 无颜色与色值
    const fillKey = { on: 'fill', color: '#f2b84b' };
    const a = cell('x', { fill: '#f2b84b' });
    const b = cell('y', { fill: '#dbeafe' });
    const c = cell('z', null);
    expect(compareSortCells(a, b, fillKey, [])).toBeLessThan(0);
    expect(compareSortCells(b, c, fillKey, [])).toBeLessThan(0);
    expect(compareSortCells(a, a, fillKey, [])).toBe(0);
    // 未指定颜色：有颜色在前，颜色按出现次数排序
    const rank = colorRankMap(['#dbeafe', '#dbeafe', '#f2b84b']);
    expect(rank.get('#dbeafe')).toBeLessThan(rank.get('#f2b84b'));
    const anyFill = { on: 'fill', color: '' };
    expect(compareSortCells(a, c, anyFill, [])).toBeLessThan(0);
    expect(compareSortCells(a, b, anyFill, rank)).toBeGreaterThan(0);
    // 字体颜色取 style.color
    const fontKey = { on: 'font', color: '#b42318' };
    expect(compareSortCells(cell('a', { color: '#b42318' }), cell('b', { color: '#1b2a23' }), fontKey, [])).toBeLessThan(0);
  });

  it('日期解析与序列号换算', () => {
    expect(parseDateMs('2026/12/29')).toBe(Date.UTC(2026, 11, 29));
    expect(parseDateMs('2026-1-5 8:30')).toBe(Date.UTC(2026, 0, 5, 8, 30));
    expect(parseDateMs('2026年12月29日')).toBe(Date.UTC(2026, 11, 29));
    expect(parseDateMs('2026/2/30')).toBeNull();
    expect(parseDateMs('abc')).toBeNull();
    expect(parseDateMs('')).toBeNull();
    expect(serialToMs(1)).toBe(Date.UTC(1900, 0, 1));
    expect(serialToMs(60)).toBe(Date.UTC(1900, 1, 28));
    expect(new Date(serialToMs(44925)).toISOString().slice(0, 10)).toBe('2022-12-30');
  });

  it('自动筛选条件求值：值 / 文本 / 数字 / 日期 / 前 10 项阈值', () => {
    const cell = (over = {}) => ({ raw: '', value: null, error: null, display: '', fmt: '', style: null, ...over });
    // 值
    expect(evalCriterion(cell({ display: '苹果' }), { type: 'values', values: ['苹果', '梨'] })).toBe(true);
    expect(evalCriterion(cell({ display: '桃' }), { type: 'values', values: ['苹果'] })).toBe(false);
    expect(evalCriterion(cell({ display: '' }), { type: 'values', values: [''] })).toBe(true);
    // 文本（不区分大小写）
    expect(evalCriterion(cell({ display: 'Apple Pie' }), { type: 'text', op: 'contains', text: 'pie' })).toBe(true);
    expect(evalCriterion(cell({ display: 'Apple Pie' }), { type: 'text', op: 'notContains', text: 'pie' })).toBe(false);
    expect(evalCriterion(cell({ display: 'Apple' }), { type: 'text', op: 'startsWith', text: 'ap' })).toBe(true);
    expect(evalCriterion(cell({ display: 'Apple' }), { type: 'text', op: 'endsWith', text: 'LE' })).toBe(true);
    expect(evalCriterion(cell({ display: 'Apple' }), { type: 'text', op: 'equals', text: 'apple' })).toBe(true);
    expect(evalCriterion(cell({ display: 'Apple' }), { type: 'text', op: 'notEquals', text: 'apple' })).toBe(false);
    expect(evalCriterion(cell({ display: '  ' }), { type: 'text', op: 'empty' })).toBe(true);
    expect(evalCriterion(cell({ display: 'x' }), { type: 'text', op: 'notEmpty' })).toBe(true);
    // 数字
    expect(evalCriterion(cell({ display: '5', value: 5 }), { type: 'number', op: 'gt', v1: 3 })).toBe(true);
    expect(evalCriterion(cell({ display: '3', value: 3 }), { type: 'number', op: 'gt', v1: 3 })).toBe(false);
    expect(evalCriterion(cell({ display: '3', value: 3 }), { type: 'number', op: 'ge', v1: 3 })).toBe(true);
    expect(evalCriterion(cell({ display: '2', value: 2 }), { type: 'number', op: 'between', v1: 1, v2: 3 })).toBe(true);
    expect(evalCriterion(cell({ display: '4', value: 4 }), { type: 'number', op: 'between', v1: 1, v2: 3 })).toBe(false);
    expect(evalCriterion(cell({ display: '4', value: 4 }), { type: 'number', op: 'notBetween', v1: 1, v2: 3 })).toBe(true);
    expect(evalCriterion(cell({ display: '4', value: 4 }), { type: 'number', op: 'ne', v1: 5 })).toBe(true);
    expect(evalCriterion(cell({ display: '文本', value: '文本' }), { type: 'number', op: 'gt', v1: 0 })).toBe(false);
    expect(evalCriterion(cell({ error: '#N/A', display: '#N/A' }), { type: 'number', op: 'ne', v1: 1 })).toBe(false);
    // 日期：文本日期、带日期格式的序列号
    const d = cell({ display: '2026/12/10', raw: '2026/12/10' });
    expect(evalCriterion(d, { type: 'date', op: 'ge', v1: '2026-12-01' })).toBe(true);
    expect(evalCriterion(d, { type: 'date', op: 'lt', v1: '2026-12-10' })).toBe(false);
    expect(evalCriterion(d, { type: 'date', op: 'between', v1: '2026-12-10', v2: '2026-12-12' })).toBe(true);
    expect(evalCriterion(d, { type: 'date', op: 'notBetween', v1: '2026-12-10', v2: '2026-12-12' })).toBe(false);
    const serial = cell({ value: 46366, display: '2026/12/10', fmt: 'date' });
    expect(evalCriterion(serial, { type: 'date', op: 'gt', v1: '2026-12-01' })).toBe(true);
    expect(evalCriterion(cell({ display: '不是日期' }), { type: 'date', op: 'gt', v1: '2026-12-01' })).toBe(false);
    // 前 10 项
    const th = top10Threshold([5, 1, 9, 3, 7, 2], { n: 2, percent: false, bottom: false });
    expect(th.threshold).toBe(7);
    expect(matchTop10(9, th, { bottom: false })).toBe(true);
    expect(matchTop10(7, th, { bottom: false })).toBe(true);
    expect(matchTop10(5, th, { bottom: false })).toBe(false);
    const bottom = top10Threshold([5, 1, 9, 3], { n: 2, bottom: true });
    expect(bottom.threshold).toBe(3);
    expect(matchTop10(1, bottom, { bottom: true })).toBe(true);
    expect(matchTop10(5, bottom, { bottom: true })).toBe(false);
    const pct = top10Threshold([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], { n: 30, percent: true, bottom: false });
    expect(pct.count).toBe(3);
    expect(pct.threshold).toBe(8);
    expect(top10Threshold([], { n: 10 })).toBeNull();
    expect(matchTop10(null, th, { bottom: false })).toBe(false);
    // top10 条件在 evalCriterion 里不直接隐藏（由阈值统一处理）
    expect(evalCriterion(cell({ value: 1 }), { type: 'top10', n: 1 })).toBe(true);
    expect(evalCriterion(cell({ value: 1 }), null)).toBe(true);
  });

  it('高级筛选条件区域：同行 AND、行间 OR、空行匹配所有、比较符与通配符', () => {
    const headers = ['姓名', '部门', '金额'];
    const c = (display, value = null) => ({ display, value, error: null });
    const row = [c('张三'), c('销售'), c('120', 120)];
    // 单行：部门=销售 AND 金额>100
    expect(matchAdvancedRow(row, headers, ['部门', '金额'], [['销售', '>100']])).toBe(true);
    expect(matchAdvancedRow(row, headers, ['部门', '金额'], [['销售', '>200']])).toBe(false);
    // 多行 OR：任一组成立
    expect(matchAdvancedRow(row, headers, ['部门', '金额'], [['财务', '>100'], ['销售', '<=200']])).toBe(true);
    expect(matchAdvancedRow(row, headers, ['部门', '金额'], [['财务', '>100'], ['销售', '<50']])).toBe(false);
    // 空条件行匹配所有；空条件格忽略
    expect(matchAdvancedRow(row, headers, ['部门', '金额'], [['', '']])).toBe(true);
    expect(matchAdvancedRow(row, headers, ['部门', '金额'], [['', '>100']])).toBe(true);
    // 通配符与不等于
    expect(matchAdvancedRow(row, headers, ['姓名'], [['张*']])).toBe(true);
    expect(matchAdvancedRow(row, headers, ['姓名'], [['李*']])).toBe(false);
    expect(matchAdvancedRow(row, headers, ['姓名'], [['张?']])).toBe(true);
    expect(matchAdvancedRow(row, headers, ['姓名'], [['<>张三']])).toBe(false);
    expect(matchAdvancedRow(row, headers, ['部门'], [['=销售']])).toBe(true);
    // 字段名对不上：该条件列被忽略
    expect(matchAdvancedRow(row, headers, ['不存在'], [['x']])).toBe(true);
    // 文本比较大小
    expect(matchAdvancedCell(c('b'), '>a')).toBe(true);
    expect(matchAdvancedCell(c('', null), '<>x')).toBe(true);
    expect(matchAdvancedCell(c('', null), '=x')).toBe(false);
    expect(matchAdvancedCell(c('abc'), '=ABC')).toBe(true);
    // 数字比较只匹配数值
    expect(matchAdvancedCell(c('120', 120), '>=120')).toBe(true);
    expect(matchAdvancedCell(c('120', '120'), '>=120')).toBe(false);
  });
});

describe('排序：store 动作', () => {
  it('快速升序 / 降序：单格取当前区域、自动识别标题行，空单元格排最后，样式随内容走，可撤销重做', async () => {
    const { S } = await loadStore();
    S.addSheet('数据');
    S.setRaw(0, 0, '名称');
    S.setRaw(0, 1, '数量');
    S.setStyle(0, 1, { bold: true });
    S.setRaw(1, 0, '甲');
    S.setRaw(1, 1, '30');
    S.setStyle(1, 1, { fill: '#f2b84b' });
    S.setRaw(2, 0, '乙');
    S.setRaw(2, 1, '10');
    S.setRaw(3, 0, '丙');
    S.setRaw(3, 1, '20');
    S.setRaw(4, 0, '丁');
    // 丁 的数量为空；只选 B2 一格，按当前区域 A1:B5 排序
    S.selectCell(1, 1);

    expect(S.sortAsc()).toBe(true);
    expect(colValues(S, 1, 1, 4)).toEqual(['10', '20', '30', '']);
    expect(colValues(S, 0, 1, 4)).toEqual(['乙', '丙', '甲', '丁']);
    // 标题行不动，样式跟着行走
    expect(S.state.cells.B1.raw).toBe('数量');
    expect(S.state.cells.B1.style).toEqual({ bold: true });
    expect(S.state.cells.B2.raw).toBe('10');
    expect(S.state.cells.B2.style).toBeUndefined();
    expect(S.state.cells.B4.raw).toBe('30');
    expect(S.state.cells.B4.style).toEqual({ fill: '#f2b84b' });
    expect(S.ui.toast).toContain('已排序');

    // 降序：空单元格仍排最后
    expect(S.sortDesc()).toBe(true);
    expect(colValues(S, 1, 1, 4)).toEqual(['30', '20', '10', '']);
    expect(colValues(S, 0, 1, 4)).toEqual(['甲', '丙', '乙', '丁']);

    // 一步撤销回到降序之前（升序结果）
    expect(S.undo()).toBe(true);
    expect(colValues(S, 1, 1, 4)).toEqual(['10', '20', '30', '']);
    expect(S.undo()).toBe(true);
    expect(colValues(S, 1, 1, 4)).toEqual(['30', '10', '20', '']);
    expect(S.redo()).toBe(true);
    expect(colValues(S, 1, 1, 4)).toEqual(['10', '20', '30', '']);

    // 无数据区域时拒绝
    const { S: S0 } = await loadStore();
    S0.addSheet('空');
    S0.selectCell(5, 5);
    expect(S0.sortAsc()).toBe(false);
    expect(S0.applySort({ keys: [{ col: 9, on: 'value', order: 'asc' }], range: { r1: 0, c1: 0, r2: 1, c2: 1 } })).toBe(false);
    expect(S0.ui.toast).toContain('没有可用的排序条件');
    expect(S0.applySort({ keys: [{ col: 0, on: 'value', order: 'asc' }], hasHeader: true, range: { r1: 0, c1: 0, r2: 1, c2: 1 } })).toBe(false);
    expect(S0.ui.toast).toContain('没有可排序的数据行');
  });

  it('applySort 多列排序、按行排序与自定义序列', async () => {
    const { S } = await loadStore();
    seed(S, [
      ['组', '名', '分'],
      ['B', '小王', '90'],
      ['A', '小李', '80'],
      ['B', '小张', '70'],
      ['A', '小赵', '80'],
    ]);
    // 主要关键字：组升序；次要：分降序（同分保持原顺序）
    expect(S.applySort({ keys: [{ col: 0, on: 'value', order: 'asc' }, { col: 2, on: 'value', order: 'desc' }], hasHeader: true, range: { r1: 0, c1: 0, r2: 4, c2: 2 } })).toBe(true);
    expect(colValues(S, 0, 1, 4)).toEqual(['A', 'A', 'B', 'B']);
    expect(colValues(S, 1, 1, 4)).toEqual(['小李', '小赵', '小王', '小张']);

    // 自定义序列：B 在 A 前，次要关键字仍按分降序
    expect(S.addCustomList('B,A')).toBe(0);
    expect(S.state.customLists).toEqual([['B', 'A']]);
    expect(S.applySort({ keys: [{ col: 0, on: 'custom', listId: 'custom:0', order: 'asc' }, { col: 2, on: 'value', order: 'desc' }], hasHeader: true, range: { r1: 0, c1: 0, r2: 4, c2: 2 } })).toBe(true);
    expect(colValues(S, 1, 1, 4)).toEqual(['小王', '小张', '小李', '小赵']);

    // 按行排序（从左到右）：第 2 行「小王 / 90」升序 → 90 在前，标题列「名 / 分」跟着换
    expect(S.applySort({ keys: [{ row: 1, on: 'value', order: 'asc' }], byRow: true, hasHeader: true, range: { r1: 0, c1: 0, r2: 2, c2: 2 } })).toBe(true);
    expect([S.state.cells.B1.raw, S.state.cells.C1.raw]).toEqual(['分', '名']);
    expect([S.state.cells.B2.raw, S.state.cells.C2.raw]).toEqual(['90', '小王']);
    expect([S.state.cells.B3.raw, S.state.cells.C3.raw]).toEqual(['70', '小张']);
    expect(S.state.cells.A1.raw).toBe('组');
    expect(S.state.cells.A2.raw).toBe('B');
  });

  it('按填充色 / 字体色排序：指定颜色置顶、按出现次数排色', async () => {
    const { S } = await loadStore();
    S.addSheet('颜色');
    S.setRaw(0, 0, '项');
    S.setRaw(0, 1, '值');
    S.setRaw(1, 0, '红');
    S.setRaw(1, 1, '1');
    S.setStyle(1, 1, { fill: '#fbe3e3' });
    S.setRaw(2, 0, '无');
    S.setRaw(2, 1, '2');
    S.setRaw(3, 0, '黄');
    S.setRaw(3, 1, '3');
    S.setStyle(3, 1, { fill: '#f2b84b' });
    S.setRaw(4, 0, '黄2');
    S.setRaw(4, 1, '4');
    S.setStyle(4, 1, { fill: '#f2b84b' });
    const range = { r1: 0, c1: 0, r2: 4, c2: 1 };

    // 指定黄色置顶：黄色两行在前，其余按有颜色（红）→ 无颜色
    expect(S.applySort({ keys: [{ col: 1, on: 'fill', order: 'asc', color: '#f2b84b' }], hasHeader: true, range })).toBe(true);
    expect(colValues(S, 0, 1, 4)).toEqual(['黄', '黄2', '红', '无']);

    // 未指定颜色：出现次数多的颜色在前（黄 2 次 > 红 1 次 > 无颜色）
    expect(S.applySort({ keys: [{ col: 1, on: 'fill', order: 'asc', color: '' }], hasHeader: true, range })).toBe(true);
    expect(colValues(S, 0, 1, 4)).toEqual(['黄', '黄2', '红', '无']);

    // 字体色降序（指定红色）：此时 B3 是「黄2」，给它上红色字体；降序把匹配色放到最后
    S.setStyle(2, 1, { color: '#b42318' });
    expect(S.applySort({ keys: [{ col: 1, on: 'font', order: 'desc', color: '#b42318' }], hasHeader: true, range })).toBe(true);
    expect(colValues(S, 0, 1, 4)).toEqual(['黄', '红', '无', '黄2']);
  });

  it('排序与公式、合并单元格、隐藏行的交互', async () => {
    const { S } = await loadStore();
    seed(S, [
      ['名', '数', '翻倍'],
      ['甲', '30', '=B2*2'],
      ['乙', '10', '=B3*2'],
      ['丙', '20', '=B4*2'],
    ]);
    // 升序后：乙(10), 丙(20), 甲(30)，公式随行平移相对引用
    expect(S.applySort({ keys: [{ col: 1, on: 'value', order: 'asc' }], hasHeader: true, range: { r1: 0, c1: 0, r2: 3, c2: 2 } })).toBe(true);
    expect(colValues(S, 0, 1, 3)).toEqual(['乙', '丙', '甲']);
    expect(S.state.cells.C2.raw).toBe('=B2*2');
    expect(S.state.cells.C3.raw).toBe('=B3*2');
    expect(S.state.cells.C4.raw).toBe('=B4*2');
    expect(S.results.value.C2).toEqual({ value: 20 });
    expect(S.results.value.C3).toEqual({ value: 40 });
    expect(S.results.value.C4).toEqual({ value: 60 });

    // 合并单元格区域拒绝排序并提示，数据不变
    S.mergeSelection();
    const before = JSON.stringify(S.state.cells);
    expect(S.applySort({ keys: [{ col: 1, on: 'value', order: 'asc' }], hasHeader: true, range: { r1: 0, c1: 0, r2: 3, c2: 2 } })).toBe(false);
    expect(S.ui.toast).toContain('合并单元格');
    expect(JSON.stringify(S.state.cells)).toBe(before);

    // 筛选隐藏的行不参与排序且留在原位
    const { S: S2 } = await loadStore();
    seed(S2, [
      ['名', '数'],
      ['甲', '3'],
      ['乙', '1'],
      ['丙', '2'],
    ]);
    S2.selectCell(0, 0);
    expect(S2.toggleAutoFilter()).toBe(true);
    S2.setFilterCriterion(1, { type: 'number', op: 'ne', v1: 1 }); // 隐藏「乙」
    expect(S2.hiddenRowMap.value[2]).toBe(true);
    expect(S2.applySort({ keys: [{ col: 1, on: 'value', order: 'asc' }], hasHeader: true, range: { r1: 0, c1: 0, r2: 3, c2: 1 } })).toBe(true);
    // 可见行 甲(3) / 丙(2) 升序 → 丙在行 1，甲在行 3；隐藏的第 3 行乙(1) 不动
    expect(colValues(S2, 0, 1, 3)).toEqual(['丙', '乙', '甲']);
  });
});

describe('筛选：store 动作', () => {
  it('自动筛选：单格取当前区域、条件求值、隐藏行、清除', async () => {
    const { S } = await loadStore();
    seed(S, [
      ['城市', '月份', '金额'],
      ['北京', '2026/1/5', '120'],
      ['上海', '2026/2/10', '80'],
      ['北京', '2026/3/15', '200'],
      ['广州', '2026/4/20', '150'],
    ]);
    // 无选区数据块 → 失败
    const { S: S0 } = await loadStore();
    S0.addSheet('空');
    S0.selectCell(5, 5);
    expect(S0.toggleAutoFilter()).toBe(false);
    expect(S0.ui.toast).toContain('数据区域');

    // 单格取当前区域
    S.selectCell(1, 1);
    expect(S.toggleAutoFilter()).toBe(true);
    expect(S.state.filter).toEqual({ kind: 'auto', r1: 0, c1: 0, r2: 4, c2: 2, criteria: {} });
    expect(Object.keys(S.filterHiddenRows.value)).toEqual([]);

    // 可选值（去重、按显示文本排序、带计数、空白排最后）
    expect(S.filterColumnValues(0)).toEqual([
      { value: '北京', count: 2 },
      { value: '广州', count: 1 },
      { value: '上海', count: 1 },
    ]);
    expect(S.filterColumnValues(9)).toEqual([]);

    // 文本条件：包含「北」→ 只留北京两行
    expect(S.setFilterCriterion(0, { type: 'text', op: 'contains', text: '北' })).toBe(true);
    expect(S.filterHiddenRows.value).toEqual({ 2: true, 4: true });
    expect(S.hiddenRowMap.value).toMatchObject({ 2: true, 4: true });

    // 值条件：上海 / 广州
    expect(S.setFilterCriterion(0, { type: 'values', values: ['上海', '广州'] })).toBe(true);
    expect(S.filterHiddenRows.value).toEqual({ 1: true, 3: true });

    // 数字条件：金额 > 100
    S.clearFilterColumn(0);
    expect(S.setFilterCriterion(2, { type: 'number', op: 'gt', v1: 100 })).toBe(true);
    expect(S.filterHiddenRows.value).toEqual({ 2: true });
    // 与日期条件组合（AND）
    expect(S.setFilterCriterion(1, { type: 'date', op: 'ge', v1: '2026-03-01' })).toBe(true);
    expect(S.filterHiddenRows.value).toEqual({ 1: true, 2: true });

    // 清除一列
    expect(S.clearFilterColumn(1)).toBe(true);
    expect(S.filterHiddenRows.value).toEqual({ 2: true });

    // 前 10 项：只留金额最大的 1 项（含并列）
    S.clearFilterColumn(2);
    expect(S.setFilterCriterion(2, { type: 'top10', n: 1, bottom: false })).toBe(true);
    expect(S.filterHiddenRows.value).toEqual({ 1: true, 2: true, 4: true });
    expect(S.setFilterCriterion(2, { type: 'top10', n: 1, bottom: true })).toBe(true);
    expect(S.filterHiddenRows.value).toEqual({ 1: true, 3: true, 4: true });

    // 非法条件被拒绝，原条件保持
    expect(S.setFilterCriterion(2, { type: 'number', op: 'gt', v1: 'x' })).toBe(false);
    expect(S.setFilterCriterion(9, { type: 'text', op: 'empty' })).toBe(false);
    expect(S.state.filter.criteria[2]).toMatchObject({ type: 'top10', bottom: true });
    expect(S.setFilterCriterion(2, null)).toBe(true);
    expect(S.filterHiddenRows.value).toEqual({});

    // 再次 toggle 清除筛选
    expect(S.toggleAutoFilter()).toBe(true);
    expect(S.state.filter).toBeNull();
    expect(S.filterHiddenRows.value).toEqual({});
    expect(S.ui.toast).toContain('已清除筛选');
  });

  it('筛选与手动隐藏行叠加、筛选存档清洗与恢复', async () => {
    const { S, storage } = await loadStore();
    seed(S, [
      ['名', '数'],
      ['a', '3'],
      ['b', '2'],
      ['c', '1'],
    ]);
    S.hideRows(3, 3); // 手动隐藏第 4 行（c）
    S.selectCell(0, 0);
    S.toggleAutoFilter();
    S.setFilterCriterion(1, { type: 'number', op: 'ge', v1: 2 });
    expect(S.hiddenRowMap.value).toEqual({ 3: true });
    // 清除筛选后手动隐藏仍在
    S.clearFilter();
    expect(S.filterHiddenRows.value).toEqual({});
    expect(S.hiddenRowMap.value).toEqual({ 3: true });

    // 设置条件并落盘
    S.toggleAutoFilter();
    S.setFilterCriterion(1, { type: 'number', op: 'ge', v1: 2 });
    expect(S.flushSave()).toBe(true);
    const saved = storage.getItem(KEY);

    // 恢复：筛选保留
    const { S: R } = await loadStore({ [KEY]: saved });
    expect(R.state.filter).toMatchObject({ kind: 'auto', r1: 0, c1: 0, r2: 3, c2: 1, criteria: { 1: { type: 'number', op: 'ge', v1: 2 } } });
    expect(R.filterHiddenRows.value).toEqual({ 3: true });

    // 存档清洗：非法筛选被丢弃，越界条件列与非法条件被丢弃
    const bad = JSON.parse(saved);
    bad.sheets[activeIndex(bad)].filter = { kind: 'auto', r1: 0, c1: 0, r2: 9999, c2: 1, criteria: {} };
    const { S: B } = await loadStore({ [KEY]: JSON.stringify(bad) });
    expect(B.state.filter).toBeNull();
    const bad2 = JSON.parse(saved);
    bad2.sheets[activeIndex(bad2)].filter.criteria = { 1: { type: 'weird' }, 0: { type: 'text', op: 'equals', text: 'a' }, 7: { type: 'text', op: 'empty' } };
    const { S: C } = await loadStore({ [KEY]: JSON.stringify(bad2) });
    expect(C.state.filter.criteria).toEqual({ 0: { type: 'text', op: 'equals', text: 'a' } });
  });

  it('筛选变更自动落盘：开启 / 设条件 / 清除自动筛选与高级筛选无需手动 flushSave，刷新后仍生效', async () => {
    const waitSave = () => new Promise((r) => setTimeout(r, 560));
    const { S, storage } = await loadStore();
    seed(S, [['名', '数'], ['a', '3'], ['b', '2'], ['c', '1']]);

    // 开启自动筛选 + 设条件：不手动 flushSave，防抖到期后应已写入存档
    S.toggleAutoFilter();
    S.setFilterCriterion(1, { type: 'number', op: 'ge', v1: 2 });
    await waitSave();
    const savedRaw = storage.getItem(KEY);
    const saved = JSON.parse(savedRaw);
    expect(saved.sheets[activeIndex(saved)].filter).toMatchObject({ kind: 'auto', r1: 0, c1: 0, r2: 3, c2: 1, criteria: { 1: { type: 'number', op: 'ge', v1: 2 } } });

    // 清除筛选也会落盘（存档里不再有 filter）
    S.clearFilter();
    await waitSave();
    const cleared = JSON.parse(storage.getItem(KEY));
    expect(cleared.sheets[activeIndex(cleared)].filter).toBeUndefined();

    // 从「带自动筛选」的存档恢复：筛选与隐藏行保留
    const { S: R } = await loadStore({ [KEY]: savedRaw });
    expect(R.state.filter).toMatchObject({ kind: 'auto' });
    expect(R.filterHiddenRows.value).toEqual({ 3: true });

    // 高级筛选（原区域筛选）：自动保存
    const { S: A, storage: st2 } = await loadStore();
    seed(A, [['名', '数'], ['a', '3'], ['b', '2'], ['c', '1']]);
    A.setRaw(0, 4, '数');
    A.setRaw(1, 4, '>=2');
    A.selectCell(0, 0);
    A.moveSelection(3, 1, true);
    expect(A.applyAdvancedFilter({ criteriaRange: 'E1:E2' })).toBe(true);
    await waitSave();
    const adv = JSON.parse(st2.getItem(KEY));
    expect(adv.sheets[activeIndex(adv)].filter).toMatchObject({ kind: 'advanced', r1: 0, c1: 0, r2: 3, c2: 1, cr1: 0, cc1: 4, cr2: 1, cc2: 4 });
    const { S: AR } = await loadStore({ [KEY]: st2.getItem(KEY) });
    expect(AR.state.filter).toMatchObject({ kind: 'advanced' });
    expect(AR.filterHiddenRows.value).toEqual({ 3: true });
  });

  it('高级筛选：原区域筛选（AND / OR、通配符、比较符）与复制到目标位置', async () => {
    const { S } = await loadStore();
    seed(S, [
      ['姓名', '部门', '金额'],
      ['张三', '销售', '120'],
      ['李四', '财务', '80'],
      ['王五', '销售', '300'],
      ['赵六', '财务', '150'],
    ]);
    // 条件区域放在 E1:F3：部门=销售 AND 金额>100，或 部门=财务 AND 金额>=150
    S.setRaw(0, 4, '部门');
    S.setRaw(0, 5, '金额');
    S.setRaw(1, 4, '销售');
    S.setRaw(1, 5, '>100');
    S.setRaw(2, 4, '财务');
    S.setRaw(2, 5, '>=150');

    S.selectCell(0, 0);
    S.moveSelection(4, 2, true);
    expect(S.applyAdvancedFilter({ criteriaRange: 'E1:F3' })).toBe(true);
    expect(S.state.filter).toMatchObject({ kind: 'advanced', r1: 0, c1: 0, r2: 4, c2: 2, cr1: 0, cc1: 4, cr2: 2, cc2: 5 });
    expect(S.filterHiddenRows.value).toEqual({ 2: true }); // 李四 80 被隐藏
    expect(S.ui.toast).toContain('已应用高级筛选');

    // 非法地址 / 与数据区重叠
    expect(S.applyAdvancedFilter({ criteriaRange: 'ZZ99' })).toBe(false);
    expect(S.ui.toast).toContain('条件区域');
    expect(S.applyAdvancedFilter({ criteriaRange: 'A1:B2' })).toBe(false);
    expect(S.ui.toast).toContain('重叠');

    // 复制到 H1（不隐藏原区域；可一步撤销）
    S.clearFilter();
    expect(S.applyAdvancedFilter({ criteriaRange: 'E1:F3', copyTo: 'H1' })).toBe(true);
    expect(S.state.filter).toBeNull();
    expect(S.filterHiddenRows.value).toEqual({});
    expect(S.state.cells.H1.raw).toBe('姓名');
    expect(S.state.cells.I1.raw).toBe('部门');
    expect(S.state.cells.J1.raw).toBe('金额');
    expect(colValues(S, 7, 1, 3)).toEqual(['张三', '王五', '赵六']);
    expect(colValues(S, 9, 1, 3)).toEqual(['120', '300', '150']);
    expect(S.state.cells.H5).toBeUndefined();
    expect(S.ui.toast).toContain('3 条');
    expect(S.ui.toast).toContain('H1');
    expect(S.undo()).toBe(true);
    expect(S.state.cells.H1).toBeUndefined();

    // 目标与数据区重叠 / 非法复制地址 / 复制地址不是单格
    expect(S.applyAdvancedFilter({ criteriaRange: 'E1:F3', copyTo: 'A1' })).toBe(false);
    expect(S.ui.toast).toContain('重叠');
    expect(S.applyAdvancedFilter({ criteriaRange: 'E1:F3', copyTo: 'H1:H2' })).toBe(false);
    expect(S.applyAdvancedFilter({ criteriaRange: 'E1:F3', copyTo: 'ZZ99' })).toBe(false);
    expect(S.state.cells.H1).toBeUndefined();
  });

  it('行列增删时筛选范围、条件列与高级筛选条件区域跟着调整', async () => {
    const { S } = await loadStore();
    seed(S, [
      ['名', '数', '备注'],
      ['a', '1', 'x'],
      ['b', '2', 'y'],
      ['c', '3', 'z'],
    ]);
    S.selectCell(0, 0);
    S.toggleAutoFilter();
    S.setFilterCriterion(1, { type: 'number', op: 'ge', v1: 2 });
    expect(S.filterHiddenRows.value).toEqual({ 1: true });

    // 在表头上方插入一行：筛选范围整体下移，条件列不变
    S.insertRows(0, 1);
    expect(S.state.filter).toMatchObject({ r1: 1, c1: 0, r2: 4, c2: 2 });
    expect(S.state.filter.criteria[1]).toEqual({ type: 'number', op: 'ge', v1: 2 });
    expect(S.filterHiddenRows.value).toEqual({ 2: true });

    // 删除第 2 行（原表头）：筛选范围收缩
    S.deleteRows(1, 1);
    expect(S.state.filter).toMatchObject({ r1: 1, r2: 3 });
    expect(S.filterHiddenRows.value).toEqual({});

    // 在「数」列左侧插入一列：条件列右移到第 2 列
    S.insertCols(1, 1);
    expect(S.state.filter).toMatchObject({ c1: 0, c2: 3 });
    expect(S.state.filter.criteria[2]).toBeDefined();
    expect(S.state.filter.criteria[1]).toBeUndefined();

    // 删除带条件的列：条件被丢弃
    S.deleteCols(2, 1);
    expect(S.state.filter.criteria).toEqual({});

    // 行删到不足两行：筛选被清除
    S.deleteRows(2, 2);
    expect(S.state.filter).toBeNull();

    // 高级筛选：条件区域跟着行列增删移动；条件区域被删空则筛选清除
    const { S: S2 } = await loadStore();
    seed(S2, [
      ['姓名', '部门'],
      ['张三', '销售'],
      ['李四', '财务'],
    ]);
    S2.setRaw(0, 5, '部门');
    S2.setRaw(1, 5, '销售');
    S2.selectCell(0, 0);
    S2.moveSelection(2, 1, true);
    expect(S2.applyAdvancedFilter({ criteriaRange: 'F1:F2' })).toBe(true);
    expect(S2.filterHiddenRows.value).toEqual({ 2: true });
    S2.insertRows(0, 1);
    expect(S2.state.filter).toMatchObject({ r1: 1, r2: 3, cr1: 1, cr2: 2, cc1: 5 });
    expect(S2.filterHiddenRows.value).toEqual({ 3: true });
    // 删除原表头行：数据区还剩两行，条件区域缩成只剩字段名一行（无条件下全部匹配）
    S2.deleteRows(1, 1);
    expect(S2.state.filter).toMatchObject({ r1: 1, r2: 2, cr1: 1, cr2: 1 });
    expect(S2.filterHiddenRows.value).toEqual({});
    // 再删一行，数据区不足两行：筛选被清除
    S2.deleteRows(2, 1);
    expect(S2.state.filter).toBeNull();
  });

  it('自定义序列的保存、去重、删除与持久化', async () => {
    const { S, storage } = await loadStore();
    expect(S.addCustomList('低,中,高')).toBe(0);
    expect(S.state.customLists).toEqual([['低', '中', '高']]);
    expect(S.addCustomList('低，中、高')).toBe(0); // 重复不新增
    expect(S.addCustomList('只有一项')).toBe(-1);
    expect(S.addCustomList('甲\n乙\n丙')).toBe(1);
    expect(S.state.customLists.length).toBe(2);
    expect(S.flushSave()).toBe(true);
    const saved = storage.getItem(KEY);
    const { S: R } = await loadStore({ [KEY]: saved });
    expect(R.state.customLists).toEqual([['低', '中', '高'], ['甲', '乙', '丙']]);
    expect(R.removeCustomList(0)).toBe(true);
    expect(R.state.customLists).toEqual([['甲', '乙', '丙']]);
    expect(R.removeCustomList(9)).toBe(false);
    expect(R.undo()).toBe(true);
    expect(R.state.customLists.length).toBe(2);
  });
});
