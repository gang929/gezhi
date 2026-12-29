// 数据验证（批次 2 第 14 项）：核心纯函数、store 校验动作、粘贴 / 填充跳过、存档与 xlsx 读写。
import { describe, it, expect, vi, afterEach } from 'vitest';
import { zipSync, strToU8, strFromU8, unzipSync } from 'fflate';
import {
  DV_LIMIT,
  msToSerial,
  parseDateSerial,
  serialToDateInput,
  parseTimeFraction,
  fractionToTimeInput,
  normalizeListSource,
  isListRange,
  parseListItems,
  dvListValues,
  parseRawResult,
  describeDV,
  dvRangeLabel,
  dvErrorText,
  checkDV,
  sanitizeValidation,
  sanitizeValidations,
  shiftValidations,
} from '../src/core/validation.js';
import { readXLSX } from '../src/core/xlsx.js';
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

// 空白工作表（不继承示例预算表）
async function setup(name = '验证') {
  const { S, storage } = await loadStore();
  S.addSheet(name);
  return { S, storage };
}

// 单格范围补全：不写 r2 / c2 时默认与 r1 / c1 相同
const R = (o) => sanitizeValidation({ r2: o.r1 ?? 0, c2: o.c1 ?? 0, ...o });

const rawAt = (S, r, c) => {
  const cell = S.state.cells[keyOf(r, c)];
  return cell && cell.raw !== undefined && cell.raw !== null ? String(cell.raw) : '';
};

afterEach(() => {
  delete globalThis.localStorage;
});

