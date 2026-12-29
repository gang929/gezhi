// 数据整理（批次 2 第 15 项）：分列 / 删除重复项 / 快速填充 / 序列 / 插入删除单元格的纯函数与 store 动作。
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  parseT2CConfig,
  splitByDelimiters,
  splitByWidth,
  splitLine,
  previewT2C,
  rowSignature,
  findDuplicateRows,
  inferFlashFill,
  sanitizeSeriesConfig,
  seriesValues,
  stepDateSerial,
  shiftCellBlock,
  SERIES_LIMIT,
} from '../src/core/dataclean.js';
import { keyOf } from '../src/core/utils.js';

const serial = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);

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

async function setup(name = '整理') {
  globalThis.localStorage = makeStorage();
  vi.resetModules();
  const S = await import('../src/stores/workbook.js');
  S.addSheet(name);
  return S;
}

const rawAt = (S, r, c) => {
  const cell = S.state.cells[keyOf(r, c)];
  return cell && cell.raw !== undefined && cell.raw !== null ? String(cell.raw) : '';
};
const hasCell = (S, r, c) => !!S.state.cells[keyOf(r, c)];
const keyPos = (k) => {
  const m = /^([A-Z]+)(\d+)$/.exec(k);
  let c = 0;
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
  return [Number(m[2]) - 1, c - 1];
};

afterEach(() => {
  delete globalThis.localStorage;
});

describe('分列配置与拆分（纯函数）', () => {
  it('parseT2CConfig：默认分隔符模式；未选分隔符 / 其他为空 / 宽度非法时给出提示', () => {
    let r = parseT2CConfig({});
    // 默认所有分隔符都关闭，未勾选任何分隔符时给出提示
    expect(r).toEqual({ ok: false, error: '请至少选择一种分隔符' });
    r = parseT2CConfig({ mode: 'delimiter', delimiters: { comma: true } });
    expect(r.ok).toBe(true);
    expect(r.config).toMatchObject({ mode: 'delimiter', other: '', widths: [] });
    expect(r.config.delimiters).toEqual({ tab: false, semicolon: false, comma: true, space: false, other: false });

    r = parseT2CConfig({ mode: 'delimiter', delimiters: {} });
    expect(r).toEqual({ ok: false, error: '请至少选择一种分隔符' });

    r = parseT2CConfig({ mode: 'delimiter', delimiters: { other: true }, other: '' });
    expect(r).toEqual({ ok: false, error: '请填写其他分隔符' });
    // other 不做 trim：空格本身可作为分隔符
    r = parseT2CConfig({ mode: 'delimiter', delimiters: { other: true }, other: ' ' });
    expect(r.ok).toBe(true);
    expect(r.config.other).toBe(' ');
    // 固定宽度模式不校验分隔符，也不带 other
    r = parseT2CConfig({ mode: 'fixed', widths: '3', delimiters: { other: true }, other: 'x' });
    expect(r.ok).toBe(true);
    expect(r.config.other).toBe('');
  });

  it('parseT2CConfig：固定宽度解析 "3,7" / 数组并排序去重，拒绝 0、非数字、空与过大', () => {
    let r = parseT2CConfig({ mode: 'fixed', widths: '7, 3, 3' });
    expect(r.ok).toBe(true);
    expect(r.config.widths).toEqual([3, 7]);
    r = parseT2CConfig({ mode: 'fixed', widths: ['5', 2.0] });
    expect(r.config.widths).toEqual([2, 5]);

    expect(parseT2CConfig({ mode: 'fixed', widths: '' }).error).toContain('请填写固定宽度位置');
    expect(parseT2CConfig({ mode: 'fixed', widths: '0,3' }).error).toBe('固定宽度位置必须是正整数，用逗号分隔，如 3,7');
    expect(parseT2CConfig({ mode: 'fixed', widths: '3,abc' }).ok).toBe(false);
    expect(parseT2CConfig({ mode: 'fixed', widths: [1.5] }).ok).toBe(false);
    expect(parseT2CConfig({ mode: 'fixed', widths: '10001' }).error).toContain('过大');
    expect(parseT2CConfig({ mode: 'fixed', widths: true }).ok).toBe(false);
  });

  it('splitByDelimiters：Tab / 分号 / 逗号 / 空格 / 其他；连续分隔符留空字段，连续空格合并', () => {
    expect(splitByDelimiters('a\tb\tc', { delimiters: { tab: true } })).toEqual(['a', 'b', 'c']);
    expect(splitByDelimiters('a,b,,c', { delimiters: { comma: true } })).toEqual(['a', 'b', '', 'c']);
    expect(splitByDelimiters('a1;b2', { delimiters: { semicolon: true, comma: true } })).toEqual(['a1', 'b2']);
    expect(splitByDelimiters('  a   b  c ', { delimiters: { space: true } })).toEqual(['', 'a', 'b', 'c', '']);
    expect(splitByDelimiters('甲|乙||丙', { delimiters: { other: true }, other: '|' })).toEqual(['甲', '乙', '', '丙']);
    expect(splitByDelimiters('a-b_c', { delimiters: { other: true }, other: '-_' })).toEqual(['a', 'b', 'c']);
    expect(splitByDelimiters('原样', { delimiters: {} })).toEqual(['原样']);
    // 逗号和空格同时勾选：空格不合并紧邻逗号产生的空字段
    expect(splitByDelimiters('a, b', { delimiters: { comma: true, space: true } })).toEqual(['a', '', 'b']);
  });

  it('splitByWidth / splitLine / previewT2C：按字符切分，短字符串补空段，预览跳过空行', () => {
    expect(splitByWidth('abcdefgh', [3, 7])).toEqual(['abc', 'defg', 'h']);
    expect(splitByWidth('ab', [3, 7])).toEqual(['ab', '', '']);
    expect(splitByWidth('张三丰李四', [2, 4])).toEqual(['张三', '丰李', '四']);
    expect(splitByWidth('abc', [])).toEqual(['abc']);
    expect(splitLine('a,b', { mode: 'fixed', widths: [2] })).toEqual(['a,', 'b']);
    expect(splitLine('a,b', { mode: 'delimiter', delimiters: { comma: true } })).toEqual(['a', 'b']);

    const cfg = parseT2CConfig({ delimiters: { comma: true } }).config;
    const pv = previewT2C(['a,b', '', 'c,d', 'e,f', 'g,h'], cfg, 3);
    expect(pv.map((x) => x.text)).toEqual(['a,b', 'c,d', 'e,f']);
    expect(pv[0].parts).toEqual(['a', 'b']);
  });
});

describe('删除重复项（纯函数）', () => {
  it('rowSignature / findDuplicateRows：忽略首尾空格与大小写，保留每组第一条', () => {
    expect(rowSignature([' A ', '1'])).toBe('["a","1"]');
    expect(rowSignature([' A ', '1'])).toBe(rowSignature(['a', '1']));
    expect(rowSignature([null, undefined])).toBe('["",""]');
    expect(rowSignature(['North', ' 100 '])).not.toBe(rowSignature(['north', '100.0']));
    const keys = [['x'], ['y'], ['X '], ['z'], ['y'], [''], [null]].map(rowSignature);
    expect(findDuplicateRows(keys)).toEqual({
      keep: [0, 1, 3, 5],
      removed: [2, 4, 6],
    });
    expect(findDuplicateRows([])).toEqual({ keep: [], removed: [] });
  });
});

