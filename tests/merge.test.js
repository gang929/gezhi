import { describe, it, expect } from 'vitest';
import { readXLSX } from '../src/core/xlsx.js';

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
  mod.addSheet('合并测试');
  mod.resetTransient();
  return { S: mod, storage };
}

describe('合并单元格：store', () => {
  it('合并 / 取消合并 / 再点切换，内容只保留锚点，一步撤销重做', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, '标题'); S.setRaw(0, 1, 'x'); S.setRaw(1, 1, 'y');
    expect(S.mergeCells(0, 0, 1, 1)).toBe(true);
    expect(S.state.merges).toEqual([{ r1: 0, c1: 0, r2: 1, c2: 1 }]);
    expect(S.state.cells.A1.raw).toBe('标题');
    expect(S.state.cells.B1).toBeUndefined();
    expect(S.state.cells.B2).toBeUndefined();
    S.undo();
    expect(S.state.cells.B1.raw).toBe('x');
    S.redo();
    expect(S.state.merges.length).toBe(1);
    S.selectCell(1, 1);
    expect(S.ui.anchor).toMatchObject({ r: 0, c: 0 });
    expect(S.mergeSelection(false)).toBe(true);
    expect(S.state.merges.length).toBe(0);
    expect(S.state.cells.A1.raw).toBe('标题');
  });

  it('拒绝单格、重叠与非法的合并；合并后居中设置对齐；每表独立', async () => {
    const { S } = await loadStore();
    expect(S.mergeCells(2, 2, 2, 2)).toBe(false);
    expect(S.mergeCells(0, 0, 1, 2, true)).toBe(true);
    expect(S.state.cells.A1.style.align).toBe('center');
    expect(S.mergeCells(1, 2, 2, 3)).toBe(false);
    expect(S.mergeCells(1, 3, 2, 4)).toBe(true);
    expect(S.state.merges.length).toBe(2);
    expect(S.sanitizeMerges([{ r1: 1, c1: 1, r2: 0, c2: 0 }, { r1: 0, c1: 0, r2: 0, c2: 0 }, { r1: 0, c1: 0, r2: 0, c2: 1 }, { r1: 0, c1: 1, r2: 1, c2: 1 }, null, { r1: -1, c1: 0, r2: 1, c2: 1 }])).toEqual([{ r1: 0, c1: 0, r2: 1, c2: 1 }]);
    S.addSheet('另一张');
    expect(S.state.merges).toEqual([]);
    S.setActiveSheet(S.state.sheets[1].id);
    expect(S.state.merges.length).toBe(2);
  });

  it('行列增删时合并区移动 / 收缩 / 丢弃；选区扩展与粘贴 / 填充覆盖移除合并', async () => {
    const { S } = await loadStore();
    S.mergeCells(2, 1, 4, 2);
    S.insertRows(0, 1);
    expect(S.state.merges).toEqual([{ r1: 3, c1: 1, r2: 5, c2: 2 }]);
    S.deleteRows(3, 1);
    expect(S.state.merges).toEqual([{ r1: 3, c1: 1, r2: 4, c2: 2 }]);
    S.deleteRows(3, 2);
    expect(S.state.merges).toEqual([]);
    S.undo();
    expect(S.state.merges).toEqual([{ r1: 3, c1: 1, r2: 4, c2: 2 }]);
    expect(S.mergeBounds(4, 2, 4, 2)).toEqual({ r1: 3, c1: 1, r2: 4, c2: 2 });
    S.selectCell(3, 1);
    S.copySelection();
    S.pasteInternal(0, 0);
    expect(S.state.merges.length).toBe(1);
    S.selectCell(0, 0);
    S.setRaw(1, 0, '1'); S.setRaw(2, 0, '2');
    S.ui.anchor.r = 1; S.ui.anchor.c = 0; S.ui.focus.r = 2; S.ui.focus.c = 0;
    S.autoFillTo(3, 0);
    expect(S.state.cells.A4.raw).toBe('3');
  });

  it('存档与 xlsx 往返保留合并；xlsx 读回缺省字段', async () => {
    const { S, storage } = await loadStore();
    S.mergeCells(0, 0, 0, 2);
    S.mergeCells(2, 1, 3, 3);
    S.flushSave();
    const saved = JSON.parse(storage.getItem('gezhi.workbook.v2'));
    expect(saved.sheets.find((s) => s.name === '合并测试').merges.length).toBe(2);
    const { S: S2 } = await loadStore({ 'gezhi.workbook.v2': storage.getItem('gezhi.workbook.v2') });
    S2.setActiveSheet(S2.state.sheets.find((s) => s.name === '合并测试').id);
    expect(S2.state.merges.length).toBe(2);
    S2.selectCell(3, 3);
    expect(S2.ui.anchor).toMatchObject({ r: 2, c: 1 });

    const { bytes } = S.exportXLSX();
    const book = readXLSX(bytes);
    const sh = book.sheets.find((x) => x.name === '合并测试');
    expect(sh.merges).toEqual([{ r1: 0, c1: 0, r2: 0, c2: 2 }, { r1: 2, c1: 1, r2: 3, c2: 3 }]);
    expect(book.sheets[0].merges).toBeUndefined();
    const before = new Set(S.state.sheets.map((s) => s.id));
    const added = S.importXLSX(bytes, '合并.xlsx');
    expect(added).toBeTruthy();
    const imported = S.state.sheets.find((s) => !before.has(s.id) && s.name.startsWith('合并测试'));
    expect(imported.merges.length).toBe(2);
    S.undo();
    expect(S.state.sheets.some((s) => s.id === imported.id)).toBe(false);
  });
});
