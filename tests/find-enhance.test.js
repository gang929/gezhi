import { describe, it, expect } from 'vitest';
import { countOccurrences, replaceOccurrences, scanCells, isFormulaCell } from '../src/core/find.js';

let store;
async function loadStore(seed = {}) {
  const map = new Map(Object.entries(seed));
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
  globalThis.localStorage = storage;
  if (store) store.resetTransient();
  const mod = await import('../src/stores/workbook.js');
  store = mod;
  mod.initWorkbook();
  mod.addSheet('查找增强');
  mod.resetTransient();
  return { S: mod, storage };
}

describe('查找增强：通配符与正则纯函数', () => {
  it('通配符：* / ? / ~ 转义、整格匹配、忽略与区分大小写、不重叠与字面量替换', () => {
    expect(countOccurrences('axxb', 'a*b', { wildcard: true })).toBe(1);
    expect(countOccurrences('ab', 'a*b', { wildcard: true })).toBe(1);
    expect(countOccurrences('aXb', 'a?b', { wildcard: true })).toBe(1);
    expect(countOccurrences('ab', 'a?b', { wildcard: true })).toBe(0);
    expect(countOccurrences('a*b', 'a~*b', { wildcard: true })).toBe(1);
    expect(countOccurrences('axxb', 'a~*b', { wildcard: true })).toBe(0);
    expect(countOccurrences('a~b', 'a~~b', { wildcard: true })).toBe(1);
    expect(countOccurrences('axb', 'a.b', { wildcard: true })).toBe(0);
    expect(countOccurrences('a.b', 'a.b', { wildcard: true })).toBe(1);
    expect(countOccurrences('Axxb', 'a*b', { wildcard: true })).toBe(1);
    expect(countOccurrences('Axxb', 'a*b', { wildcard: true, caseSensitive: true })).toBe(0);
    expect(countOccurrences('abc', 'a*c', { wildcard: true, wholeCell: true })).toBe(1);
    expect(countOccurrences('xabcx', 'a*c', { wildcard: true, wholeCell: true })).toBe(0);
    const r = replaceOccurrences('a1b22', 'a*b', '[$&]', { wildcard: true });
    expect(r).toEqual({ raw: '[$&]22', count: 1, changed: true });
    expect(scanCells({ A1: { raw: 'cat' }, A2: { raw: 'car' } }, 'ca?', { wildcard: true }).map((h) => h.key)).toEqual(['A1', 'A2']);
  });

  it('正则：匹配、大小写、整格、替换按字面量、非法正则不匹配', () => {
    expect(countOccurrences('abc123def', '[0-9]+', { regex: true })).toBe(1);
    expect(countOccurrences('ABC', 'abc', { regex: true })).toBe(1);
    expect(countOccurrences('ABC', 'abc', { regex: true, caseSensitive: true })).toBe(0);
    expect(countOccurrences('abc123', 'abc\\d+', { regex: true, wholeCell: true })).toBe(1);
    expect(countOccurrences('xabc123', 'abc\\d+', { regex: true, wholeCell: true })).toBe(0);
    expect(countOccurrences('abc', '(', { regex: true })).toBe(0);
    expect(replaceOccurrences('abc', '(', 'x', { regex: true })).toEqual({ raw: 'abc', count: 0, changed: false });
    expect(replaceOccurrences('a1b2', '([a-z])(\\d)', '$2$1', { regex: true })).toEqual({ raw: '$2$1$2$1', count: 2, changed: true });
    expect(countOccurrences('aaa', 'a*', { regex: true })).toBe(1); // 零长度后继匹配忽略
  });

  it('内容类型：公式原文与显示结果；results 不可替换；纯函数默认口径不变', () => {
    const cells = { A1: { raw: '预算' }, A2: { raw: '=SUM(A1:A1)+1' }, B1: { raw: '12.5' } };
    expect(isFormulaCell(cells.A2)).toBe(true);
    expect(isFormulaCell(cells.A1)).toBe(false);
    expect(scanCells(cells, '预算').map((h) => h.key)).toEqual(['A1']); // 默认 values
    expect(scanCells(cells, 'A1', { content: 'formulas' }).map((h) => h.key)).toEqual(['A2']);
    expect(replaceOccurrences('=SUM(A1:A1)', 'A1', 'B1', { content: 'formulas' })).toEqual({ raw: '=SUM(B1:B1)', count: 2, changed: true });
    expect(replaceOccurrences('=SUM(A1)', 'SUM', 'X')).toEqual({ raw: '=SUM(A1)', count: 0, changed: false });
    const results = { A1: { value: '预算' }, A2: { value: 3 }, B1: { value: 12.5 } };
    expect(scanCells(cells, '3', { content: 'results', results }).map((h) => h.key)).toEqual(['A2']);
    expect(scanCells(cells, '12.5', { content: 'results', results }).map((h) => h.key)).toEqual(['B1']);
    expect(countOccurrences('12.5', '12.5', { content: 'results' })).toBe(0);
    expect(replaceOccurrences('12.5', '12', '9', { content: 'results' })).toEqual({ raw: '12.5', count: 0, changed: false });
  });

  it('结果内容：显示文本不命中时按底层值匹配（5828 命中 ¥5,828.00），整格匹配同样适用', () => {
    const cells = {
      A1: { raw: '=SUM(B2:B6)', style: { fmt: 'currency' } },
      B1: { raw: '=1/2', style: { fmt: 'percent' } },
      C1: { raw: '合计 ¥5,828.00' },
    };
    const results = { A1: { value: 5828 }, B1: { value: 0.5 }, C1: { value: '合计 ¥5,828.00' } };
    const keys = (q, extra = {}) => scanCells(cells, q, { content: 'results', results, ...extra }).map((h) => h.key);
    expect(keys('5828')).toEqual(['A1']); // 底层数值
    expect(keys('5,828')).toEqual(['A1', 'C1']); // A1 按底层值文本、C1 按显示文本
    expect(keys('¥5,828.00')).toEqual(['A1', 'C1']); // A1 按显示文本
    expect(keys('5828', { wholeCell: true })).toEqual(['A1']);
    expect(keys('¥5,828.00', { wholeCell: true })).toEqual(['A1']);
    expect(keys('0.5')).toEqual(['B1']); // 底层数值
    expect(keys('50%')).toEqual(['B1']); // 显示文本
    expect(scanCells(cells, '5828', { content: 'values' })).toEqual([]); // 默认「值」仍只查常量原文
  });
});