describe('快速填充（纯函数）', () => {
  const infer = (samples) => inferFlashFill(samples);

  it('单列文本变换：复制、大小写、去空格、只保留数字 / 字母、去连字符', () => {
    expect(infer([{ inputs: ['abc'], output: 'abc' }]).label).toBe('复制原文');
    expect(infer([{ inputs: ['Tom Smith'], output: 'TOM SMITH' }]).label).toBe('转为大写');
    expect(infer([{ inputs: ['Tom Smith'], output: 'tom smith' }]).label).toBe('转为小写');
    expect(infer([{ inputs: ['tom smith'], output: 'Tom Smith' }]).label).toBe('首字母大写');
    expect(infer([{ inputs: ['a b'], output: 'ab' }]).apply(['x y'])).toBe('xy');
    expect(infer([{ inputs: ['a-1 b'], output: '1' }]).label).toBe('只保留数字');
    expect(infer([{ inputs: ['abc123'], output: 'abc' }]).label).toBe('只保留字母');
    // 纯数字串先命中「只保留数字」（候选顺序在前）；含字母时才轮到「去掉连字符」
    expect(infer([{ inputs: ['138-0013-8000'], output: '13800138000' }]).label).toBe('只保留数字');
    const noDash = infer([{ inputs: ['A-B_1'], output: 'AB1' }]);
    expect(noDash.label).toBe('去掉连字符');
    expect(noDash.apply(['x-y_z'])).toBe('xyz');
    expect(infer([{ inputs: [' a b '], output: 'ab' }]).label).toBe('去掉空格');
  });

  it('取词、取分隔段、@ 前后、前 N / 后 N 个字符', () => {
    const first = infer([{ inputs: ['Tom Smith'], output: 'Tom' }]);
    expect(first.label).toBe('取第一个词');
    expect(first.apply(['Ada Lovelace'])).toBe('Ada');
    const last = infer([{ inputs: ['Tom Smith'], output: 'Smith' }]);
    expect(last.label).toBe('取最后一个词');
    expect(last.apply(['Ada Lovelace'])).toBe('Lovelace');

    expect(infer([{ inputs: ['北京市-朝阳区-三里屯'], output: '北京市' }]).label).toBe('取第一个分隔段');
    const seg = infer([{ inputs: ['北京市-朝阳区-三里屯'], output: '三里屯' }]);
    expect(seg.label).toBe('取最后一个分隔段');
    expect(seg.apply(['上海市/浦东新区/陆家嘴'])).toBe('陆家嘴');

    expect(infer([{ inputs: ['tom@example.com'], output: 'tom' }]).label).toBe('取「@」前的文本');
    const domain = infer([{ inputs: ['tom@example.com'], output: 'example.com' }]);
    expect(domain.label).toBe('取「@」后的文本');
    expect(domain.apply(['a@b.cn'])).toBe('b.cn');

    const pre = infer([{ inputs: ['张三丰'], output: '张三' }]);
    expect(pre.label).toBe('取第 1 列的前 2 个字符');
    expect(pre.apply(['欧阳修文'])).toBe('欧阳');
    const suf = infer([{ inputs: ['张三丰'], output: '丰' }]);
    expect(suf.label).toBe('取第 1 列的后 1 个字符');
    expect(suf.apply(['李四光'])).toBe('光');
  });

  it('多列连接：自动识别分隔符、逆序、三列取两列、三列全连接', () => {
    const dash = infer([{ inputs: ['张三', '技术部'], output: '张三-技术部' }]);
    expect(dash.label).toBe('用「-」连接所有列');
    expect(dash.apply(['李四', '市场部'])).toBe('李四-市场部');

    const space = infer([{ inputs: ['张', '三'], output: '张 三' }]);
    expect(space.apply(['李', '四'])).toBe('李 四');

    const rev = infer([{ inputs: ['张三', '技术部'], output: '技术部：张三' }]);
    expect(rev.label).toBe('用「：」逆序连接两列');
    expect(rev.apply(['李四', '市场部'])).toBe('市场部：李四');

    const ymd = infer([{ inputs: ['2026', '12', '31'], output: '2026/12/31' }]);
    expect(ymd.apply(['2027', '1', '5'])).toBe('2027/1/5');

    const pair = infer([{ inputs: ['甲', '乙', '丙'], output: '丙-乙' }]);
    expect(pair.label).toBe('用「-」连接第 3 与第 2 列');
    expect(pair.apply(['一', '二', '三'])).toBe('三-二');
  });

  it('示例不一致、没有示例、源列数不一致时返回 null；多示例必须全部吻合', () => {
    expect(infer([])).toBeNull();
    expect(infer([{ inputs: ['张三'], output: '' }])).toBeNull();
    expect(
      infer([
        { inputs: ['张三'], output: '张' },
        { inputs: ['李四'], output: '四' },
      ])
    ).toBeNull();
    expect(
      infer([
        { inputs: ['张三', 'x'], output: '张' },
        { inputs: ['李四'], output: '李' },
      ])
    ).toBeNull();
    const model = infer([
      { inputs: ['2026-12-30'], output: '2026' },
      { inputs: ['2027-01-05'], output: '2027' },
    ]);
    expect(model.label).toBe('取第一个分隔段');
    expect(model.apply(['2028-02-02'])).toBe('2028');
  });
});

describe('序列（纯函数）', () => {
  it('sanitizeSeriesConfig：默认值、等比默认步长 2、类型与步长 / 终止值校验', () => {
    expect(sanitizeSeriesConfig({})).toEqual({
      ok: true,
      config: { seriesIn: 'cols', type: 'linear', step: 1, stop: null, dateUnit: 'day' },
    });
    expect(sanitizeSeriesConfig({ type: 'growth' }).config.step).toBe(2);
    expect(sanitizeSeriesConfig({ seriesIn: 'rows', type: 'date', step: '', stop: '45322', dateUnit: 'month' })).toEqual({
      ok: true,
      config: { seriesIn: 'rows', type: 'date', step: 1, stop: 45322, dateUnit: 'month' },
    });
    expect(sanitizeSeriesConfig({ type: 'growth', step: 0 }).error).toBe('等比序列的步长不能为 0');
    expect(sanitizeSeriesConfig({ type: 'date', step: 1.5 }).error).toBe('日期序列的步长必须是非零整数');
    expect(sanitizeSeriesConfig({ type: 'date', step: 0 }).error).toBe('日期序列的步长必须是非零整数');
    expect(sanitizeSeriesConfig({ type: 'date', step: 1e6 }).error).toBe('日期序列的步长过大');
    expect(sanitizeSeriesConfig({ step: 'abc' }).error).toBe('步长值必须是数值');
    expect(sanitizeSeriesConfig({ stop: 'abc' }).error).toBe('终止值必须是数值');
    expect(sanitizeSeriesConfig({ type: 'date', stop: -3 }).error).toBe('终止值不是有效日期');
    expect(sanitizeSeriesConfig({ step: '1e13' }).error).toBe('步长值过大');
  });

  it('seriesValues：等差步长 / 负步长 / 终止值（正反方向）/ 浮点清理 / 上限', () => {
    expect(seriesValues([1, 2], { type: 'linear', step: 2, stop: 8 }, 10)).toEqual([4, 6, 8]);
    expect(seriesValues([1, 2], { type: 'linear', step: 2, stop: 7 }, 10)).toEqual([4, 6]);
    expect(seriesValues([10], { type: 'linear', step: -3, stop: 2 }, 10)).toEqual([7, 4]);
    expect(seriesValues([10], { type: 'linear', step: 3, stop: 12 }, 10)).toEqual([]);
    expect(seriesValues([0.1, 0.2], { type: 'linear', step: 0.1 }, 3)).toEqual([0.3, 0.4, 0.5]);
    expect(seriesValues([5], { type: 'linear', step: 0 }, 3)).toEqual([5, 5, 5]);
    expect(seriesValues([1], { type: 'linear', step: 1 }, 150)).toHaveLength(150);
    expect(seriesValues([], { type: 'linear', step: 1 }, 5)).toEqual([]);
    expect(seriesValues([1], { type: 'linear', step: 1 }, 0)).toEqual([]);
    expect(seriesValues([1], { type: 'linear', step: 1 }, SERIES_LIMIT + 100)).toHaveLength(SERIES_LIMIT);
  });

  it('seriesValues：等比含终止值；初始值为 0 或步长 0 时为空；自动填充按最后两值之差外推', () => {
    expect(seriesValues([1], { type: 'growth', step: 3, stop: 30 }, 5)).toEqual([3, 9, 27]);
    expect(seriesValues([1], { type: 'growth', step: 2 }, 4)).toEqual([2, 4, 8, 16]);
    expect(seriesValues([1], { type: 'growth', step: 0 }, 4)).toEqual([]);
    expect(seriesValues([0], { type: 'growth', step: 2 }, 4)).toEqual([]);
    expect(seriesValues([2, 5], { type: 'auto', step: 100 }, 3)).toEqual([8, 11, 14]);
    expect(seriesValues([2], { type: 'auto', step: 5 }, 3)).toEqual([7, 12, 17]);
    expect(seriesValues([5], { type: 'auto', step: -2, stop: 1 }, 5)).toEqual([3, 1]);
  });

  it('日期序列：日 / 工作日 / 月（按月末夹取）/ 年（闰日）/ 负步长 / 终止值', () => {
    const dec30 = serial(2026, 12, 30);
    const dec31 = serial(2026, 12, 31);
    expect(stepDateSerial(dec30, 1, 'day')).toBe(dec31);
    expect(seriesValues([dec30], { type: 'date', step: 1, dateUnit: 'day', stop: dec31 }, 5)).toEqual([dec31]);
    // 2022-12-30 是周五，下一个工作日是 2023-01-02（44928）
    expect(44925).toBe(serial(2022, 12, 30));
    expect(stepDateSerial(44925, 1, 'weekday')).toBe(44928);
    expect(stepDateSerial(44928, -1, 'weekday')).toBe(44925);
    expect(stepDateSerial(44925, 2, 'weekday')).toBe(44929);
    // 月末夹取：2024-01-31 + 1 个月 = 2024-02-29（闰年）；+ 1 年 = 2025-02-28
    const jan31 = serial(2024, 1, 31);
    expect(stepDateSerial(jan31, 1, 'month')).toBe(serial(2024, 2, 29));
    expect(stepDateSerial(serial(2024, 2, 29), 1, 'year')).toBe(serial(2025, 2, 28));
    expect(stepDateSerial(serial(2024, 12, 15), -2, 'month')).toBe(serial(2024, 10, 15));
    expect(stepDateSerial(dec30, 0, 'day')).toBeNaN();
    expect(stepDateSerial(0, -5, 'day')).toBeNaN();
    expect(seriesValues([dec30], { type: 'date', step: 1, dateUnit: 'day', stop: dec30 }, 5)).toEqual([]);
    expect(
      seriesValues([serial(2026, 1, 1)], { type: 'date', step: 1, dateUnit: 'month', stop: serial(2026, 3, 31) }, 9)
    ).toEqual([serial(2026, 2, 1), serial(2026, 3, 1)]);
  });
});

