import { describe, it, expect } from 'vitest';
import { sanitizeCF, evaluateCF, describeCF, cfRangeLabel } from '../src/core/cf.js';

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
  mod.initWorkbook();
  mod.addSheet('CF测试');
  mod.resetTransient();
  return { S: mod, storage };
}

const resultsOf = (cells) => {
  const out = {};
  for (const k of Object.keys(cells)) {
    const v = cells[k].raw;
    const n = Number(v);
    out[k] = v !== '' && Number.isFinite(n) ? { value: n } : { value: v };
  }
  return out;
};

describe('条件格式：清洗与求值', () => {
  it('sanitizeCF 归一化边界、校验必填项、丢弃无效规则', () => {
    const list = sanitizeCF([
      { r1: 3, c1: 3, r2: 1, c2: 1, type: 'cell', op: 'gt', v1: '10', fill: '#FDF3D8' },
      { r1: 0, c1: 0, r2: 0, c2: 0, type: 'cell', op: 'gt', v1: 'abc', fill: '#fff' },
      { r1: 0, c1: 0, r2: 1, c2: 1, type: 'cell', op: 'between', v1: '1', v2: '', fill: '#fff' },
      { r1: 0, c1: 0, r2: 1, c2: 1, type: 'text', op: 'contains', v1: '  ', fill: '#fff' },
      { r1: 0, c1: 0, r2: 1, c2: 1, type: 'formula', formula: '=A1>1' },
      { r1: 0, c1: 0, r2: 1, c2: 1, type: 'cell', op: 'gt', v1: '1', fill: 'red' },
      null,
    ]);
    expect(list.length).toBe(1);
    expect(list[0]).toMatchObject({ r1: 1, c1: 1, r2: 3, c2: 3, type: 'cell', op: 'gt', v1: '10', fill: '#fdf3d8' });
    expect(list[0].id).toBeTruthy();
    expect(describeCF(list[0])).toBe('大于 10');
    expect(cfRangeLabel(list[0])).toBe('B2:D4');
    expect(describeCF({ type: 'duplicate' })).toBe('重复值');
    expect(describeCF({ type: 'cell', op: 'between', v1: '1', v2: '5' })).toBe('介于 1 与 5');
    expect(describeCF({ type: 'text', op: 'beginsWith', v1: 'A' })).toBe('文本开头是「A」');
    expect(describeCF({ type: 'formula', formula: 'A1>1' })).toBe('公式 =A1>1');
  });

  it('单元格值规则：大于 / 小于等于 / 介于 / 等于 / 不等于，非数值不触发数值比较', () => {
    const cells = { A1: { raw: '5' }, A2: { raw: '10' }, A3: { raw: '20' }, A4: { raw: '文本' }, B1: { raw: '10' } };
    const res = resultsOf(cells);
    const run = (op, v1, v2) => evaluateCF([{ id: 'r', r1: 0, c1: 0, r2: 3, c2: 0, type: 'cell', op, v1, v2, fill: '#ff0' }], cells, res);
    expect(Object.keys(run('gt', '10'))).toEqual(['A3']);
    expect(Object.keys(run('le', '10'))).toEqual(['A1', 'A2']);
    expect(Object.keys(run('between', '5', '10'))).toEqual(['A1', 'A2']);
    expect(Object.keys(run('notBetween', '5', '10'))).toEqual(['A3']);
    expect(Object.keys(run('eq', '10'))).toEqual(['A2']);
    expect(Object.keys(run('ne', '10'))).toEqual(['A1', 'A3', 'A4']);
    expect(Object.keys(run('gt', '0'))).toEqual(['A1', 'A2', 'A3']);
  });

  it('文本规则与重复值规则', () => {
    const cells = { A1: { raw: 'Apple' }, A2: { raw: 'pineapple' }, A3: { raw: 'Banana' }, B1: { raw: 'x' }, B2: { raw: 'X' }, B3: { raw: 'y' } };
    const res = resultsOf(cells);
    const rules = [
      { id: 't1', r1: 0, c1: 0, r2: 2, c2: 0, type: 'text', op: 'contains', v1: 'apple', color: '#b42318' },
      { id: 't2', r1: 0, c1: 0, r2: 2, c2: 0, type: 'text', op: 'beginsWith', v1: 'ban', fill: '#0f0' },
      { id: 'd', r1: 0, c1: 1, r2: 2, c2: 1, type: 'duplicate', bold: true },
    ];
    const out = evaluateCF(rules, cells, res);
    expect(out.A1.color).toBe('#b42318');
    expect(out.A2.color).toBe('#b42318');
    expect(out.A3.fill).toBe('#0f0');
    expect(out.A3.color).toBeUndefined();
    expect(out.B1.bold).toBe(true);
    expect(out.B2.bold).toBe(true);
    expect(out.B3).toBeUndefined();
  });

  it('公式规则按选区左上角相对平移；优先级与「停止如果为真」', () => {
    const cells = { A1: { raw: '1' }, A2: { raw: '7' }, A3: { raw: '3' }, B1: { raw: '20' }, B2: { raw: '2' } };
    const res = resultsOf(cells);
    const formula = evaluateCF([{ id: 'f', r1: 0, c1: 0, r2: 2, c2: 1, type: 'formula', formula: '=A1>5', fill: '#ff0' }], cells, res);
    expect(Object.keys(formula).sort()).toEqual(['A2', 'B1']); // B 列公式变成 =B1>5
    const rules = [
      { id: '1', r1: 0, c1: 0, r2: 2, c2: 0, type: 'cell', op: 'gt', v1: '2', fill: '#111', stopIfTrue: true },
      { id: '2', r1: 0, c1: 0, r2: 2, c2: 0, type: 'cell', op: 'gt', v1: '0', fill: '#222', color: '#333', bold: true },
    ];
    const out = evaluateCF(rules, cells, res);
    expect(out.A1).toEqual({ fill: '#222', color: '#333', bold: true });
    expect(out.A2).toEqual({ fill: '#111' });
    expect(out.A3.fill).toBe('#111');
    expect(out.A3.color).toBeUndefined();
  });
});