describe('查找增强：store 模式、范围、内容、跨表与历史', () => {
  it('wildcard / regex 互斥、非法选项拒绝、非法正则无命中', async () => {
    const { S } = await loadStore();
    S.openFind('find');
    S.setFindQuery('a*b');
    expect(S.findHits.value.length).toBe(0);
    expect(S.setFindOption('wildcard', true)).toBe(true);
    expect(S.find.wildcard).toBe(true);
    expect(S.find.regex).toBe(false);
    S.setRaw(0, 0, 'axxb');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1']);
    expect(S.setFindOption('regex', true)).toBe(true);
    expect(S.find.regex).toBe(true);
    expect(S.find.wildcard).toBe(false);
    S.setFindQuery('(');
    expect(S.findHits.value).toEqual([]);
    expect(S.setFindOption('regex', false)).toBe(true);
    expect(S.find.regex).toBe(false);
    expect(S.find.wildcard).toBe(false);
    expect(S.setFindOption('bogus', true)).toBe(false);
    expect(S.setFindScope('bogus')).toBe(false);
    expect(S.setFindContent('bogus')).toBe(false);
  });

  it('选区范围固定为捕获时矩形，定位与替换不扩大范围；重选范围重新捕获', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, 'a'); S.setRaw(1, 0, 'a'); S.setRaw(2, 0, 'a'); S.setRaw(0, 3, 'a');
    S.openFind('replace');
    S.selectCell(0, 0);
    S.ui.focus.r = 1; // A1:A2
    expect(S.setFindScope('selection')).toBe(true);
    expect(S.find.range).toMatchObject({ r1: 0, c1: 0, r2: 1, c2: 0 });
    S.setFindQuery('a');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'A2']);
    S.selectCell(0, 0); // 命中格成为游标（范围快照仍是 A1:A2）
    S.setFindReplacement('b');
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('b');
    expect(S.ui.anchor).toMatchObject({ r: 1, c: 0 }); // 选区收缩后范围仍是 A1:A2
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A2']);
    expect(S.replaceAllMatches()).toBe(true);
    expect(S.state.cells.A3.raw).toBe('a');
    expect(S.state.cells.D1.raw).toBe('a');
    expect(S.state.cells.A2.raw).toBe('b');
    expect(S.setFindScope('selection')).toBe(true); // 重新捕获当前单格 A2
    expect(S.find.range).toMatchObject({ r1: 1, c1: 0, r2: 1, c2: 0 });
    expect(S.findHits.value).toEqual([]);
  });

  it('公式原文 / 结果内容切换；结果内容时替换按钮禁用', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, '2');
    S.setRaw(0, 1, '=A1*10');
    S.openFind('replace');
    S.setFindQuery('A1');
    expect(S.findHits.value.length).toBe(0);
    expect(S.setFindContent('formulas')).toBe(true);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B1']);
    S.setFindReplacement('$A$1');
    expect(S.replaceAllMatches()).toBe(true);
    expect(S.state.cells.B1.raw).toBe('=$A$1*10');
    S.setFindQuery('20');
    expect(S.findHits.value.length).toBe(0);
    expect(S.setFindContent('results')).toBe(true);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B1']); // =$A$1*10 显示 20
    expect(S.canReplace.value).toBe(false);
    expect(S.replaceAllMatches()).toBe(false);
    expect(S.findResults.value.items[0]).toMatchObject({ address: 'B1', text: '20' });
  });

  it('默认按「结果内容」查找：公式计算结果与底层数值直接命中；切到「值」只查常量原文、「公式原文」查公式文本', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, '2');
    S.setRaw(0, 1, '=A1*10');
    S.openFind('find');
    expect(S.find.content).toBe('results'); // 默认按最终显示的数据查找
    S.setFindQuery('20');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B1']);
    expect(S.findStep(1)).toBe(true);
    expect(S.findIndex.value).toBe(0);
    // 结果内容也能用底层数值查到；查看单个命中时每次「下一个」都还在该格
    S.setFindQuery('2');
    expect(S.findHits.value.map((h) => h.key)).toContain('B1');
    S.setFindQuery('不存在');
    expect(S.findHits.value).toEqual([]);
    // 切到「值（常量原文）」：公式计算结果不再命中
    expect(S.setFindContent('values')).toBe(true);
    S.setFindQuery('20');
    expect(S.findHits.value).toEqual([]);
    expect(S.findStatus.value).toBe('未找到匹配项');
    // 公式文本只在「公式原文」内容下命中
    S.setFindQuery('A1*10');
    expect(S.findHits.value).toEqual([]);
    expect(S.setFindContent('formulas')).toBe(true);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B1']);
  });

  it('默认「结果内容」；进入替换模式自动切到「值（常量原文）」，手动选回结果内容时替换禁用', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, '=1+1');
    S.setRaw(0, 1, '2');
    S.openFind('find');
    expect(S.find.content).toBe('results');
    S.setFindQuery('2');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'B1']);
    // 切到替换模式：内容自动切到「值」，只剩常量 B1 命中，可替换
    S.setFindMode('replace');
    expect(S.find.content).toBe('values');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B1']);
    expect(S.canReplace.value).toBe(true);
    // 替换模式下手动选回结果内容：可查看命中，但不能替换
    expect(S.setFindContent('results')).toBe(true);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'B1']);
    expect(S.canReplace.value).toBe(false);
    // 关闭后在替换模式重新打开（Ctrl+H）：同样自动切回「值」
    S.closeFind();
    S.openFind('replace');
    expect(S.find.content).toBe('values');
    // 查找 / 替换模式切换时只改模式，不动查询词
    expect(S.find.query).toBe('2');
  });

  it('整个工作簿：命中带表名、findStep 自动切表、全部替换跨表一步撤销、结果列表摘要', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, '预算'); S.setRaw(1, 0, '预算表');
    const id1 = S.state.activeSheetId;
    S.addSheet('第二表');
    const id2 = S.state.activeSheetId;
    expect(id2).not.toBe(id1);
    S.setRaw(0, 1, '预算');
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B1']); // 当前表（第二表）
    expect(S.setFindScope('workbook')).toBe(true);
    const hits = S.findHits.value;
    // 示例工作簿「工作表1」里也有两格含「预算」，整个工作簿共 3 张表 5 个命中
    expect(hits.map((h) => h.sheetName)).toEqual(['工作表1', '工作表1', '查找增强', '查找增强', '第二表']);
    expect(hits.map((h) => h.key)).toEqual(['B1', 'F2', 'A1', 'A2', 'B1']);
    expect(S.findStatus.value).toBe('共 5 个单元格（跨 3 张表）');
    // 从结果列表跳到第 3 项（跨表到第二张表 A1），再逐步向后
    expect(S.jumpFindHit(2)).toBe(true);
    expect(S.state.activeSheetId).toBe(id1);
    expect(S.ui.anchor).toMatchObject({ r: 0, c: 0 });
    expect(S.findIndex.value).toBe(2);
    S.findStep(1);
    expect(S.state.activeSheetId).toBe(id1);
    expect(S.ui.anchor).toMatchObject({ r: 1, c: 0 });
    S.findStep(1);
    expect(S.state.activeSheetId).toBe(id2);
    expect(S.ui.anchor).toMatchObject({ r: 0, c: 1 });
    // 结果列表：地址、表名、文本、当前项
    const list = S.findResults.value;
    expect(list.total).toBe(5);
    expect(list.items[2]).toMatchObject({ sheetName: '查找增强', address: 'A1', text: '预算', current: false });
    expect(list.items[4]).toMatchObject({ sheetName: '第二表', address: 'B1', text: '预算', current: true });
    // 点列表项跨表定位回第 3 项
    expect(S.jumpFindHit(2)).toBe(true);
    expect(S.state.activeSheetId).toBe(id1);
    expect(S.ui.anchor).toMatchObject({ r: 0, c: 0 });
    // 全部替换跨表一次撤销
    expect(S.replaceAllMatches()).toBe(true);
    expect(S.state.sheets.find((s) => s.id === id1).cells.A1.raw).toBe('开支');
    expect(S.state.sheets.find((s) => s.id === id1).cells.A2.raw).toBe('开支表');
    expect(S.state.sheets.find((s) => s.id === id2).cells.B1.raw).toBe('开支');
    expect(S.findStatus.value).toBe('已替换 5 个单元格（5 处）');
    expect(S.state.sheets[0].cells.B1.raw).toBe('开支 (¥)');
    S.undo();
    expect(S.state.sheets.find((s) => s.id === id1).cells.A1.raw).toBe('预算');
    expect(S.state.sheets.find((s) => s.id === id2).cells.B1.raw).toBe('预算');
    expect(S.state.sheets[0].cells.B1.raw).toBe('预算 (¥)');
  });

  it('查找历史：去重、最新在前、上限 10、选用、清空；resetTransient 清空；不写入存档', async () => {
    const { S, storage } = await loadStore();
    S.openFind('find');
    S.setFindQuery('a');
    S.findStep(1); // 无命中也记录
    expect(S.find.history).toEqual(['a']);
    for (let i = 1; i <= 11; i++) S.recordFindHistory('q' + i);
    expect(S.find.history.length).toBe(10);
    expect(S.find.history[0]).toBe('q11');
    expect(S.find.history[9]).toBe('q2');
    expect(S.recordFindHistory('q5')).toBe(true);
    expect(S.find.history[0]).toBe('q5');
    expect(S.find.history.length).toBe(10);
    expect(S.recordFindHistory('q5')).toBe(false);
    expect(S.useFindHistory('q5')).toBe(true);
    expect(S.find.query).toBe('q5');
    expect(S.useFindHistory('不存在')).toBe(false);
    S.flushSave();
    const saved = JSON.parse(storage.getItem('gezhi.workbook.v2'));
    expect(JSON.stringify(saved)).not.toContain('q11');
    expect(S.clearFindHistory()).toBe(true);
    expect(S.find.history).toEqual([]);
    S.recordFindHistory('x');
    S.resetTransient();
    expect(S.find.history).toEqual([]);
    expect(S.find.scope).toBe('sheet');
    expect(S.find.content).toBe('results');
    expect(S.find.wildcard).toBe(false);
    expect(S.find.regex).toBe(false);
  });
});