describe('shiftCellBlock 插入删除单元格（纯函数）', () => {
  const cells = () => ({
    A1: { raw: 'a' },
    B1: { raw: 'b' },
    A2: { raw: 'c' },
    B2: { raw: 'd', style: { bold: true } },
  });

  it('插入：右移 / 下移，选区空出，搬移内容与样式；不影响其它行 / 列', () => {
    const right = shiftCellBlock(cells(), { r1: 0, c1: 0, r2: 0, c2: 0 }, 'right', 'insert', 10, 10);
    expect(right.ok).toBe(true);
    expect(Object.keys(right.cells).sort()).toEqual(['A2', 'B1', 'B2', 'C1']);
    expect(right.cells.A1).toBeUndefined();
    expect(right.cells.B1).toEqual({ raw: 'a' });
    expect(right.cells.C1).toEqual({ raw: 'b' });

    // 选区 A1:B1（高 1）下移：A、B 两列从第 1 行起整体下移 1 行，选区位置空出
    const down = shiftCellBlock(cells(), { r1: 0, c1: 0, r2: 0, c2: 1 }, 'down', 'insert', 10, 10);
    expect(Object.keys(down.cells).sort()).toEqual(['A2', 'A3', 'B2', 'B3']);
    expect(down.cells.A2).toEqual({ raw: 'a' });
    expect(down.cells.B2).toEqual({ raw: 'b' });
    expect(down.cells.A3).toEqual({ raw: 'c' });
    expect(down.cells.B3).toEqual({ raw: 'd', style: { bold: true } });
    expect(down.cells.A4).toBeUndefined();
  });

  it('删除：左移 / 上移，被删范围清掉，其余不动；插入越界返回 overflow', () => {
    const left = shiftCellBlock(cells(), { r1: 0, c1: 0, r2: 0, c2: 0 }, 'left', 'delete', 10, 10);
    expect(left.ok).toBe(true);
    expect(left.cells.A1).toEqual({ raw: 'b' });
    expect(left.cells.B1).toBeUndefined();
    expect(left.cells.A2).toEqual({ raw: 'c' });
    expect(left.cells.B2).toEqual({ raw: 'd', style: { bold: true } });

    const up = shiftCellBlock(cells(), { r1: 0, c1: 0, r2: 0, c2: 1 }, 'up', 'delete', 10, 10);
    expect(up.cells.A1).toEqual({ raw: 'c' });
    expect(up.cells.B1).toEqual({ raw: 'd', style: { bold: true } });
    expect(up.cells.A2).toBeUndefined();
    expect(up.cells.B2).toBeUndefined();

    const over = shiftCellBlock(cells(), { r1: 0, c1: 0, r2: 0, c2: 0 }, 'right', 'insert', 10, 3);
    // B1 → C1，C1 无内容；把选区扩为 2 列时 B1 → D1 越界
    expect(over.ok).toBe(true);
    const over2 = shiftCellBlock({ C1: { raw: 'end' }, A1: { raw: 'a' } }, { r1: 0, c1: 0, r2: 0, c2: 0 }, 'right', 'insert', 10, 3);
    expect(over2).toEqual({ ok: false, overflow: true });
  });

  it('方向 / 模式不合法或范围越界时返回 error invalid；公式不重写', () => {
    expect(shiftCellBlock(cells(), { r1: 0, c1: 0, r2: 0, c2: 0 }, 'left', 'insert', 10, 10).error).toBe('invalid');
    expect(shiftCellBlock(cells(), { r1: 0, c1: 0, r2: 0, c2: 0 }, 'right', 'delete', 10, 10).error).toBe('invalid');
    expect(shiftCellBlock(cells(), { r1: -1, c1: 0, r2: 0, c2: 0 }, 'right', 'insert', 10, 10).error).toBe('invalid');
    expect(shiftCellBlock(cells(), { r1: 0, c1: 8, r2: 0, c2: 9 }, 'right', 'insert', 10, 10).ok).toBe(true);
    expect(shiftCellBlock(cells(), { r1: 0, c1: 8, r2: 0, c2: 9 }, 'right', 'insert', 10, 9).error).toBe('invalid');
    expect(shiftCellBlock(cells(), { r1: 9, c1: 0, r2: 10, c2: 0 }, 'down', 'insert', 10, 10).error).toBe('invalid');
    expect(shiftCellBlock(cells(), { r1: 0, c1: 0, r2: 0, c2: 0 }, 'up', 'delete', 10, 10).ok).toBe(true);
    const f = shiftCellBlock({ A1: { raw: '=B1+1' }, B1: { raw: '2' } }, { r1: 0, c1: 0, r2: 0, c2: 0 }, 'right', 'insert', 10, 10);
    expect(f.cells.B1).toEqual({ raw: '=B1+1' });
  });
});

function selRange(S, r1, c1, r2, c2) {
  S.selectCell(r1, c1);
  S.moveSelection(r2 - r1, c2 - c1, true);
}