describe('数据验证：纯函数', () => {
  it('sanitizeValidation：范围归一化夹取、整数 / 小数 / 文本长度 / 日期 / 时间条件', () => {
    // 反向范围归一化，越界夹取
    const r = R({ r1: 5, c1: 3, r2: 1, c2: 1, type: 'whole', op: 'between', v1: '1', v2: '10' });
    expect(r).toMatchObject({ r1: 1, c1: 1, r2: 5, c2: 3, type: 'whole', op: 'between', v1: 1, v2: 10 });
    expect(r.id).toMatch(/^dv/);
    const clamped = R({ r1: -5, c1: -2, r2: 99999, c2: 999, type: 'decimal', op: 'gt', v1: 0.5 });
    expect(clamped).toMatchObject({ r1: 0, c1: 0, r2: 1999, c2: 51, v1: 0.5, v2: '' });

    // 整数必须是整数；between / notBetween 需要两个值且 v1 <= v2
    expect(R({ r1: 0, c1: 0, type: 'whole', op: 'gt', v1: '1.5' })).toBeNull();
    expect(R({ r1: 0, c1: 0, type: 'whole', op: 'between', v1: '1' })).toBeNull();
    expect(R({ r1: 0, c1: 0, type: 'whole', op: 'between', v1: '9', v2: '2' })).toBeNull();
    expect(R({ r1: 0, c1: 0, type: 'decimal', op: 'le', v1: 'abc' })).toBeNull();
    expect(R({ r1: 0, c1: 0, type: 'whole', op: 'wat', v1: 1, v2: 2 })).toMatchObject({ op: 'between', v1: 1, v2: 2 });

    // 文本长度：非负整数，只有单值
    expect(R({ r1: 0, c1: 0, type: 'textLength', op: 'le', v1: '5', v2: '99' })).toMatchObject({ type: 'textLength', op: 'le', v1: 5, v2: '' });
    expect(R({ r1: 0, c1: 0, type: 'textLength', op: 'eq', v1: '-1' })).toBeNull();

    // 日期 / 时间存成序列号 / 天比例
    expect(R({ r1: 0, c1: 0, type: 'date', op: 'ge', v1: '2026-12-01' })).toMatchObject({ type: 'date', op: 'ge', v1: 46357 });
    expect(R({ r1: 0, c1: 0, type: 'date', op: 'ge', v1: '2026-13-40' })).toBeNull();
    expect(R({ r1: 0, c1: 0, type: 'time', op: 'between', v1: '09:00', v2: '18:30' })).toMatchObject({ v1: 0.375, v2: 18.5 / 24 });
    expect(R({ r1: 0, c1: 0, type: 'time', op: 'eq', v1: '25:00' })).toBeNull();

    // 非法类型 / 非法范围 / 非对象 / 缺范围
    expect(R({ r1: 0, c1: 0, type: 'nope', v1: 1 })).toBeNull();
    expect(sanitizeValidation({ r1: 3000, c1: 0, r2: 3001, c2: 0, type: 'whole', op: 'gt', v1: 1 })).toBeNull();
    expect(sanitizeValidation(null)).toBeNull();
    expect(sanitizeValidation({ r1: 0, c1: 0, type: 'whole', op: 'gt', v1: 1 })).toBeNull();
  });

  it('sanitizeValidation：序列来源（区域 / 字面量）、自定义公式、缺省值与文本截断', () => {
    expect(R({ r1: 0, c1: 0, type: 'list', v1: '红，黄、绿; 蓝\n白' })).toMatchObject({ type: 'list', op: '', v1: '红,黄,绿,蓝,白', v2: '' });
    expect(R({ r1: 0, c1: 0, type: 'list', v1: '=A1:A5' })).toMatchObject({ type: 'list', v1: 'A1:A5' });
    expect(R({ r1: 0, c1: 0, type: 'list', v1: '  =  ' })).toBeNull();
    expect(R({ r1: 0, c1: 0, type: 'list', v1: '，,、' })).toBeNull();

    expect(R({ r1: 0, c1: 0, type: 'custom', v1: '=A1>0' })).toMatchObject({ type: 'custom', op: '', v1: 'A1>0' });
    expect(R({ r1: 0, c1: 0, type: 'custom', v1: ' = ' })).toBeNull();

    // 缺省：allowBlank / showInput 默认真，style 默认 stop；非法样式回退
    expect(R({ r1: 0, c1: 0, type: 'whole', op: 'gt', v1: 0 })).toMatchObject({
      allowBlank: true, showInput: true, style: 'stop', title: '', message: '', errorTitle: '', errorMsg: '',
    });
    const opts = R({
      r1: 0, c1: 0, type: 'whole', op: 'gt', v1: 0,
      allowBlank: false, showInput: false, style: 'warning', title: '  标题  ', errorMsg: 'x'.repeat(400),
    });
    expect(opts).toMatchObject({ allowBlank: false, showInput: false, style: 'warning', title: '标题' });
    expect(opts.errorMsg.length).toBe(255);
    expect(R({ r1: 0, c1: 0, type: 'whole', op: 'gt', v1: 0, style: 'weird' }).style).toBe('stop');
    expect(R({ id: 'abc', r1: 0, c1: 0, type: 'whole', op: 'gt', v1: 0 }).id).toBe('abc');
  });

  it('sanitizeValidations：丢弃非法项、id 去重、上限 DV_LIMIT', () => {
    const list = sanitizeValidations([
      { r1: 0, c1: 0, r2: 0, c2: 0, id: 'dup', type: 'whole', op: 'gt', v1: 0 },
      { r1: 1, c1: 0, r2: 1, c2: 0, id: 'dup', type: 'whole', op: 'gt', v1: 0 },
      { r1: 0, c1: 0, r2: 0, c2: 0, type: 'bad' },
      null,
    ]);
    expect(list.length).toBe(2);
    expect(list[0].id).toBe('dup');
    expect(list[1].id).not.toBe('dup');
    const many = [];
    for (let i = 0; i < DV_LIMIT + 5; i++) many.push({ r1: 0, c1: 0, r2: 0, c2: 0, type: 'list', v1: 'a,b' });
    expect(sanitizeValidations(many).length).toBe(DV_LIMIT);
    expect(sanitizeValidations('nope')).toEqual([]);
  });

  it('日期 / 时间换算与解析', () => {
    expect(msToSerial(Date.UTC(2022, 11, 30))).toBe(44925);
    expect(serialToDateInput(44925)).toBe('2022-12-30');
    expect(serialToDateInput(46357.5)).toBe('2026-12-01');
    expect(serialToDateInput('nope')).toBe('');
    expect(parseDateSerial('2022-12-30')).toBe(44925);
    expect(parseDateSerial('2022/12/30')).toBe(44925);
    expect(parseDateSerial(44925)).toBe(44925);
    expect(parseDateSerial('44925')).toBe(44925);
    expect(parseDateSerial('')).toBeNull();
    expect(parseDateSerial('2022-02-30')).toBeNull();
    expect(parseDateSerial(-1)).toBeNull();

    expect(parseTimeFraction('09:00')).toBe(0.375);
    expect(parseTimeFraction('18:30')).toBe(18.5 / 24);
    expect(parseTimeFraction('09:15:36')).toBeCloseTo((9 * 3600 + 15 * 60 + 36) / 86400, 10);
    expect(parseTimeFraction(0.5)).toBe(0.5);
    expect(parseTimeFraction('0.25')).toBe(0.25);
    expect(parseTimeFraction('24:00')).toBeNull();
    expect(parseTimeFraction('9:60')).toBeNull();
    expect(parseTimeFraction('abc')).toBeNull();
    expect(parseTimeFraction(1)).toBeNull();
    expect(fractionToTimeInput(0.375)).toBe('09:00');
    expect(fractionToTimeInput(0.5)).toBe('12:00');
    expect(fractionToTimeInput((9 * 3600 + 15 * 60 + 36) / 86400)).toBe('09:15:36');
    expect(fractionToTimeInput(1)).toBe('');
  });

  it('序列来源：normalizeListSource / isListRange / parseListItems / dvListValues', () => {
    expect(normalizeListSource(' = A1:A3 ')).toBe('A1:A3');
    expect(normalizeListSource(null)).toBe('');
    expect(isListRange('A1:A5')).toBe(true);
    expect(isListRange('=$A$1:$B$2')).toBe(true);
    expect(isListRange('红,黄,绿')).toBe(false);
    expect(isListRange('A0:A5')).toBe(false);
    expect(isListRange('')).toBe(false);
    expect(parseListItems('红, 黄，绿、蓝;青；紫\n橙,, ')).toEqual(['红', '黄', '绿', '蓝', '青', '紫', '橙']);

    // 区域来源：读结果值，去空去重；缺失结果时退回原始 raw
    const cells = { A1: { raw: '甲' }, A2: { raw: '乙' }, A3: { raw: '甲' }, A4: { raw: '' } };
    const results = { A1: { value: '甲' }, A2: { value: '乙' }, A3: { value: '甲' }, A4: { value: '' } };
    expect(dvListValues({ type: 'list', v1: 'A1:A4' }, cells, results)).toEqual(['甲', '乙']);
    expect(dvListValues({ type: 'list', v1: 'A1:A2' }, cells, {})).toEqual(['甲', '乙']);
    expect(dvListValues({ type: 'list', v1: '红,黄,绿' }, {}, {})).toEqual(['红', '黄', '绿']);
    expect(dvListValues({ type: 'whole', v1: 1 }, {}, {})).toEqual([]);
    expect(dvListValues(null, {}, {})).toEqual([]);
  });

  it('checkDV：整数 / 小数 / 文本长度 / 日期 / 时间 / 序列 / 自定义', () => {
    const whole = R({ r1: 0, c1: 0, r2: 4, c2: 0, type: 'whole', op: 'between', v1: 1, v2: 10 });
    const w = (raw) => checkDV(whole, { raw, ...parseRawResult(raw), row: 1, col: 0, cells: {}, results: {} });
    expect(w('5')).toEqual({ ok: true, blank: false });
    expect(w('1')).toEqual({ ok: true, blank: false });
    expect(w('10')).toEqual({ ok: true, blank: false });
    expect(w('11').ok).toBe(false);
    expect(w('5.5').ok).toBe(false);
    expect(w('abc').ok).toBe(false);
    expect(w('')).toEqual({ ok: true, blank: true });
    expect(checkDV(whole, { raw: '', value: '', row: 1, col: 0 }).ok).toBe(true);

    // 忽略空值关闭后空白被拒；空白优先于出错值
    const req = R({ r1: 0, c1: 0, r2: 4, c2: 0, type: 'whole', op: 'gt', v1: 0, allowBlank: false });
    expect(checkDV(req, { raw: '', value: '', row: 1, col: 0 })).toEqual({ ok: false, blank: true });
    expect(checkDV(whole, { raw: '', value: '', error: '#DIV/0!', row: 1, col: 0 }).ok).toBe(true);

    const dec = R({ r1: 0, c1: 0, type: 'decimal', op: 'notBetween', v1: 0, v2: 1 });
    expect(['-0.5', '0', '1', '1.5', '0.5'].map((raw) => checkDV(dec, { raw, ...parseRawResult(raw), row: 0, col: 0 }).ok)).toEqual([true, false, false, true, false]);

    const ops = R({ r1: 0, c1: 0, type: 'decimal', op: 'eq', v1: 2 });
    expect(checkDV(ops, { raw: '2', value: 2, row: 0, col: 0 }).ok).toBe(true);
    expect(checkDV({ ...ops, op: 'ne' }, { raw: '3', value: 3, row: 0, col: 0 }).ok).toBe(true);
    expect(checkDV({ ...ops, op: 'lt' }, { raw: '1', value: 1, row: 0, col: 0 }).ok).toBe(true);
    expect(checkDV({ ...ops, op: 'le' }, { raw: '2', value: 2, row: 0, col: 0 }).ok).toBe(true);
    expect(checkDV({ ...ops, op: 'gt' }, { raw: '3', value: 3, row: 0, col: 0 }).ok).toBe(true);
    expect(checkDV({ ...ops, op: 'ge' }, { raw: '2', value: 2, row: 0, col: 0 }).ok).toBe(true);
    expect(checkDV(ops, { raw: '3', value: 3, row: 0, col: 0 }).ok).toBe(false);

    // 文本长度：按字符数（非 BMP 字符算 1 个）；公式格按结果文本
    const tl = R({ r1: 0, c1: 0, type: 'textLength', op: 'le', v1: 3 });
    expect(checkDV(tl, { raw: 'abc', value: 'abc', row: 0, col: 0 }).ok).toBe(true);
    expect(checkDV(tl, { raw: 'abcd', value: 'abcd', row: 0, col: 0 }).ok).toBe(false);
    expect(checkDV(tl, { raw: '😀😀😀', value: '😀😀😀', row: 0, col: 0 }).ok).toBe(true);
    expect(checkDV(tl, { raw: '1234', value: 1234, row: 0, col: 0 }).ok).toBe(false);
    expect(checkDV(tl, { raw: '="ab"', value: 'ab', row: 0, col: 0 }).ok).toBe(true);
    expect(checkDV(tl, { raw: '=1+1', value: 2, row: 0, col: 0 }).ok).toBe(true);
    expect(checkDV(tl, { raw: '=#DIV/0!', value: '', error: '#DIV/0!', row: 0, col: 0 }).ok).toBe(false);

    // 日期：文本与序列号都可
    const date = R({ r1: 0, c1: 0, r2: 4, c2: 0, type: 'date', op: 'ge', v1: '2026-12-01' });
    expect(checkDV(date, { raw: '2026-12-02', value: '2026-12-02', row: 1, col: 0 }).ok).toBe(true);
    expect(checkDV(date, { raw: '2026-12-01', value: '2026-12-01', row: 1, col: 0 }).ok).toBe(true);
    expect(checkDV(date, { raw: '2026-11-30', value: '2026-11-30', row: 1, col: 0 }).ok).toBe(false);
    expect(checkDV(date, { raw: '46358', value: 46358, row: 1, col: 0 }).ok).toBe(true);
    expect(checkDV(date, { raw: '不是日期', value: '不是日期', row: 1, col: 0 }).ok).toBe(false);

    // 时间：文本与小数天
    const time = R({ r1: 0, c1: 0, r2: 4, c2: 0, type: 'time', op: 'between', v1: '09:00', v2: '18:00' });
    expect(checkDV(time, { raw: '12:30', value: '12:30', row: 1, col: 0 }).ok).toBe(true);
    expect(checkDV(time, { raw: '08:59', value: '08:59', row: 1, col: 0 }).ok).toBe(false);
    expect(checkDV(time, { raw: '0.5', value: 0.5, row: 1, col: 0 }).ok).toBe(true);
    expect(checkDV(time, { raw: '0.9', value: 0.9, row: 1, col: 0 }).ok).toBe(false);
    expect(checkDV(time, { raw: 'noon', value: 'noon', row: 1, col: 0 }).ok).toBe(false);

    // 序列：trim + 忽略大小写；数字格转文本比较
    const list = R({ r1: 0, c1: 0, r2: 4, c2: 0, type: 'list', v1: '红,黄,绿,OK,10' });
    expect(checkDV(list, { raw: ' 黄 ', value: ' 黄 ', row: 1, col: 0 }).ok).toBe(true);
    expect(checkDV(list, { raw: 'ok', value: 'ok', row: 1, col: 0 }).ok).toBe(true);
    expect(checkDV(list, { raw: '10', value: 10, row: 1, col: 0 }).ok).toBe(true);
    expect(checkDV(list, { raw: '蓝', value: '蓝', row: 1, col: 0 }).ok).toBe(false);
    expect(checkDV(list, { raw: '   ', value: '   ', row: 1, col: 0 }).ok).toBe(false);
    expect(checkDV(list, { raw: '=#N/A', value: '', error: '#N/A', row: 1, col: 0 }).ok).toBe(false);

    // 自定义公式：以区域左上角为基准平移，自引用取候选格
    const custom = R({ r1: 0, c1: 0, r2: 4, c2: 0, type: 'custom', v1: 'A1>0' });
    const c = (raw) => checkDV(custom, { raw, ...parseRawResult(raw), row: 1, col: 0, cells: {} }).ok;
    expect([c('5'), c('-5'), c('0')]).toEqual([true, false, false]);
    // 逻辑结果 TRUE 也通过；公式出错不通过
    const even = R({ r1: 0, c1: 0, r2: 4, c2: 0, type: 'custom', v1: 'MOD(A1,2)=0' });
    expect(checkDV(even, { raw: '4', value: 4, row: 2, col: 0, cells: {} }).ok).toBe(true);
    expect(checkDV(even, { raw: '3', value: 3, row: 2, col: 0, cells: {} }).ok).toBe(false);
    expect(checkDV(even, { raw: 'abc', value: 'abc', row: 2, col: 0, cells: {} }).ok).toBe(false);
  });

  it('describeDV / dvRangeLabel / dvErrorText', () => {
    expect(describeDV(R({ r1: 0, c1: 0, r2: 3, c2: 0, type: 'whole', op: 'between', v1: 1, v2: 10 }))).toBe('整数介于 1 与 10');
    expect(describeDV(R({ r1: 0, c1: 0, r2: 3, c2: 0, type: 'decimal', op: 'notBetween', v1: 0, v2: 1 }))).toBe('小数不介于 0 与 1');
    expect(describeDV(R({ r1: 0, c1: 0, r2: 3, c2: 0, type: 'textLength', op: 'le', v1: 5 }))).toBe('文本长度小于等于 5');
    expect(describeDV(R({ r1: 0, c1: 0, r2: 3, c2: 0, type: 'date', op: 'ge', v1: '2026-12-01' }))).toBe('日期大于等于 2026-12-01');
    expect(describeDV(R({ r1: 0, c1: 0, r2: 3, c2: 0, type: 'time', op: 'between', v1: '09:00', v2: '18:00' }))).toBe('时间介于 09:00 与 18:00');
    expect(describeDV(R({ r1: 0, c1: 0, r2: 3, c2: 0, type: 'list', v1: '红,黄,绿' }))).toBe('序列「红、黄、绿」');
    expect(describeDV(R({ r1: 0, c1: 0, r2: 3, c2: 0, type: 'list', v1: 'A1:A3' }))).toBe('序列（来源 A1:A3）');
    expect(describeDV(R({ r1: 0, c1: 0, r2: 3, c2: 0, type: 'custom', v1: '=A1>0' }))).toBe('自定义公式 =A1>0');
    expect(describeDV(null)).toBe('');

    const rule = R({ r1: 1, c1: 1, r2: 5, c2: 2, type: 'whole', op: 'gt', v1: 0 });
    expect(dvRangeLabel(rule)).toBe('B2:C6');
    expect(dvRangeLabel(null)).toBe('');
    expect(dvErrorText(rule)).toBe('输入值不符合数据验证条件（整数大于 0）');
    expect(dvErrorText({ ...rule, errorMsg: '请填正整数' })).toBe('请填正整数');
  });

  it('shiftValidations：插入 / 删除行列时移动、扩展、收缩、丢弃', () => {
    const rule = { r1: 1, c1: 1, r2: 3, c2: 2, type: 'whole', op: 'gt', v1: 0 };
    expect(shiftValidations([rule], { axis: 'row', mode: 'insert', at: 2, count: 2 })[0]).toMatchObject({ r1: 1, r2: 5 });
    expect(shiftValidations([rule], { axis: 'row', mode: 'insert', at: 0, count: 2 })[0]).toMatchObject({ r1: 3, r2: 5, c1: 1, c2: 2 });
    expect(shiftValidations([rule], { axis: 'col', mode: 'insert', at: 5, count: 1 })[0]).toMatchObject({ c1: 1, c2: 2 });
    expect(shiftValidations([rule], { axis: 'row', mode: 'delete', at: 2, count: 1 })[0]).toMatchObject({ r1: 1, r2: 2 });
    expect(shiftValidations([rule], { axis: 'row', mode: 'delete', at: 1, count: 3 })).toEqual([]);
    expect(shiftValidations([rule], { axis: 'col', mode: 'delete', at: 0, count: 1 })[0]).toMatchObject({ c1: 0, c2: 1 });
    expect(shiftValidations(null, { axis: 'row', mode: 'insert', at: 0, count: 1 })).toEqual([]);
  });
});

