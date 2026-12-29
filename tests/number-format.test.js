// @vitest-environment happy-dom
// 数字格式扩展：千位分隔、会计专用、日期 / 时间、分数、科学计数、文本、自定义格式、增减小数位与 xlsx 映射。
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import Toolbar from '../src/components/Toolbar.vue';
import Grid from '../src/components/Grid.vue';
import { formatNumber, stepFormatDecimals, isValidFmtCode, displayOf } from '../src/core/utils.js';
import { readXLSX } from '../src/core/xlsx.js';
import * as StaticStore from '../src/stores/workbook.js';

const mounted = [];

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
  const storage = makeStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  vi.resetModules();
  const store = await import('../src/stores/workbook.js');
  store.initWorkbook();
  return { S: store, storage };
}

function mountComp(comp) {
  const wrapper = mount(comp, { attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
}

beforeEach(() => {
  document.body.innerHTML = '';
  for (const [prop, value] of [
    ['clientWidth', 800],
    ['clientHeight', 500],
  ]) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => value });
  }
});

afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
  document.body.innerHTML = '';
  delete globalThis.localStorage;
});

describe('数字格式：渲染', () => {
  it('千位分隔、会计专用、日期 / 时间、分数、科学计数、文本与自定义分数代码', () => {
    expect(formatNumber(1234.5, 'thousands')).toBe('1,234.50');
    expect(formatNumber(1234.5, 'accounting')).toBe('¥ 1,234.50');
    expect(formatNumber(-1234.5, 'accounting')).toBe('(¥ 1,234.50)');
    expect(formatNumber(0, 'accounting')).toBe('¥ -');
    expect(formatNumber(45000, 'date')).toBe('2023/3/15');
    expect(formatNumber(45000.5, 'datetime')).toBe('2023/3/15 12:00');
    expect(formatNumber(0.5, 'time')).toBe('12:00:00');
    expect(formatNumber(1.5, 'fraction')).toBe('1 1/2');
    expect(formatNumber(0.75, 'fraction')).toBe('3/4');
    expect(formatNumber(-2.25, 'fraction')).toBe('-2 1/4');
    expect(formatNumber(12345, 'scientific')).toBe('1.23E+04');
    expect(formatNumber(1234.5, 'text')).toBe('1234.5');
    expect(formatNumber(1234.5, '@')).toBe('1234.5');
    expect(formatNumber(1.5, '# ?/?')).toBe('1 1/2');
    expect(formatNumber(1.5, '?/?')).toBe('3/2');
    expect(formatNumber(3, '# ?/8')).toBe('3');
    expect(displayOf({ value: 0.1234 }, 'percent').text).toBe('12.34%');
  });
});

describe('数字格式：增减小数位', () => {
  it('stepFormatDecimals 处理命名格式与自定义数值代码，日期 / 文本 / 分数不变', () => {
    expect(stepFormatDecimals('number', 1, 1.234)).toBe('#,##0.000');
    expect(stepFormatDecimals('currency', -1, 1)).toBe('"¥"#,##0.0');
    expect(stepFormatDecimals('integer', 1, 1)).toBe('0.0');
    expect(stepFormatDecimals('general', 1, 1.234)).toBe('0.0000');
    expect(stepFormatDecimals('general', -1, 5)).toBe('0');
    expect(stepFormatDecimals('percent', 1, 0.5)).toBe('0.000%');
    expect(stepFormatDecimals('scientific', 1, 1)).toBe('0.000E+00');
    expect(stepFormatDecimals('0.00', 1, 1)).toBe('0.000');
    expect(stepFormatDecimals('#,##0.00', -1, 1)).toBe('#,##0.0');
    expect(stepFormatDecimals('yyyy-mm-dd', 1, 45000)).toBe('yyyy-mm-dd');
    expect(stepFormatDecimals('text', 1, 1)).toBe('text');
    expect(stepFormatDecimals('fraction', 1, 1)).toBe('fraction');
    // 小数位下限为 0，不会出现负数位
    expect(stepFormatDecimals('#,##0', -1, 1)).toBe('#,##0');
  });

  it('store.stepDecimals 对选区批量调整小数位，支持撤销重做', async () => {
    const { S } = await loadStore();
    S.setRaw(0, 0, '1234.5');
    S.setRaw(0, 1, '0.125');
    S.setStyle(0, 0, { fmt: 'currency' });
    S.setStyle(0, 1, { fmt: 'percent' });
    S.selectCell(0, 0);
    S.moveSelection(0, 1, true);
    S.stepDecimals(1);
    expect(S.state.cells.A1.style.fmt).toBe('"¥"#,##0.000');
    expect(S.state.cells.B1.style.fmt).toBe('0.000%');
    expect(S.undo()).toBe(true);
    expect(S.state.cells.A1.style.fmt).toBe('currency');
    expect(S.state.cells.B1.style.fmt).toBe('percent');
    expect(S.redo()).toBe(true);
    expect(S.state.cells.A1.style.fmt).toBe('"¥"#,##0.000');
  });
});