describe('删除重复项（store）', () => {
  it('按列子集比较（忽略首尾空格与大小写），保留每组第一条并上移内容与样式；一步撤销', async () => {
    const S = await setup();
    S.setRaw(0, 0, '姓名');
    S.setRaw(0, 1, '部门');
    S.setRaw(1, 0, '张三');
    S.setRaw(1, 1, '技术部');
    S.setRaw(2, 0, '李四');
    S.setRaw(2, 1, '市场部');
    S.setRaw(3, 0, '张三');
    S.setRaw(3, 1, '销售部');
    S.setRaw(4, 0, ' 张三 ');
    S.setRaw(4, 1, '客服部');
    S.setRaw(5, 0, '王五');
    S.setRaw(5, 1, '财务部');
    S.setStyle(5, 1, { bold: true });
    S.setStyle(5, 1, { italic: true });
    selRange(S, 0, 0, 5, 1);

    expect(S.removeDuplicates({ columns: [0], hasHeader: true })).toBe(true);
    expect(rawAt(S, 0, 0)).toBe('姓名'); // 标题行不动
    expect(rawAt(S, 1, 0)).toBe('张三');
    expect(rawAt(S, 2, 0)).toBe('李四');
    expect(rawAt(S, 3, 0)).toBe('王五');
    expect(rawAt(S, 3, 1)).toBe('财务部');
    expect(S.state.cells[keyOf(3, 1)].style).toMatchObject({ bold: true, italic: true }); // 样式随行上移
    expect(hasCell(S, 4, 0)).toBe(false);
    expect(hasCell(S, 5, 0)).toBe(false);
    expect(S.ui.toast).toBe('已删除 2 个重复项，保留 3 个唯一值');

    S.undo();
    expect(rawAt(S, 3, 0)).toBe('张三');
    expect(rawAt(S, 3, 1)).toBe('销售部');
    expect(rawAt(S, 4, 0)).toBe(' 张三 ');
    expect(rawAt(S, 5, 0)).toBe('王五');
  });

  it('未传 columns 时按全部选中列比较；无重复时返回 true 并提示，不产生撤销步骤', async () => {
    const S = await setup();
    S.setRaw(0, 0, 'Apple');
    S.setRaw(0, 1, '1');
    S.setRaw(1, 0, 'apple');
    S.setRaw(1, 1, '2'); // 第 2 列不同 → 未选列子集时不重复
    S.setRaw(2, 0, 'APPLE');
    S.setRaw(2, 1, '2');
    selRange(S, 0, 0, 2, 1);

    expect(S.removeDuplicates({})).toBe(true);
    expect(S.ui.toast).toBe('已删除 1 个重复项，保留 2 个唯一值');
    expect(rawAt(S, 0, 0)).toBe('Apple');
    expect(rawAt(S, 1, 0)).toBe('apple');
    expect(rawAt(S, 1, 1)).toBe('2');
    expect(hasCell(S, 2, 0)).toBe(false);

    S.undo();
    expect(rawAt(S, 2, 0)).toBe('APPLE');

    // 改成只按第 1 列比较：Apple / apple / APPLE 视为重复
    selRange(S, 0, 0, 2, 1);
    expect(S.removeDuplicates({ columns: [0] })).toBe(true);
    expect(S.ui.toast).toBe('已删除 2 个重复项，保留 1 个唯一值');
    expect(rawAt(S, 0, 1)).toBe('1');
    expect(hasCell(S, 1, 0)).toBe(false);
    expect(hasCell(S, 2, 0)).toBe(false);
    S.undo();

    // 列子集越界 / 非整数被忽略后回退为全部列；空列数组也回退全部列
    S.setRaw(2, 0, 'apple');
    S.setRaw(2, 1, '1');
    selRange(S, 0, 0, 2, 1);
    expect(S.removeDuplicates({ columns: [99, 'x'] })).toBe(true);
    expect(S.ui.toast).toBe('已删除 1 个重复项，保留 2 个唯一值');
    S.undo();

    // 无重复：返回 true、toast，不产生新的撤销步骤
    S.setRaw(1, 0, 'banana');
    S.setRaw(2, 0, 'cherry');
    selRange(S, 0, 0, 2, 1);
    expect(S.removeDuplicates({})).toBe(true);
    expect(S.ui.toast).toBe('未发现重复项');
    S.undo(); // 回退的是上一条 setRaw（第 3 行变回 apple），说明删除重复项没有压入历史
    expect(rawAt(S, 2, 0)).toBe('apple');
  });

  it('数字按显示文本比较；只清除选区内的格子，选区外不受影响', async () => {
    const S = await setup();
    S.setRaw(0, 0, '1000');
    S.setStyle(0, 0, { fmt: '#,##0' }); // 显示为 1,000；后面的 1000 显示为 1000 → 不视为重复
    S.setRaw(0, 1, '甲');
    S.setRaw(0, 2, '选区外');
    S.setRaw(1, 0, '1000');
    S.setRaw(1, 1, '乙');
    S.setRaw(2, 0, '1000');
    S.setRaw(2, 1, '丙');
    selRange(S, 0, 0, 2, 1);
    expect(S.removeDuplicates({ columns: [0] })).toBe(true);
    expect(S.ui.toast).toBe('已删除 1 个重复项，保留 2 个唯一值');
    expect(rawAt(S, 0, 0)).toBe('1000');
    expect(S.state.cells.A1.style).toMatchObject({ fmt: '#,##0' });
    expect(rawAt(S, 1, 0)).toBe('1000');
    expect(rawAt(S, 1, 1)).toBe('乙');
    expect(hasCell(S, 2, 0)).toBe(false);
    expect(rawAt(S, 0, 2)).toBe('选区外'); // C 列在选区外，保持原样
  });

  it('拒绝合并选区与单行', async () => {
    const S = await setup();
    S.setRaw(0, 0, 'a');
    S.setRaw(1, 0, 'a');
    S.setRaw(1, 1, 'b');
    S.mergeCells(0, 0, 0, 1); // A1:B1
    selRange(S, 0, 0, 1, 0);
    expect(S.removeDuplicates({})).toBe(false);
    expect(S.ui.toast).toBe('选区包含合并单元格，无法删除重复项');

    S.unmergeCells(0, 0, 0, 1);
    S.setRaw(0, 0, 'a');
    S.setRaw(0, 1, 'x');
    selRange(S, 0, 0, 0, 1);
    expect(S.removeDuplicates({})).toBe(false);
    expect(S.ui.toast).toBe('请选择至少两行数据（可包含标题行）');
  });
});

