import { describe, it, expect } from 'vitest';
import { moveFormulaRefs, translateFormula } from '../src/core/engine/index.js';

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
  mod.addSheet('移动测试');
  mod.resetTransient();
  return { S: mod, storage };
}

describe('拖拽移动单元格区域：公式引用与 store 动作', () => {
  it('moveFormulaRefs：源区域内引用跟随移动（含绝对引用与整块区域），部分重叠与非引用不动', () => {
    const src = { r1: 0, c1: 0, r2: 1, c2: 0 }; // A1:A2
    expect(moveFormulaRefs('=A1+B1', src, 2, 1)).toBe('=B3+B1');
    expect(moveFormulaRefs('=$A$2*2', src, 2, 1)).toBe('=$B$4*2');
    expect(moveFormulaRefs('=SUM(A1:A2)', src, 2, 1)).toBe('=SUM(B3:B4)');
    expect(moveFormulaRefs('=SUM(A1:A3)', src, 2, 1)).toBe('=SUM(A1:A3)'); // 部分重叠不动
    expect(moveFormulaRefs('="A1"&A1', src, 2, 1)).toBe('="A1"&B3');
    expect(moveFormulaRefs('=C1', src, 2, 1)).toBe('=C1');
    expect(moveFormulaRefs('A1', src, 2, 1)).toBe('A1');
    expect(translateFormula('=A1+$B$2', 3, 2)).toBe('=C4+$B$2');
  });

  it('moveRange 移动内容与样式、覆盖目标、清空源、选区跟随，一步撤销重做', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, '甲'); S.setRaw(1, 0, '乙'); S.setRaw(2, 2, '丙'); S.setRaw(0, 1, '旧');
    S.setStyle(0, 0, { bold: true });
    S.selectCell(0, 0); S.ui.focus.r = 1;
    expect(S.moveRange(0, 0, 1, 0, 2, 1)).toBe(true);
    expect(S.state.cells.A1).toBeUndefined();
    expect(S.state.cells.A2).toBeUndefined();
    expect(S.state.cells.B3).toEqual({ raw: '甲', style: { bold: true } });
    expect(S.state.cells.B4).toEqual({ raw: '乙' });
    expect(S.state.cells.C3).toEqual({ raw: '丙' }); // 目标位置已有内容会被覆盖掉（B3 覆盖），此处 C3 未受影响
    expect(S.ui.anchor).toMatchObject({ r: 2, c: 1 });
    expect(S.ui.focus).toMatchObject({ r: 3, c: 1 });
    S.undo();
    expect(S.state.cells.A1).toEqual({ raw: '甲', style: { bold: true } });
    expect(S.state.cells.B3).toBeUndefined();
    S.redo();
    expect(S.state.cells.B3.raw).toBe('甲');
  });

  it('目标区域覆盖与重叠源区、越界拒绝、零位移不记历史', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, '1'); S.setRaw(0, 1, '2'); S.setRaw(1, 0, '3'); S.setRaw(1, 1, '4'); S.setRaw(0, 2, 'X');
    expect(S.moveRange(0, 0, 1, 1, 0, 0)).toBe(false);
    expect(S.moveRange(0, 0, 1, 1, -1, 0)).toBe(false);
    expect(S.moveRange(0, 0, 1, 1, 0, 51)).toBe(false);
    expect(S.state.cells.A1.raw).toBe('1');
    // 与源区部分重叠的移动：整块右移一列
    expect(S.moveRange(0, 0, 1, 1, 0, 1)).toBe(true);
    expect(S.state.cells.A1).toBeUndefined();
    expect(S.state.cells.B1.raw).toBe('1');
    expect(S.state.cells.B2.raw).toBe('3');
    expect(S.state.cells.C1.raw).toBe('2');
    expect(S.state.cells.C2.raw).toBe('4');
    S.undo();
    expect(S.state.cells.A1.raw).toBe('1');
    expect(S.state.cells.C1.raw).toBe('X');
  });

  it('被移动格公式按偏移平移，其他格公式引用跟随，公式结果随之重算', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, '2'); S.setRaw(1, 0, '3');
    S.setRaw(0, 1, '=A1*10'); // B1
    S.setRaw(2, 3, '=SUM(A1:A2)+$A$1'); // D3
    expect(S.results.value.D3.value).toBe(7);
    // 把 A1:A2 移到 C4:C5
    expect(S.moveRange(0, 0, 1, 0, 3, 2)).toBe(true);
    expect(S.state.cells.B1.raw).toBe('=C4*10'); // 未移动的公式引用跟随到新位置
    expect(S.state.cells.D3.raw).toBe('=SUM(C4:C5)+$C$4');
    expect(S.results.value.D3.value).toBe(7);
    expect(S.results.value.B1.value).toBe(20);
    S.undo();
    expect(S.state.cells.B1.raw).toBe('=A1*10');
    expect(S.state.cells.D3.raw).toBe('=SUM(A1:A2)+$A$1');
  });

  it('合并区随源区域移动，目标处相交的合并区被清除；存档持久化', async () => {
    const { S, storage } = await loadStore();
    S.setRaw(0, 0, '标题');
    expect(S.mergeCells(0, 0, 0, 1)).toBe(true);
    S.mergeCells(3, 0, 3, 1);
    expect(S.moveRange(0, 0, 0, 1, 3, 0)).toBe(true);
    expect(S.state.merges).toEqual([{ r1: 3, c1: 0, r2: 3, c2: 1 }]);
    expect(S.state.cells.A4.raw).toBe('标题');
    expect(S.mergeAt(3, 1)).toEqual({ r1: 3, c1: 0, r2: 3, c2: 1 });
    S.flushSave();
    const saved = JSON.parse(storage.getItem('gezhi.workbook.v2'));
    const sheet = saved.sheets.find((s) => s.name === '移动测试');
    expect(sheet.cells.A4.raw).toBe('标题');
    expect(sheet.merges.length).toBe(1);
    S.undo();
    expect(S.state.merges.length).toBe(2);
    expect(S.state.cells.A1.raw).toBe('标题');
    S.redo();
    expect(S.state.merges.length).toBe(1);
    expect(S.state.cells.A4.raw).toBe('标题');
  });
});