describe('数据验证：store 动作与校验', () => {
  it('saveValidation / validationAt / removeValidation / clearValidations：新增替换保持顺序、一步撤销', async () => {
    const { S } = await setup();
    S.selectCell(0, 0);
    S.moveSelection(4, 0, true); // A1:A5
    expect(S.saveValidation({ type: 'whole', op: 'between', v1: '1', v2: '10' })).toBe(true);
    expect(S.state.validations.length).toBe(1);
    const first = S.state.validations[0];
    expect(first).toMatchObject({ r1: 0, c1: 0, r2: 4, c2: 0, v1: 1, v2: 10 });
    expect(S.validationAt(2, 0)).toBe(first);
    expect(S.validationAt(0, 1)).toBeNull();

    // 新增第二条（B 列）
    S.selectCell(0, 1);
    S.saveValidation({ type: 'list', v1: '红,黄' });
    expect(S.state.validations.length).toBe(2);
    const second = S.state.validations[1];
    expect(second).toMatchObject({ c1: 1, c2: 1, v1: '红,黄' });

    // 带 id 更新：原位替换
    S.saveValidation({ ...first, v1: 1, v2: 20, style: 'warning' });
    expect(S.state.validations.length).toBe(2);
    expect(S.state.validations[0].id).toBe(first.id);
    expect(S.state.validations[0]).toMatchObject({ v2: 20, style: 'warning' });
    expect(S.state.validations[1].id).toBe(second.id);

    // 未改动再保存：返回 true 且不新增撤销步骤
    expect(S.saveValidation({ ...S.state.validations[0] })).toBe(true);
    // 一次撤销回到更新前
    S.undo();
    expect(S.state.validations[0]).toMatchObject({ v2: 10, style: 'stop' });
    expect(S.state.validations.length).toBe(2);

    // 非法规则拒绝
    S.selectCell(0, 0);
    expect(S.saveValidation({ type: 'whole', op: 'between', v1: 'x' })).toBe(false);
    expect(S.state.validations.length).toBe(2);

    // removeValidation / clearValidations 均可撤销
    expect(S.removeValidation(first.id)).toBe(true);
    expect(S.state.validations.length).toBe(1);
    S.undo();
    expect(S.state.validations.length).toBe(2);
    expect(S.clearValidations()).toBe(true);
    expect(S.state.validations.length).toBe(0);
    expect(S.clearValidations()).toBe(false);
    S.undo();
    expect(S.state.validations.length).toBe(2);
  });

  it('openDataValidationDialog / closeDataValidationDialog / toggleCircleInvalid', async () => {
    const { S } = await setup();
    S.setRaw(0, 0, '5');
    S.selectCell(0, 0);
    S.saveValidation({ type: 'whole', op: 'gt', v1: 10 });
    expect(S.openDataValidationDialog()).toBe(true);
    expect(S.ui.dvDialog).toBe(true);
    expect(S.closeDataValidationDialog()).toBe(true);
    expect(S.ui.dvDialog).toBe(false);
    expect(S.closeDataValidationDialog()).toBe(false);

    // 打开对话框前会提交编辑
    S.startEditing(1, 0, '7', true);
    S.openDataValidationDialog();
    expect(S.ui.editing).toBeNull();
    expect(rawAt(S, 1, 0)).toBe('7');

    // 圈释无效数据：有无效数据时不出提示；没有无效数据时提示
    S.ui.toast = null;
    S.toggleCircleInvalid();
    expect(S.ui.circleInvalid).toBe(true);
    expect(S.ui.toast).toBeNull();
    S.toggleCircleInvalid();
    expect(S.ui.circleInvalid).toBe(false);
    expect(S.removeValidation(S.state.validations[0].id)).toBe(true);
    S.toggleCircleInvalid();
    expect(S.ui.circleInvalid).toBe(true);
    expect(S.ui.toast).toBe('没有发现无效数据');
  });

  it('invalidMap：只统计有内容且不合规的格子；第一条覆盖规则生效', async () => {
    const { S } = await setup();
    S.setRaw(0, 0, '5');
    S.setRaw(1, 0, '20');
    S.setRaw(2, 0, 'abc');
    S.setRaw(3, 0, '');
    S.setRaw(4, 0, '=20+1'); // 21 不合规
    S.setRaw(1, 1, 'x'); // 不在规则范围
    S.saveValidation({ r1: 0, c1: 0, r2: 4, c2: 0, type: 'whole', op: 'between', v1: 1, v2: 10 });
    // 第二条覆盖 A1：列表规则（第一条已覆盖 → 仍按第一条，5 合规）
    S.saveValidation({ r1: 0, c1: 0, r2: 0, c2: 0, type: 'list', v1: '红,黄' });
    expect(S.invalidMap.value).toEqual({ A2: true, A3: true, A5: true });

    // 删除第一条后，第二条生效：A1 无效
    S.removeValidation(S.state.validations[0].id);
    expect(S.invalidMap.value.A1).toBe(true);
    expect(S.invalidMap.value.A2).toBeUndefined();
  });

  it('commitEditing：停止样式拒绝并保留原值、警告 / 信息样式允许并提示、忽略空值', async () => {
    const { S } = await setup();
    S.setRaw(0, 0, '5');
    S.saveValidation({
      r1: 0, c1: 0, r2: 4, c2: 0, type: 'whole', op: 'between', v1: 1, v2: 10,
      errorTitle: '数量不对', errorMsg: '请填 1 到 10 的整数',
    });

    // 停止样式：不合规 → 丢弃草稿、保留原值、toast 用自定义标题与消息
    S.startEditing(0, 0, '20', true);
    expect(S.commitEditing(1)).toBe(false);
    expect(rawAt(S, 0, 0)).toBe('5');
    expect(S.ui.editing).toBeNull();
    expect(S.ui.anchor.r).toBe(0); // 没有移动
    expect(S.ui.toast).toBe('数量不对：请填 1 到 10 的整数');

    // 默认错误文案
    S.saveValidation({ ...S.state.validations[0], errorTitle: '', errorMsg: '' });
    S.startEditing(0, 0, '1.5', true);
    expect(S.commitEditing(0)).toBe(false);
    expect(S.ui.toast).toBe('输入值无效：输入值不符合数据验证条件（整数介于 1 与 10）');

    // 合规 → 正常提交并下移
    S.startEditing(0, 0, '8', true);
    expect(S.commitEditing(1)).toBe(true);
    expect(rawAt(S, 0, 0)).toBe('8');
    expect(S.ui.anchor.r).toBe(1);

    // 警告样式：写入但提示
    S.saveValidation({ ...S.state.validations[0], style: 'warning' });
    S.startEditing(0, 0, '99', true);
    expect(S.commitEditing(0)).toBe(true);
    expect(rawAt(S, 0, 0)).toBe('99');
    expect(S.ui.toast).toMatch(/^警告：/);

    // 信息样式
    S.saveValidation({ ...S.state.validations[0], style: 'info' });
    S.startEditing(0, 0, '99', true);
    expect(S.commitEditing(0)).toBe(true);
    expect(S.ui.toast).toMatch(/^提示：/);

    // 空白：允许忽略空值时通过
    S.saveValidation({ ...S.state.validations[0], style: 'stop', allowBlank: true });
    S.startEditing(0, 0, '', true);
    expect(S.commitEditing(0)).toBe(true);
    expect(rawAt(S, 0, 0)).toBe('');

    // 不允许空值：清空被拒绝，原值保留
    S.setRaw(0, 0, '3');
    S.saveValidation({ ...S.state.validations[0], allowBlank: false });
    S.startEditing(0, 0, '', true);
    expect(S.commitEditing(0)).toBe(false);
    expect(rawAt(S, 0, 0)).toBe('3');

    // 规则范围外的格子不受影响
    S.startEditing(0, 1, '随便填', true);
    expect(S.commitEditing(0)).toBe(true);
    expect(rawAt(S, 0, 1)).toBe('随便填');
  });

  it('setValidatedValue：停止样式拒绝不合规写入并提示，合规或其他样式放行', async () => {
    const { S } = await setup();
    S.saveValidation({ r1: 0, c1: 0, r2: 4, c2: 0, type: 'list', v1: '红,黄,绿' });
    S.setRaw(0, 0, '红');
    expect(S.setValidatedValue(0, 0, '黄')).toBe(true);
    expect(rawAt(S, 0, 0)).toBe('黄');
    S.ui.toast = null;
    expect(S.setValidatedValue(0, 0, '蓝')).toBe(false);
    expect(rawAt(S, 0, 0)).toBe('黄');
    expect(S.ui.toast).toMatch(/^输入值无效：/);
    // 空白 + 忽略空值 → 允许清空
    expect(S.setValidatedValue(0, 0, '')).toBe(true);
    expect(rawAt(S, 0, 0)).toBe('');
    expect(S.setValidatedValue(-1, 0, '红')).toBe(false);

    // 非停止样式不做拦截
    S.saveValidation({ ...S.state.validations[0], style: 'warning' });
    expect(S.setValidatedValue(0, 0, '蓝')).toBe(true);
    expect(rawAt(S, 0, 0)).toBe('蓝');
  });

  it('粘贴：内部粘贴 / 外部文本粘贴 / 选择性粘贴跳过不合规目标格并计数提示', async () => {
    const { S } = await setup();
    S.setRaw(0, 0, '5');
    S.setRaw(1, 0, '20');
    S.saveValidation({ r1: 0, c1: 1, r2: 2, c2: 1, type: 'whole', op: 'between', v1: 1, v2: 10 });
    S.setRaw(1, 1, '7'); // B2 原有内容，不合规写入应保留
    S.setRaw(2, 1, '1');

    // 内部粘贴 A1:A2 → B1:B2
    S.selectCell(0, 0);
    S.moveSelection(1, 0, true);
    S.copySelection(false);
    S.selectCell(0, 1);
    expect(S.pasteInternal(0, 1)).toBe(true);
    expect(rawAt(S, 0, 1)).toBe('5');
    expect(rawAt(S, 1, 1)).toBe('7');
    expect(S.ui.toast).toBe('已跳过 1 个不符合数据验证的单元格');

    // 外部文本粘贴：三行，其中 99 不合规
    S.selectCell(0, 1);
    S.pasteExternalText(0, 1, '3\n99\n8');
    expect(rawAt(S, 0, 1)).toBe('3');
    expect(rawAt(S, 1, 1)).toBe('7');
    expect(rawAt(S, 2, 1)).toBe('8');
    expect(S.ui.toast).toBe('已跳过 1 个不符合数据验证的单元格');
    // 空白粘贴不触发校验（不产生跳过提示）
    S.ui.toast = null;
    S.pasteExternalText(0, 1, String.fromCharCode(10) + '4');
    expect(rawAt(S, 0, 1)).toBe('');
    expect(rawAt(S, 1, 1)).toBe('4');
    expect(S.ui.toast).toBeNull();

    // 选择性粘贴：值
    S.setRaw(0, 0, '6');
    S.setRaw(1, 0, '30');
    S.setRaw(0, 1, '1');
    S.setRaw(1, 1, '2');
    S.selectCell(0, 0);
    S.moveSelection(1, 0, true);
    S.copySelection(false);
    S.selectCell(0, 1);
    expect(S.pasteSpecial({ what: 'values' })).toBe(true);
    expect(rawAt(S, 0, 1)).toBe('6');
    expect(rawAt(S, 1, 1)).toBe('2');
    expect(S.ui.toast).toBe('已粘贴，跳过 1 个不符合数据验证的单元格');

    // 格式粘贴不校验
    S.selectCell(0, 0);
    S.applyStyleToSelection({ bold: true });
    S.copySelection(false);
    S.selectCell(0, 1);
    expect(S.pasteSpecial({ what: 'formats' })).toBe(true);
    expect(rawAt(S, 0, 1)).toBe('6'); // 只改格式，不改内容且不触发校验
    expect(S.state.cells.B1.style).toMatchObject({ bold: true });
  });

  it('填充：向下填充 / 所选内容填充 / 自动填充跳过不合规目标格并计数提示', async () => {
    const { S } = await setup();
    // 向下填充：A1=6 填充到 A2、A3；A2 要求 5..10（写入），A3 要求 7..10（跳过并保留原值）
    S.setRaw(0, 0, '6');
    S.setRaw(1, 0, '0');
    S.setRaw(2, 0, 'x');
    S.saveValidation({ r1: 1, c1: 0, r2: 1, c2: 0, type: 'whole', op: 'between', v1: 5, v2: 10 });
    S.saveValidation({ r1: 2, c1: 0, r2: 2, c2: 0, type: 'whole', op: 'between', v1: 7, v2: 10 });
    S.selectCell(0, 0);
    S.moveSelection(2, 0, true);
    expect(S.fillDirection('down')).toBe(true);
    expect(rawAt(S, 1, 0)).toBe('6');
    expect(rawAt(S, 2, 0)).toBe('x');
    expect(S.ui.toast).toBe('已跳过 1 个不符合数据验证的单元格');
    S.undo();
    expect(rawAt(S, 1, 0)).toBe('0');
    expect(rawAt(S, 2, 0)).toBe('x');

    // 所选内容填充：活动格 A1=6 填到 B1:B2；B1 要求 7..10（6 不合规被跳过，保留原值 x），B2 要求 1..10（写入 6）
    S.setRaw(0, 0, '6');
    S.setRaw(0, 1, 'x');
    S.setRaw(1, 1, '2');
    S.saveValidation({ r1: 0, c1: 1, r2: 0, c2: 1, type: 'whole', op: 'between', v1: 7, v2: 10 });
    S.saveValidation({ r1: 1, c1: 1, r2: 1, c2: 1, type: 'whole', op: 'between', v1: 1, v2: 10 });
    S.selectCell(0, 0);
    S.moveSelection(1, 1, true); // 锚点 A1，选区 A1:B2
    expect(S.fillSelectionFromActive()).toBe(true);
    expect(rawAt(S, 0, 0)).toBe('6');
    expect(rawAt(S, 0, 1)).toBe('x'); // 不合规，跳过并保留
    expect(rawAt(S, 1, 1)).toBe('6');
    expect(S.ui.toast).toBe('已跳过 1 个不符合数据验证的单元格');

    // 自动填充：A1=1、A2=2，拖到 A5（等差 3、4、5）；A5 规则 1..4 → 跳过并保留原值
    S.clearValidations();
    S.setRaw(0, 0, '1');
    S.setRaw(1, 0, '2');
    S.setRaw(4, 0, '9');
    S.saveValidation({ r1: 4, c1: 0, r2: 4, c2: 0, type: 'whole', op: 'between', v1: 1, v2: 4 });
    S.selectCell(0, 0);
    S.moveSelection(1, 0, true);
    expect(S.autoFillTo(4, 0)).toBe(true);
    expect(rawAt(S, 2, 0)).toBe('3');
    expect(rawAt(S, 3, 0)).toBe('4');
    expect(rawAt(S, 4, 0)).toBe('9');
    expect(S.ui.toast).toBe('已跳过 1 个不符合数据验证的单元格');
    expect(S.selBounds.value).toMatchObject({ r1: 0, c1: 0, r2: 4, c2: 0 });
  });

  it('存档持久化：validations 存盘并在载入时重新清洗；非法项被丢弃', async () => {
    const { S, storage } = await setup('存档');
    S.saveValidation({
      r1: 0, c1: 0, r2: 2, c2: 0, type: 'list', v1: '甲,乙', showInput: true, title: '提示', message: '请选择', style: 'info',
    });
    S.flushSave();
    const raw = storage.map.get(KEY);
    expect(raw).toContain('"validations"');
    const payload = JSON.parse(raw);
    const sheet = payload.sheets.find((s) => s.name === '存档');
    expect(sheet.validations).toHaveLength(1);
    expect(sheet.validations[0]).toMatchObject({ type: 'list', v1: '甲,乙', title: '提示', style: 'info' });

    // 污染存档：非法规则与越界范围被清洗
    sheet.validations.push({ r1: 0, c1: 0, type: 'bad' }, { r1: -10, c1: -10, r2: 5000, c2: 5000, type: 'whole', op: 'gt', v1: 0 });
    const { S: S2 } = await loadStore({ [KEY]: JSON.stringify(payload) });
    const s2 = S2.state.sheets.find((s) => s.name === '存档');
    expect(s2.validations).toHaveLength(2);
    expect(s2.validations[1]).toMatchObject({ r1: 0, c1: 0, r2: 1999, c2: 51 });
  });

  it('行列增删：数据验证范围跟着平移 / 收缩 / 丢弃', async () => {
    const { S } = await setup();
    S.saveValidation({ r1: 1, c1: 0, r2: 3, c2: 0, type: 'whole', op: 'gt', v1: 0 }); // A2:A4
    S.insertRows(0, 2);
    expect(S.state.validations[0]).toMatchObject({ r1: 3, r2: 5 });
    S.deleteRows(3, 2);
    expect(S.state.validations[0]).toMatchObject({ r1: 3, r2: 3 });
    S.insertCols(0, 1);
    expect(S.state.validations[0]).toMatchObject({ c1: 1, c2: 1 });
    S.deleteCols(1, 1);
    expect(S.state.validations).toEqual([]);
    // 撤销恢复
    S.undo();
    expect(S.state.validations.length).toBe(1);
    expect(S.state.validations[0]).toMatchObject({ c1: 1, c2: 1 });
  });

  it('xlsx 导出：写出 dataValidations（类型 / 操作符 / 提示 / 错误样式 / formula1、formula2）', async () => {
    const { S } = await setup('导出验证');
    S.saveValidation({
      r1: 0, c1: 0, r2: 4, c2: 0, type: 'whole', op: 'between', v1: 1, v2: 10,
      title: '数量', message: '填 1-10', errorTitle: '错了', errorMsg: '请重填',
    });
    S.saveValidation({ r1: 0, c1: 1, r2: 2, c2: 1, type: 'list', v1: '甲,乙,"丙"', style: 'warning', allowBlank: false });
    S.saveValidation({ r1: 0, c1: 2, r2: 2, c2: 2, type: 'list', v1: '=A1:A2', showInput: false });
    S.saveValidation({ r1: 0, c1: 3, r2: 2, c2: 3, type: 'date', op: 'ge', v1: '2026-12-01', style: 'info' });
    S.saveValidation({ r1: 0, c1: 4, r2: 2, c2: 4, type: 'custom', v1: '=A1>0' });
    const out = S.exportXLSX();
    const files = unzipSync(out.bytes);
    const xml = Object.keys(files)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
      .map((k) => strFromU8(files[k]))
      .find((x) => x.includes('<dataValidations')) || '';
    expect(xml).toContain('<dataValidations count="5">');
    expect(xml).toContain('type="whole" operator="between" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorStyle="stop" errorTitle="错了" error="请重填" promptTitle="数量" prompt="填 1-10" sqref="A1:A5"');
    expect(xml).toContain('<formula1>1</formula1><formula2>10</formula2>');
    expect(xml).toContain('type="list" allowBlank="0" showInputMessage="1" showErrorMessage="1" errorStyle="warning" sqref="B1:B3"');
    expect(xml).toContain('<formula1>&quot;甲,乙,&quot;&quot;丙&quot;&quot;&quot;</formula1>');
    expect(xml).toContain('<formula1>A1:A2</formula1>');
    expect(xml).toContain('type="date" operator="greaterThanOrEqual"');
    expect(xml).toContain('errorStyle="information"');
    expect(xml).toContain('<formula1>46357</formula1>');
    expect(xml).toContain('type="custom" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorStyle="stop" sqref="E1:E3"');
    expect(xml).toContain('<formula1>A1&gt;0</formula1>');
  });

  it('xlsx 往返：列表字面量与区域、整数、日期、自定义、输入提示与错误文案都能还原', async () => {
    const { S } = await setup('验证往返');
    S.setRaw(0, 0, '男');
    S.setRaw(1, 0, '女');
    S.saveValidation({
      r1: 0, c1: 1, r2: 4, c2: 1, type: 'whole', op: 'between', v1: 1, v2: 10,
      allowBlank: false, style: 'warning', showInput: true, title: '标题', message: '消息', errorTitle: '错', errorMsg: '值不对',
    });
    S.saveValidation({ r1: 0, c1: 2, r2: 2, c2: 2, type: 'list', v1: '甲,乙,丙', style: 'info' });
    S.saveValidation({ r1: 0, c1: 3, r2: 2, c2: 3, type: 'list', v1: '=$A$1:$A$2', showInput: false });
    S.saveValidation({ r1: 0, c1: 4, r2: 2, c2: 4, type: 'date', op: 'le', v1: '2026-12-31' });
    S.saveValidation({ r1: 0, c1: 5, r2: 2, c2: 5, type: 'time', op: 'between', v1: '09:00', v2: '18:30' });
    S.saveValidation({ r1: 0, c1: 6, r2: 2, c2: 6, type: 'custom', v1: '=A1>0' });
    S.saveValidation({ r1: 0, c1: 7, r2: 2, c2: 7, type: 'textLength', op: 'le', v1: 5 });
    const out = S.exportXLSX();
    const book = readXLSX(out.bytes);
    const sheet = book.sheets.find((s) => s.name === '验证往返');
    expect(sheet.validations).toHaveLength(7);
    const [whole, lit, range, date, time, custom, tl] = sheet.validations;
    expect(whole).toMatchObject({
      r1: 0, c1: 1, r2: 4, c2: 1, type: 'whole', op: 'between', v1: 1, v2: 10,
      allowBlank: false, style: 'warning', showInput: true, title: '标题', message: '消息', errorTitle: '错', errorMsg: '值不对',
    });
    expect(lit).toMatchObject({ type: 'list', v1: '甲,乙,丙', style: 'info', allowBlank: true, op: '', v2: '' });
    expect(range).toMatchObject({ type: 'list', v1: '$A$1:$A$2', showInput: false, title: '', message: '' });
    expect(date).toMatchObject({ type: 'date', op: 'le', v1: 46387 });
    expect(time).toMatchObject({ type: 'time', op: 'between', v1: 0.375 });
    expect(time.v2).toBeCloseTo(18.5 / 24, 6);
    expect(custom).toMatchObject({ type: 'custom', op: '', v1: 'A1>0' });
    expect(tl).toMatchObject({ type: 'textLength', op: 'le', v1: 5 });
  });

  it('store 导入 xlsx（importXLSX）：数据验证规则随导入工作表一起还原，整次导入一步撤销', async () => {
    const { S } = await setup('验证导入');
    S.setRaw(0, 0, '红');
    S.setRaw(1, 0, '黄');
    S.saveValidation({ r1: 0, c1: 1, r2: 2, c2: 1, type: 'list', v1: '红,黄,绿', allowBlank: false, style: 'warning', title: '选颜色', message: '只能选列表里' });
    S.saveValidation({ r1: 0, c1: 2, r2: 4, c2: 2, type: 'whole', op: 'between', v1: 1, v2: 10, errorTitle: '错', errorMsg: '1 到 10' });
    const out = S.exportXLSX();
    const added = S.importXLSX(out.bytes, '验证导入.xlsx');
    expect(added).toBeTruthy();
    // 导入的工作表（重名加后缀）里规则已还原
    const imported = S.state.sheets.find((x) => x.name === '验证导入 (2)');
    expect(imported).toBeTruthy();
    expect(imported.validations).toHaveLength(2);
    const [list, whole] = imported.validations;
    expect(list).toMatchObject({ r1: 0, c1: 1, r2: 2, c2: 1, type: 'list', v1: '红,黄,绿', allowBlank: false, style: 'warning', title: '选颜色', message: '只能选列表里' });
    expect(whole).toMatchObject({ r1: 0, c1: 2, r2: 4, c2: 2, type: 'whole', op: 'between', v1: 1, v2: 10, errorTitle: '错', errorMsg: '1 到 10' });
    // 一次撤销移除全部导入表，原表规则不受影响
    expect(S.undo()).toBe(true);
    expect(S.state.sheets.some((x) => x.name === '验证导入 (2)')).toBe(false);
    const orig = S.state.sheets.find((x) => x.name === '验证导入');
    expect(orig.validations).toHaveLength(2);
  });

  it('外部 xlsx 导入：缺省 allowBlank / showInputMessage 按关闭处理，带引号的列表字面量反转义', async () => {
    const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const sheetXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${ns}"><sheetData/>` +
      '<dataValidations count="3">' +
      '<dataValidation type="list" showErrorMessage="1" sqref="A1:A3"><formula1>"甲,乙,丙"</formula1></dataValidation>' +
      '<dataValidation type="whole" operator="lessThan" sqref="B1:B2"><formula1>100</formula1></dataValidation>' +
      '<dataValidation type="custom" sqref="C1"><formula1>=D1&lt;&gt;""</formula1></dataValidation>' +
      '</dataValidations></worksheet>';
    const bytes = zipSync({
      '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
      'xl/workbook.xml': strToU8(
        `<?xml version="1.0"?><workbook xmlns="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="外部" sheetId="1" r:id="rId1"/></sheets></workbook>`
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'
      ),
      'xl/styles.xml': strToU8(
        `<?xml version="1.0"?><styleSheet xmlns="${ns}"><fonts count="1"><font/></fonts><fills count="2"><fill/><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="1"><xf/></cellXfs></styleSheet>`
      ),
      'xl/worksheets/sheet1.xml': strToU8(sheetXml),
    });
    const book = readXLSX(bytes);
    const list = book.sheets[0].validations;
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({
      r1: 0, c1: 0, r2: 2, c2: 0, type: 'list', op: '', v1: '甲,乙,丙',
      allowBlank: false, showInput: false, style: 'stop', title: '', message: '',
    });
    expect(list[1]).toMatchObject({ r1: 0, c1: 1, r2: 1, c2: 1, type: 'whole', op: 'lt', v1: 100, allowBlank: false, showInput: false });
    expect(list[2]).toMatchObject({ type: 'custom', v1: 'D1<>""', r1: 0, c1: 2, r2: 0, c2: 2 });
  });
});