describe('分列（store）', () => {
  it('t2cTargetRange：单格取所在列上下连续非空块，多格用选区本身', async () => {
    const S = await setup();
    S.setRaw(1, 0, 'a');
    S.setRaw(2, 0, 'b');
    S.setRaw(4, 0, 'c');
    S.selectCell(2, 0);
    expect(S.t2cTargetRange()).toEqual({ r1: 1, c1: 0, r2: 2, c2: 0 });
    S.selectCell(3, 0); // 空格上：只取这一个空格
    expect(S.t2cTargetRange()).toEqual({ r1: 3, c1: 0, r2: 3, c2: 0 });
    selRange(S, 0, 0, 1, 1);
    expect(S.t2cTargetRange()).toEqual({ r1: 0, c1: 0, r2: 1, c2: 1 });
  });

  it('按分隔符拆单列数据块：写入右侧、沿用源格样式、展开选区；一步撤销', async () => {
    const S = await setup();
    S.setRaw(0, 0, '甲,20,北京');
    S.setRaw(1, 0, '乙,30,上海');
    S.setRaw(2, 0, '丙,40,广州');
    S.setRaw(4, 0, '不在连续块内,1');
    S.setStyle(0, 0, { bold: true });
    S.setStyle(0, 0, { italic: true });
    S.selectCell(0, 0);

    expect(S.textToColumns({ mode: 'delimiter', delimiters: { comma: true } })).toBe(true);
    expect(['A1', 'B1', 'C1', 'A2', 'B2', 'C2', 'A3', 'B3', 'C3'].map((k) => S.state.cells[k] && S.state.cells[k].raw)).toEqual([
      '甲', '20', '北京', '乙', '30', '上海', '丙', '40', '广州',
    ]);
    expect(S.state.cells.B1.style).toMatchObject({ bold: true, italic: true });
    expect(S.state.cells.A1.style).toMatchObject({ bold: true, italic: true });
    expect(rawAt(S, 4, 0)).toBe('不在连续块内,1'); // 空行隔开的数据块不动
    expect(hasCell(S, 4, 1)).toBe(false);
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(S.ui.focus).toEqual({ r: 2, c: 2 });
    expect(S.ui.toast).toBe('');

    S.undo();
    expect(rawAt(S, 0, 0)).toBe('甲,20,北京');
    expect(hasCell(S, 0, 1)).toBe(false);
    expect(hasCell(S, 2, 2)).toBe(false);
  });

  it('多格选区按固定宽度拆分（制表符 / 空格 / 其他分隔符与连续空格合并）', async () => {
    const S = await setup();
    S.setRaw(0, 1, 'abcdef');
    S.setRaw(1, 1, 'uvwxyz');
    S.setRaw(2, 1, '12');
    selRange(S, 0, 1, 2, 1);
    expect(S.textToColumns({ mode: 'fixed', widths: '2, 4' })).toBe(true);
    expect(['B1', 'C1', 'D1', 'B2', 'C2', 'D2', 'B3', 'C3', 'D3'].map((k) => rawAt(S, ...keyPos(k)))).toEqual([
      'ab', 'cd', 'ef', 'uv', 'wx', 'yz', '12', '', '',
    ]);
    expect(S.ui.focus).toEqual({ r: 2, c: 3 });

    // 换一张表测其他分隔符与连续空格
    S.addSheet('分隔符');
    S.setRaw(0, 0, '甲|乙||丙');
    S.setRaw(1, 0, 'A   B  C');
    selRange(S, 0, 0, 1, 0);
    expect(S.textToColumns({ mode: 'delimiter', delimiters: { other: true }, other: '|' })).toBe(true);
    expect([rawAt(S, 0, 0), rawAt(S, 0, 1), rawAt(S, 0, 2), rawAt(S, 0, 3)]).toEqual(['甲', '乙', '', '丙']);
    expect(rawAt(S, 1, 0)).toBe('A   B  C'); // 第 2 行没有「|」，整段留在原列
    expect(S.ui.toast).toBe('');

    S.addSheet('空格');
    S.setRaw(0, 0, 'A   B  C');
    S.selectCell(0, 0);
    expect(S.textToColumns({ mode: 'delimiter', delimiters: { space: true } })).toBe(true);
    expect([rawAt(S, 0, 0), rawAt(S, 0, 1), rawAt(S, 0, 2)]).toEqual(['A', 'B', 'C']);
  });

  it('配置报错、多列、空数据、列数过多与超出表格范围时拒绝并提示', async () => {
    const S = await setup();
    S.setRaw(0, 0, 'a,b');
    S.selectCell(0, 0);
    expect(S.textToColumns({ mode: 'delimiter', delimiters: {} })).toBe(false);
    expect(S.ui.toast).toBe('请至少选择一种分隔符');
    expect(S.textToColumns({ mode: 'delimiter', delimiters: { other: true }, other: '' })).toBe(false);
    expect(S.ui.toast).toBe('请填写其他分隔符');
    expect(S.textToColumns({ mode: 'fixed', widths: '0,2' })).toBe(false);
    expect(S.ui.toast).toBe('固定宽度位置必须是正整数，用逗号分隔，如 3,7');
    expect(S.textToColumns({ mode: 'fixed', widths: '' })).toBe(false);
    expect(S.ui.toast).toContain('请填写固定宽度位置');

    selRange(S, 0, 0, 0, 1);
    expect(S.textToColumns({ mode: 'delimiter', delimiters: { comma: true } })).toBe(false);
    expect(S.ui.toast).toBe('分列只能处理一列，请选择单列单元格');

    S.addSheet('空表');
    S.selectCell(2, 2);
    expect(S.textToColumns({ mode: 'delimiter', delimiters: { comma: true } })).toBe(false);
    expect(S.ui.toast).toBe('没有可分列的数据');

    S.addSheet('很多列');
    S.setRaw(0, 0, 'a,'.repeat(200) + 'a');
    S.selectCell(0, 0);
    expect(S.textToColumns({ mode: 'delimiter', delimiters: { comma: true } })).toBe(false);
    expect(S.ui.toast).toBe('分列后的列数过多（最多 200 列）');

    S.addSheet('越界');
    S.setRaw(0, 51, 'a,b');
    S.selectCell(0, 51);
    expect(S.textToColumns({ mode: 'delimiter', delimiters: { comma: true } })).toBe(false);
    expect(S.ui.toast).toBe('分列后会超出表格范围，请先清理右侧数据');
    expect(rawAt(S, 0, 51)).toBe('a,b');
  });

  it('覆盖目标区合并单元格；遇停止样式的数据验证不合规目标格跳过并提示，全部被跳过时返回 false', async () => {
    const S = await setup();
    S.setRaw(0, 0, 'a,b,c');
    S.mergeCells(0, 1, 0, 2);
    S.selectCell(0, 0);
    expect(S.textToColumns({ mode: 'delimiter', delimiters: { comma: true } })).toBe(true);
    expect(S.mergeAt(0, 1)).toBeNull();
    expect([rawAt(S, 0, 0), rawAt(S, 0, 1), rawAt(S, 0, 2)]).toEqual(['a', 'b', 'c']);
    S.undo();
    expect(S.mergeAt(0, 1)).not.toBeNull();
    expect(rawAt(S, 0, 0)).toBe('a,b,c');

    S.addSheet('验证');
    S.setRaw(0, 0, '甲,abc');
    S.saveValidation({ r1: 0, c1: 1, r2: 0, c2: 1, type: 'whole', op: 'between', v1: 1, v2: 10, style: 'stop' });
    S.selectCell(0, 0);
    expect(S.textToColumns({ mode: 'delimiter', delimiters: { comma: true } })).toBe(true);
    expect(rawAt(S, 0, 0)).toBe('甲');
    expect(rawAt(S, 0, 1)).toBe('');
    expect(S.ui.toast).toBe('已跳过 1 个不符合数据验证的单元格');

    // 只有被跳过的格：不写入、无撤销，返回 false
    S.addSheet('全跳过');
    S.setRaw(0, 0, 'abc');
    S.saveValidation({ r1: 0, c1: 0, r2: 0, c2: 2, type: 'whole', op: 'between', v1: 1, v2: 10, style: 'stop' });
    S.selectCell(0, 0);
    expect(S.textToColumns({ mode: 'fixed', widths: '1' })).toBe(false);
    expect(S.ui.toast).toBe('已跳过 2 个不符合数据验证的单元格'); // widths '1' 拆成 'a' 与 'bc' 两段，都被拦截
    expect(rawAt(S, 0, 0)).toBe('abc');
  });
});