describe('条件格式：store 动作、持久化与行列增删', () => {
  it('addCFRule 用当前选区，拒绝无效规则；删除 / 移动 / 停止 / 清除各一步撤销', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, '5'); S.setRaw(1, 0, '15');
    S.selectCell(0, 0); S.ui.focus.r = 1;
    expect(S.addCFRule({ type: 'cell', op: 'gt', v1: '', fill: '#fdf3d8' })).toBe(false);
    expect(S.addCFRule({ type: 'cell', op: 'gt', v1: '10' })).toBe(false); // 缺格式
    expect(S.addCFRule({ type: 'cell', op: 'gt', v1: '10', fill: '#fdf3d8' })).toBe(true);
    expect(S.addCFRule({ type: 'cell', op: 'lt', v1: '20', color: '#b42318' })).toBe(true);
    expect(S.state.cf.length).toBe(2);
    expect(S.state.cf[0]).toMatchObject({ r1: 0, c1: 0, r2: 1, c2: 0, v1: '10' });
    expect(S.cfResults.value.A1).toEqual({ color: '#b42318' });
    expect(S.cfResults.value.A2).toEqual({ fill: '#fdf3d8', color: '#b42318' });

    const [a, b] = S.state.cf.map((r) => r.id);
    expect(S.moveCFRule(a, 1)).toBe(true);
    expect(S.state.cf.map((r) => r.id)).toEqual([b, a]);
    expect(S.cfResults.value.A2).toEqual({ fill: '#fdf3d8', color: '#b42318' });
    expect(S.toggleCFStop(b)).toBe(true);
    expect(S.state.cf[0].stopIfTrue).toBe(true);
    expect(S.cfResults.value.A2).toEqual({ color: '#b42318' });
    S.undo(); S.undo();
    expect(S.state.cf.find((r) => r.id === b).stopIfTrue).toBe(false);
    expect(S.state.cf.map((r) => r.id)).toEqual([a, b]);
    expect(S.removeCFRule(a)).toBe(true);
    expect(S.state.cf.length).toBe(1);
    expect(S.clearCFRules()).toBe(true);
    expect(S.state.cf.length).toBe(0);
    expect(S.activeSheet().cf).toBeUndefined();
    S.undo();
    expect(S.state.cf.length).toBe(1);

    S.addSheet('另一张');
    expect(S.state.cf.length).toBe(0);
  });

  it('存档持久化、旧存档兼容与行列增删调整作用范围', async () => {
    const { S, storage } = await loadStore();
    S.addCFRule({ r1: 2, c1: 1, r2: 4, c2: 2, type: 'cell', op: 'ge', v1: '1', fill: '#dbeafe' });
    S.flushSave();
    const saved = JSON.parse(storage.getItem('gezhi.workbook.v2'));
    expect(saved.sheets.find((s) => s.name === 'CF测试').cf.length).toBe(1);
    const { S: S2, storage: storage2 } = await loadStore({ 'gezhi.workbook.v2': storage.getItem('gezhi.workbook.v2') });
    S2.setActiveSheet(S2.state.sheets.find((s) => s.name === 'CF测试').id);
    expect(S2.state.cf.length).toBe(1);
    expect(S2.state.cf[0]).toMatchObject({ r1: 2, c1: 1, r2: 4, c2: 2 });
    expect(sanitizeCF([{ r1: 0, c1: 0, r2: 0, c2: 0, type: 'duplicate', bold: true }]).length).toBe(1);

    S2.insertRows(0, 1);
    expect(S2.state.cf[0]).toMatchObject({ r1: 3, r2: 5 });
    S2.deleteCols(1, 1);
    expect(S2.state.cf[0]).toMatchObject({ c1: 1, c2: 1 });
    S2.deleteRows(3, 2);
    expect(S2.state.cf[0]).toMatchObject({ r1: 3, r2: 3 });
    S2.deleteRows(3, 1);
    expect(S2.state.cf.length).toBe(0);
    S2.undo();
    expect(S2.state.cf.length).toBe(1);
    S2.addSheet('干净表');
    S2.flushSave();
    const saved2 = JSON.parse(storage2.getItem('gezhi.workbook.v2'));
    expect(saved2.sheets.find((s) => s.name === '干净表').cf).toBeUndefined();
  });
});