describe('数字格式：样式清洗与 xlsx', () => {
  it('sanitizeStyle 接受新命名格式与合法自定义代码，拒绝非法代码；isValidFmtCode 校验', async () => {
    const { S } = await loadStore();
    for (const fmt of ['thousands', 'accounting', 'date', 'datetime', 'time', 'scientific', 'fraction', 'text']) {
      expect(S.sanitizeStyle({ fmt })).toEqual({ fmt });
    }
    expect(S.sanitizeStyle({ fmt: '#,##0.00;(#,##0.00)' })).toEqual({ fmt: '#,##0.00;(#,##0.00)' });
    expect(S.sanitizeStyle({ fmt: 'h:mm AM/PM' })).toEqual({ fmt: 'h:mm AM/PM' });
    expect(S.sanitizeStyle({ fmt: 'hello' })).toBe(null);
    expect(S.sanitizeStyle({ fmt: '0.00<script>' })).toBe(null);
    expect(isValidFmtCode('@')).toBe(true);
    expect(isValidFmtCode('"¥"#,##0.00')).toBe(true);
    expect(isValidFmtCode('')).toBe(false);
  });

  it('xlsx 导出命名格式与自定义代码，导入还原（会计 / 文本 / 科学计数 / 分数 / 日期与自定义）', async () => {
    const { S } = await loadStore();
    S.addSheet('格式导出');
    const list = [
      [1234.5, 'thousands'],
      [1234.5, 'accounting'],
      [45000, 'date'],
      [45000.5, 'datetime'],
      [0.5, 'time'],
      [1.5, 'fraction'],
      [12345, 'scientific'],
      [1234.5, 'text'],
      [1234.5, '#,##0.00;(#,##0.00)'],
    ];
    list.forEach(([v, f], c) => {
      S.setRaw(0, c, String(v));
      S.setStyle(0, c, { fmt: f });
    });
    const out = S.exportXLSX();
    const book = readXLSX(out.bytes);
    const cells = book.sheets.find((s) => s.name === '格式导出').cells;
    expect(cells.A1.style).toEqual({ fmt: 'number' }); // 千位分隔与数值同码（内置 4）
    expect(cells.B1.style).toEqual({ fmt: 'accounting' });
    expect(cells.C1.style).toEqual({ fmt: 'yyyy/m/d' });
    expect(cells.D1.style).toEqual({ fmt: 'yyyy/m/d h:mm' });
    expect(cells.E1.style).toEqual({ fmt: 'h:mm:ss' });
    expect(cells.F1.style).toEqual({ fmt: 'fraction' });
    expect(cells.G1.style).toEqual({ fmt: 'scientific' });
    expect(cells.H1.style).toEqual({ fmt: 'text' });
    expect(cells.I1.style).toEqual({ fmt: '#,##0.00;(#,##0.00)' });

    // 导入动作同口径
    S.importXLSX(out.bytes, '格式回来.xlsx');
    const imported = S.state.sheets.find((s) => s.name.startsWith('格式导出'));
    expect(imported.cells.B1.style.fmt).toBe('accounting');
    expect(imported.cells.H1.style.fmt).toBe('text');
  });
});