describe('快速填充（store）', () => {
  it('单格选区自动上下扩展，只填目标列空白格并沿用示例样式；一步撤销', async () => {
    const S = await setup();
    S.setRaw(0, 0, '张三');
    S.setRaw(1, 0, '李四');
    S.setRaw(2, 0, '王五');
    S.setRaw(3, 0, '赵六');
    S.setRaw(0, 1, '张');
    S.setRaw(1, 1, '李'); // 已有内容的不覆盖
    S.setStyle(0, 1, { bold: true });
    S.setStyle(0, 1, { italic: true });
    S.selectCell(0, 1);

    expect(S.flashFill()).toBe(true);
    expect(rawAt(S, 1, 1)).toBe('李');
    expect(rawAt(S, 2, 1)).toBe('王');
    expect(rawAt(S, 3, 1)).toBe('赵');
    expect(S.state.cells[keyOf(2, 1)].style).toMatchObject({ bold: true, italic: true });
    expect(S.state.cells[keyOf(1, 1)].style).toBeUndefined(); // 原有内容不被改样式
    expect(S.ui.toast).toBe('已快速填充 2 个单元格（取第 1 列的前 1 个字符）');

    S.undo();
    expect(hasCell(S, 2, 1)).toBe(false);
    expect(hasCell(S, 3, 1)).toBe(false);
    expect(rawAt(S, 1, 1)).toBe('李');
  });

  it('多列源数据连接：按左侧连续非空列推断分隔符与逆序规则', async () => {
    const S = await setup();
    S.setRaw(0, 0, '张三');
    S.setRaw(0, 1, '技术部');
    S.setRaw(0, 2, '张三-技术部');
    S.setRaw(1, 0, '李四');
    S.setRaw(1, 1, '市场部');
    S.setRaw(2, 0, '王五');
    S.setRaw(2, 1, '财务部');
    S.selectCell(0, 2);
    expect(S.flashFill()).toBe(true);
    expect(rawAt(S, 1, 2)).toBe('李四-市场部');
    expect(rawAt(S, 2, 2)).toBe('王五-财务部');
    expect(S.ui.toast).toBe('已快速填充 2 个单元格（用「-」连接所有列）');

    S.addSheet('逆序');
    S.setRaw(0, 0, '张三');
    S.setRaw(0, 1, '技术部');
    S.setRaw(0, 2, '技术部：张三');
    S.setRaw(1, 0, '李四');
    S.setRaw(1, 1, '市场部');
    S.selectCell(0, 2);
    expect(S.flashFill()).toBe(true);
    expect(rawAt(S, 1, 2)).toBe('市场部：李四');
  });

  it('不识别标题行：标题行示例不吻合时提示补充示例；非相邻源列不被使用', async () => {
    const S = await setup();
    S.setRaw(0, 0, '姓名');
    S.setRaw(0, 1, '姓氏');
    S.setRaw(1, 0, '张三');
    S.setStyle(0, 1, { bold: true });
    selRange(S, 0, 0, 1, 1);
    S.selectCell(0, 1);
    expect(S.flashFill()).toBe(false);
    expect(S.ui.toast).toBe('无法从示例推断填充规则，请补充或调整示例');

    // 左侧相邻列为空时，不会跨过空列去用更左边的数据
    S.addSheet('不相邻');
    S.setRaw(0, 0, '张三');
    S.setRaw(0, 2, '张');
    S.selectCell(0, 2);
    expect(S.flashFill()).toBe(false);
    expect(S.ui.toast).toBe('目标列左侧需要有源数据列');
  });

  it('各类拒绝：多列选区、首列、左侧无源列、无示例、无空白、行数过多', async () => {
    const S = await setup();
    S.setRaw(0, 0, '张三');
    S.setRaw(0, 1, '张');
    selRange(S, 0, 0, 0, 1);
    expect(S.flashFill()).toBe(false);
    expect(S.ui.toast).toBe('请选择目标列中的单元格（示例写在目标列）');

    S.selectCell(0, 0);
    expect(S.flashFill()).toBe(false);
    expect(S.ui.toast).toBe('目标列左侧需要有源数据列');

    S.selectCell(0, 1); // 只有 B1 有数据，左侧 A 列在选区行为空？A1 有数据 → 通过；换成 A 列为空的行
    S.addSheet('左侧为空');
    S.setRaw(0, 1, '张');
    S.selectCell(0, 1);
    expect(S.flashFill()).toBe(false);
    expect(S.ui.toast).toBe('目标列左侧需要有源数据列');

    S.addSheet('无示例');
    S.setRaw(0, 0, '张三');
    S.setRaw(1, 0, '李四');
    S.selectCell(0, 1);
    expect(S.flashFill()).toBe(false);
    expect(S.ui.toast).toBe('请先在目标列输入一个示例，再快速填充');

    S.setRaw(0, 1, '张');
    S.setRaw(1, 1, '李');
    S.selectCell(0, 1);
    expect(S.flashFill()).toBe(false);
    expect(S.ui.toast).toBe('目标列没有需要填充的空白单元格');

    S.addSheet('太多行');
    S.setRaw(0, 0, '张三');
    S.setRaw(0, 1, '张');
    S.ui.anchor.r = 0;
    S.ui.focus.r = 5000;
    S.ui.anchor.c = 1;
    S.ui.focus.c = 1;
    expect(S.flashFill()).toBe(false);
    expect(S.ui.toast).toBe('快速填充的数据行过多（最多 5000 行）');
  });

  it('公式示例被忽略；有跳过时以数据验证跳过提示为准', async () => {
    const S = await setup();
    S.setRaw(0, 0, '张三');
    S.setRaw(1, 0, '李四');
    S.setRaw(2, 0, '王五');
    S.setRaw(0, 1, '=A1');
    S.selectCell(0, 1);
    expect(S.flashFill()).toBe(false);
    expect(S.ui.toast).toBe('请先在目标列输入一个示例，再快速填充');

    S.addSheet('跳过');
    S.setRaw(0, 0, '张三');
    S.setRaw(1, 0, '李四');
    S.setRaw(2, 0, '王五');
    S.setRaw(0, 1, '张');
    S.saveValidation({ r1: 1, c1: 1, r2: 1, c2: 1, type: 'whole', op: 'between', v1: 1, v2: 10, style: 'stop' });
    S.selectCell(0, 1);
    expect(S.flashFill()).toBe(true);
    expect(hasCell(S, 1, 1)).toBe(false);
    expect(rawAt(S, 2, 1)).toBe('王');
    expect(S.ui.toast).toBe('已跳过 1 个不符合数据验证的单元格');

    // 所有空白格都被跳过：提示跳过，返回 false
    S.addSheet('全跳过');
    S.setRaw(0, 0, '张三');
    S.setRaw(1, 0, '李四');
    S.setRaw(0, 1, '张');
    S.saveValidation({ r1: 1, c1: 1, r2: 1, c2: 1, type: 'whole', op: 'between', v1: 1, v2: 10, style: 'stop' });
    S.selectCell(0, 1);
    expect(S.flashFill()).toBe(false);
    expect(S.ui.toast).toBe('已跳过 1 个不符合数据验证的单元格');
    expect(hasCell(S, 1, 1)).toBe(false);
  });
});

describe('插入 / 删除单元格（store）', () => {
  it('insertCells：右移 / 下移，选区空出，行列外不受影响；一步撤销', async () => {
    const S = await setup();
    S.setRaw(0, 0, 'x');
    S.setRaw(0, 1, 'y');
    S.setRaw(0, 2, 'z');
    S.setRaw(1, 0, 'k');
    S.selectCell(0, 0);
    S.ui.anchor.r = 0;
    S.ui.anchor.c = 0;
    S.ui.focus.r = 0;
    S.ui.focus.c = 0;
    expect(S.insertCells('right')).toBe(true);
    expect(hasCell(S, 0, 0)).toBe(false);
    expect([rawAt(S, 0, 1), rawAt(S, 0, 2), rawAt(S, 0, 3), rawAt(S, 1, 0)]).toEqual(['x', 'y', 'z', 'k']);
    expect(hasCell(S, 0, 4)).toBe(false);
    expect([S.ui.anchor, S.ui.focus]).toEqual([{ r: 0, c: 0 }, { r: 0, c: 0 }]);
    S.undo();
    expect([rawAt(S, 0, 0), rawAt(S, 0, 1), rawAt(S, 0, 2)]).toEqual(['x', 'y', 'z']);

    S.addSheet('下移');
    S.setRaw(0, 0, 'a');
    S.setRaw(1, 0, 'b');
    S.setRaw(0, 1, 'c');
    S.selectCell(0, 0);
    expect(S.insertCells('down')).toBe(true);
    expect(hasCell(S, 0, 0)).toBe(false);
    expect([rawAt(S, 1, 0), rawAt(S, 2, 0), rawAt(S, 0, 1)]).toEqual(['a', 'b', 'c']);
    S.undo();
    expect([rawAt(S, 0, 0), rawAt(S, 1, 0)]).toEqual(['a', 'b']);
  });

  it('deleteCells：左移 / 上移，被删范围清掉；公式不重写；一步撤销', async () => {
    const S = await setup();
    S.setRaw(0, 0, 'x');
    S.setRaw(0, 1, 'y');
    S.setRaw(0, 2, 'z');
    S.setRaw(1, 0, 'k');
    S.selectCell(0, 0);
    expect(S.deleteCells('left')).toBe(true);
    expect([rawAt(S, 0, 0), rawAt(S, 0, 1)]).toEqual(['y', 'z']);
    expect(hasCell(S, 0, 2)).toBe(false);
    expect(rawAt(S, 1, 0)).toBe('k');
    S.undo();
    expect([rawAt(S, 0, 0), rawAt(S, 0, 1), rawAt(S, 0, 2)]).toEqual(['x', 'y', 'z']);

    S.addSheet('上移');
    S.setRaw(0, 0, 'a');
    S.setRaw(1, 0, 'b');
    S.setRaw(2, 0, 'c');
    S.setRaw(0, 1, 'd');
    S.selectCell(0, 0);
    expect(S.deleteCells('up')).toBe(true);
    expect([rawAt(S, 0, 0), rawAt(S, 1, 0)]).toEqual(['b', 'c']);
    expect(hasCell(S, 2, 0)).toBe(false);
    expect(rawAt(S, 0, 1)).toBe('d');
    S.undo();
    expect([rawAt(S, 0, 0), rawAt(S, 1, 0), rawAt(S, 2, 0)]).toEqual(['a', 'b', 'c']);

    // 公式不重写：搬移后公式文本保持不变
    S.addSheet('公式');
    S.setRaw(0, 0, '=B1+1');
    S.setRaw(0, 1, '2');
    S.selectCell(0, 0);
    expect(S.insertCells('right')).toBe(true);
    expect(rawAt(S, 0, 1)).toBe('=B1+1');
    expect(rawAt(S, 0, 2)).toBe('2');
  });

  it('空区域与非法方向：空操作返回 true 不报错，非法方向返回 false', async () => {
    const S = await setup();
    S.selectCell(5, 5);
    expect(S.insertCells('left')).toBe(false);
    expect(S.deleteCells('right')).toBe(false);
    expect(S.deleteCells('down')).toBe(false);
    expect(S.insertCells('up')).toBe(false);
    expect(S.ui.toast).toBe('');
    expect(S.insertCells('right')).toBe(true);
    expect(S.deleteCells('left')).toBe(true);
    expect(S.ui.toast).toBe('');
    expect(hasCell(S, 5, 5)).toBe(false);
  });

  it('插入：越界时拒绝并提示，右侧 / 底部清理对应文案', async () => {
    const S = await setup();
    S.setRaw(0, 51, 'z');
    S.selectCell(0, 0);
    expect(S.insertCells('right')).toBe(false);
    expect(S.ui.toast).toBe('向右移动会超出表格范围（最多 52 列），请先清理右侧数据');
    expect(rawAt(S, 0, 51)).toBe('z');

    S.selectCell(0, 0);
    S.ui.focus.r = 0;
    S.ui.focus.c = 0;
    S.addSheet('底部');
    S.setRaw(1999, 0, 'z');
    S.selectCell(0, 0);
    expect(S.insertCells('down')).toBe(false);
    expect(S.ui.toast).toBe('向下移动会超出表格范围（最多 2000 行），请先清理底部数据');
    expect(rawAt(S, 1999, 0)).toBe('z');
  });

  it('选区所在行 / 列带碰到合并区时拒绝插入与删除（含不直接重叠的合并区）', async () => {
    const S = await setup();
    S.mergeCells(1, 2, 2, 2); // C2:C3
    S.setRaw(1, 0, 'x');
    S.selectCell(1, 0); // A2：与合并区不同列，但同一行带
    expect(S.insertCells('right')).toBe(false);
    expect(S.ui.toast).toBe('选区所在的行或列包含合并单元格，无法插入单元格');
    expect(S.deleteCells('left')).toBe(false);
    expect(S.ui.toast).toBe('选区所在的行或列包含合并单元格，无法删除单元格');

    // 相邻行不碰合并区 → 允许；但单元格级下移会带上合并区之外的列？A4 行 3 的右移只影响第 4 行
    S.selectCell(3, 0);
    expect(S.insertCells('right')).toBe(true);

    // 合并区在选区所在列带内：列 C 的合并区 C2:C3，选区 C5 下移会被拒绝
    S.selectCell(4, 2);
    expect(S.insertCells('down')).toBe(false);
    expect(S.ui.toast).toBe('选区所在的行或列包含合并单元格，无法插入单元格');
    expect(S.deleteCells('up')).toBe(false);

    // 选区自身包含合并区
    S.selectCell(1, 2);
    S.ui.focus.r = 2;
    expect(S.insertCells('right')).toBe(false);
    expect(S.insertCells('down')).toBe(false);
  });
});