describe('数字格式：工具栏与网格', () => {
  it('工具栏格式面板列出新格式，选择会计专用；小数位增减；自定义格式输入与校验', async () => {
    Object.defineProperty(globalThis, 'localStorage', { value: makeStorage(), configurable: true, writable: true });
    const S = StaticStore;
    S.initWorkbook();
    S.addSheet('数字格式');
    S.setRaw(0, 0, '1234.5');
    S.selectCell(0, 0);
    const toolbar = mountComp(Toolbar);
    const openFmt = async () => {
      await nextTick();
      const btn = toolbar.find('button[title="数字格式"]');
      if (btn.attributes('aria-expanded') !== 'true') await btn.trigger('click');
      await nextTick();
    };

    await openFmt();
    const labels = toolbar.findAll('.tb-panel[aria-label="数字格式"] .fmt-item').map((w) => w.text());
    for (const name of ['千位分隔', '会计专用', '日期', '日期时间', '时间', '分数', '科学计数', '文本']) {
      expect(labels.some((t) => t.includes(name))).toBe(true);
    }
    await toolbar.findAll('.fmt-item').find((w) => w.text().includes('会计专用')).trigger('click');
    expect(S.state.cells.A1.style.fmt).toBe('accounting');
    expect(toolbar.find('button[title="数字格式"]').text()).toContain('会计专用');

    // 小数位：增加两次（3 位），再减少一次（2 位）
    await openFmt();
    await toolbar.find('.tb-dec-inc').trigger('click');
    expect(S.state.cells.A1.style.fmt).toBe('"¥"#,##0.000');
    await openFmt();
    await toolbar.find('.tb-dec-dec').trigger('click');
    expect(S.state.cells.A1.style.fmt).toBe('"¥"#,##0.00');

    // 自定义格式
    await openFmt();
    await toolbar.find('.tb-custom-fmt').setValue('0.00E+00');
    await toolbar.find('.tb-custom-fmt-apply').trigger('click');
    expect(S.state.cells.A1.style.fmt).toBe('0.00E+00');
    expect(toolbar.find('button[title="数字格式"]').text()).toContain('自定义');

    // 非法代码：不应用并提示
    await openFmt();
    await toolbar.find('.tb-custom-fmt').setValue('hello');
    await toolbar.find('.tb-custom-fmt-apply').trigger('click');
    expect(S.state.cells.A1.style.fmt).toBe('0.00E+00');
    expect(toolbar.find('.tb-fmt-error').text()).toContain('无效');
  });

  it('网格按格式显示文本（会计专用 / 分数 / 日期 / 科学计数）', async () => {
    Object.defineProperty(globalThis, 'localStorage', { value: makeStorage(), configurable: true, writable: true });
    const S = StaticStore;
    S.initWorkbook();
    S.addSheet('格式网格');
    const list = [
      ['1234.5', 'accounting'],
      ['1.5', 'fraction'],
      ['45000', 'date'],
      ['12345', 'scientific'],
    ];
    list.forEach(([raw, fmt], c) => {
      S.setRaw(0, c, raw);
      S.setStyle(0, c, { fmt });
    });
    const grid = mountComp(Grid);
    await nextTick();
    const textAt = (c) => grid.find(`.cell[data-r="0"][data-c="${c}"]`).text().trim();
    expect(textAt(0)).toBe('¥ 1,234.50');
    expect(textAt(1)).toBe('1 1/2');
    expect(textAt(2)).toBe('2023/3/15');
    expect(textAt(3)).toBe('1.23E+04');
  });
});