describe('序列（store）', () => {
  it('按列等差序列：步长 / 终止值 / 两个初始值 / 等比 / 自动填充，一步撤销', async () => {
    const S = await setup();
    S.setRaw(0, 0, '1');
    selRange(S, 0, 0, 9, 0);
    expect(S.applySeries({ seriesIn: 'cols', type: 'linear', step: '3', stop: '20' })).toBe(true);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map((r) => rawAt(S, r, 0))).toEqual([
      '1', '4', '7', '10', '13', '16', '19', '', '',
    ]);
    expect(S.ui.toast).toBe('');
    S.undo();
    expect(rawAt(S, 0, 0)).toBe('1');
    expect(hasCell(S, 1, 0)).toBe(false);

    S.addSheet('两个初始值');
    S.setRaw(0, 0, '1');
    S.setRaw(1, 0, '3');
    selRange(S, 0, 0, 5, 0);
    expect(S.applySeries({ type: 'linear', step: '2' })).toBe(true);
    expect([rawAt(S, 2, 0), rawAt(S, 3, 0), rawAt(S, 4, 0), rawAt(S, 5, 0)]).toEqual(['5', '7', '9', '11']);

    S.addSheet('浮点');
    S.setRaw(0, 0, '0.1');
    S.setRaw(1, 0, '0.2');
    selRange(S, 0, 0, 4, 0);
    expect(S.applySeries({ type: 'linear', step: '0.1' })).toBe(true);
    expect([rawAt(S, 2, 0), rawAt(S, 3, 0), rawAt(S, 4, 0)]).toEqual(['0.3', '0.4', '0.5']);

    S.addSheet('等比');
    S.setRaw(0, 0, '1');
    selRange(S, 0, 0, 4, 0);
    expect(S.applySeries({ type: 'growth', step: '3' })).toBe(true);
    expect([1, 2, 3, 4].map((r) => rawAt(S, r, 0))).toEqual(['3', '9', '27', '81']);

    S.addSheet('自动');
    S.setRaw(0, 0, '2');
    S.setRaw(1, 0, '5');
    selRange(S, 0, 0, 4, 0);
    expect(S.applySeries({ type: 'auto', step: '99' })).toBe(true);
    expect([rawAt(S, 2, 0), rawAt(S, 3, 0), rawAt(S, 4, 0)]).toEqual(['8', '11', '14']);
  });

  it('按行填充：每行左侧连续数值作为初始值，向右填入同一行', async () => {
    const S = await setup();
    S.setRaw(0, 0, '1');
    S.setRaw(0, 1, '2');
    S.setRaw(1, 0, '10');
    selRange(S, 0, 0, 1, 5);
    expect(S.applySeries({ seriesIn: 'rows', type: 'linear', step: '2' })).toBe(true);
    expect([2, 3, 4, 5].map((c) => rawAt(S, 0, c))).toEqual(['4', '6', '8', '10']);
    expect([1, 2, 3, 4, 5].map((c) => rawAt(S, 1, c))).toEqual(['12', '14', '16', '18', '20']);
    S.undo();
    expect(hasCell(S, 0, 2)).toBe(false);
    expect(hasCell(S, 1, 1)).toBe(false);
  });

  it('日期序列：月（月末夹取）/ 工作日 / 终止值，新值沿用最后初始值样式', async () => {
    const S = await setup();
    const dec30 = serial(2026, 12, 30);
    const mar31 = serial(2027, 3, 31);
    S.setRaw(0, 0, String(dec30));
    S.setStyle(0, 0, { fmt: 'yyyy-mm-dd' });
    S.setStyle(0, 0, { bold: true });
    selRange(S, 0, 0, 4, 0);
    expect(S.applySeries({ type: 'date', step: '1', dateUnit: 'month', stop: String(mar31) })).toBe(true);
    expect([1, 2, 3, 4].map((r) => rawAt(S, r, 0))).toEqual([
      String(serial(2027, 1, 30)), String(serial(2027, 2, 28)), String(serial(2027, 3, 28)), '',
    ]);
    expect(S.state.cells.A2.style).toMatchObject({ fmt: 'yyyy-mm-dd', bold: true });
    S.undo();
    expect(hasCell(S, 1, 0)).toBe(false);

    S.addSheet('工作日');
    S.setRaw(0, 0, '44925'); // 2022-12-30 周五
    S.setStyle(0, 0, { fmt: 'yyyy-mm-dd' });
    selRange(S, 0, 0, 2, 0);
    expect(S.applySeries({ type: 'date', step: '1', dateUnit: 'weekday', stop: '44929' })).toBe(true);
    expect([rawAt(S, 1, 0), rawAt(S, 2, 0)]).toEqual(['44928', '44929']);
  });

  it('拒绝：单格、起始处无初始值、配置报错、终止值方向相反；重复应用同样内容返回 true 但不新增撤销', async () => {
    const S = await setup();
    S.setRaw(0, 0, '1');
    S.selectCell(0, 0);
    expect(S.applySeries({})).toBe(false);
    expect(S.ui.toast).toBe('请先选中要填充的序列区域（至少两个单元格）');

    S.addSheet('无初始值');
    selRange(S, 0, 0, 3, 0);
    expect(S.applySeries({})).toBe(false);
    expect(S.ui.toast).toBe('请在选区起始处填写数值');

    S.addSheet('非数值起始');
    S.setRaw(0, 0, 'abc');
    S.setRaw(1, 0, '1');
    selRange(S, 0, 0, 3, 0);
    expect(S.applySeries({})).toBe(false);
    expect(S.ui.toast).toBe('请在选区起始处填写数值');

    S.addSheet('配置');
    S.setRaw(0, 0, '1');
    selRange(S, 0, 0, 3, 0);
    expect(S.applySeries({ step: 'abc' })).toBe(false);
    expect(S.ui.toast).toBe('步长值必须是数值');
    expect(S.applySeries({ type: 'growth', step: '0' })).toBe(false);
    expect(S.ui.toast).toBe('等比序列的步长不能为 0');
    expect(S.applySeries({ type: 'date', step: '1.5' })).toBe(false);
    expect(S.ui.toast).toBe('日期序列的步长必须是非零整数');
    expect(S.applySeries({ stop: 'x' })).toBe(false);
    expect(S.ui.toast).toBe('终止值必须是数值');

    S.addSheet('反方向');
    S.setRaw(0, 0, '10');
    selRange(S, 0, 0, 3, 0);
    expect(S.applySeries({ step: '3', stop: '12' })).toBe(false);
    expect(S.ui.toast).toBe('序列没有可填充的值（请检查步长、终止值或初始值）');
    expect(rawAt(S, 0, 0)).toBe('10');
    expect(hasCell(S, 1, 0)).toBe(false);

    S.addSheet('无变化');
    S.setRaw(0, 0, '1');
    selRange(S, 0, 0, 2, 0);
    expect(S.applySeries({ step: '1' })).toBe(true);
    expect([rawAt(S, 1, 0), rawAt(S, 2, 0)]).toEqual(['2', '3']);
    // 再应用一次：选区起始处全都是数值（无空白可填），提示没有可填的值，也不再压入撤销
    expect(S.applySeries({ step: '1' })).toBe(false);
    expect(S.ui.toast).toBe('序列没有可填充的值（请检查步长、终止值或初始值）');
    S.undo();
    expect(hasCell(S, 1, 0)).toBe(false);
    expect(hasCell(S, 2, 0)).toBe(false);
  });

  it('数据验证停止样式不合规的格跳过并提示；全部被跳过时返回 false', async () => {
    const S = await setup();
    S.setRaw(0, 0, '1');
    S.saveValidation({ r1: 2, c1: 0, r2: 2, c2: 0, type: 'whole', op: 'between', v1: 1, v2: 5, style: 'stop' });
    selRange(S, 0, 0, 2, 0);
    expect(S.applySeries({ type: 'linear', step: '3' })).toBe(true);
    expect(rawAt(S, 1, 0)).toBe('4');
    expect(hasCell(S, 2, 0)).toBe(false);
    expect(S.ui.toast).toBe('已跳过 1 个不符合数据验证的单元格');

    S.addSheet('全跳过');
    S.setRaw(0, 0, '1');
    S.saveValidation({ r1: 1, c1: 0, r2: 1, c2: 0, type: 'whole', op: 'between', v1: 1, v2: 5, style: 'stop' });
    selRange(S, 0, 0, 1, 0);
    expect(S.applySeries({ type: 'linear', step: '10' })).toBe(false);
    expect(S.ui.toast).toBe('已跳过 1 个不符合数据验证的单元格');
    expect(hasCell(S, 1, 0)).toBe(false);
  });
});

describe('数据整理对话框开关（store）', () => {
  it('删除重复项 / 分列 / 序列 / 插入删除单元格：打开前提交编辑，关闭返回是否变化', async () => {
    const S = await setup();
    expect(S.closeRemoveDuplicatesDialog()).toBe(false);
    expect(S.closeTextToColumnsDialog()).toBe(false);
    expect(S.closeSeriesDialog()).toBe(false);
    expect(S.closeCellsDialog()).toBe(false);

    S.startEditing(1, 0, '7', true);
    expect(S.openRemoveDuplicatesDialog()).toBe(true);
    expect(S.ui.dupDialog).toBe(true);
    expect(S.ui.editing).toBeNull();
    expect(rawAt(S, 1, 0)).toBe('7');
    expect(S.closeRemoveDuplicatesDialog()).toBe(true);
    expect(S.ui.dupDialog).toBe(false);

    S.startEditing(2, 0, '9', true);
    expect(S.openTextToColumnsDialog()).toBe(true);
    expect(S.ui.t2cDialog).toBe(true);
    expect(S.ui.editing).toBeNull();
    expect(rawAt(S, 2, 0)).toBe('9');
    expect(S.closeTextToColumnsDialog()).toBe(true);
    expect(S.ui.t2cDialog).toBe(false);

    expect(S.openSeriesDialog()).toBe(true);
    expect(S.ui.seriesDialog).toBe(true);
    expect(S.closeSeriesDialog()).toBe(true);
    expect(S.ui.seriesDialog).toBe(false);

    expect(S.openCellsDialog('bogus')).toBe(false);
    expect(S.ui.cellsDialog).toBe('');
    expect(S.openCellsDialog()).toBe(true);
    expect(S.ui.cellsDialog).toBe('insert');
    expect(S.closeCellsDialog()).toBe(true);
    expect(S.ui.cellsDialog).toBe('');
    expect(S.openCellsDialog('delete')).toBe(true);
    expect(S.ui.cellsDialog).toBe('delete');
    expect(S.closeCellsDialog()).toBe(true);

    // resetTransient（如重置工作簿）会关掉这四个对话框标志
    S.openSeriesDialog();
    S.resetTransient();
    expect(S.ui.dupDialog || S.ui.t2cDialog || S.ui.seriesDialog || S.ui.cellsDialog).toBeFalsy();
  });
});
