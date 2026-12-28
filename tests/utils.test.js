import { describe, it, expect } from 'vitest';
import {
  colName,
  colIndex,
  keyOf,
  parseKey,
  clamp,
  formatNumber,
  numberToText,
  displayOf,
  parseDelimited,
  toTSV,
} from '../src/core/utils.js';

describe('单元格地址', () => {
  it('列号与列名互转', () => {
    expect(colName(0)).toBe('A');
    expect(colName(25)).toBe('Z');
    expect(colName(26)).toBe('AA');
    expect(colName(51)).toBe('AZ');
    expect(colName(52)).toBe('BA');
    expect(colName(701)).toBe('ZZ');
    expect(colName(702)).toBe('AAA');
    expect(colIndex('A')).toBe(0);
    expect(colIndex('Z')).toBe(25);
    expect(colIndex('AA')).toBe(26);
    expect(colIndex('AZ')).toBe(51);
    expect(colIndex('BA')).toBe(52);
    expect(colIndex('aaa')).toBe(702);
  });

  it('0 到 200 列来回转换一致', () => {
    for (let c = 0; c < 200; c++) expect(colIndex(colName(c))).toBe(c);
  });

  it('keyOf 与 parseKey', () => {
    expect(keyOf(0, 0)).toBe('A1');
    expect(keyOf(1499, 0)).toBe('A1500');
    expect(keyOf(9, 27)).toBe('AB10');
    expect(parseKey('B2')).toEqual({ r: 1, c: 1 });
    expect(parseKey('AB10')).toEqual({ r: 9, c: 27 });
    expect(parseKey('b2')).toBeNull();
    expect(parseKey('A0x')).toBeNull();
    expect(parseKey('')).toBeNull();
  });

  it('clamp', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0, 10)).toBe(10);
  });
});

describe('数字格式', () => {
  it('常规格式去掉浮点噪声', () => {
    expect(formatNumber(0.1 + 0.2, 'general')).toBe('0.3');
    expect(formatNumber(1234567.891, 'general')).toBe('1234567.891');
    expect(formatNumber(-70, 'general')).toBe('-70');
    expect(formatNumber(1 / 3, 'general')).toBe('0.333333333333');
  });

  it('数值 / 整数 / 百分比 / 货币', () => {
    expect(formatNumber(1234.5, 'number')).toBe('1,234.50');
    expect(formatNumber(1234.6, 'integer')).toBe('1,235');
    expect(formatNumber(0.1234, 'percent')).toBe('12.34%');
    expect(formatNumber(0.5, 'percent')).toBe('50%');
    expect(formatNumber(1234, 'currency')).toBe('¥1,234.00');
    expect(formatNumber(-70, 'currency')).toBe('-¥70.00');
  });

  it('非法数字显示 #NUM!', () => {
    expect(formatNumber(NaN, 'general')).toBe('#NUM!');
    expect(formatNumber(Infinity, 'number')).toBe('#NUM!');
  });

  it('numberToText', () => {
    expect(numberToText(0.1 + 0.2)).toBe('0.3');
    expect(numberToText(3200)).toBe('3200');
  });
});

describe('displayOf：计算结果 → 显示文本与类型', () => {
  it('空值与空单元格', () => {
    expect(displayOf(undefined)).toEqual({ text: '', kind: 'empty' });
    expect(displayOf({ value: null })).toEqual({ text: '', kind: 'empty' });
    expect(displayOf({ value: '' })).toEqual({ text: '', kind: 'empty' });
  });

  it('错误、数字、布尔、文本', () => {
    expect(displayOf({ error: '#N/A' })).toEqual({ text: '#N/A', kind: 'error' });
    expect(displayOf({ value: 1234.5 }, 'number')).toEqual({ text: '1,234.50', kind: 'number' });
    expect(displayOf({ value: 3200 })).toEqual({ text: '3200', kind: 'number' });
    expect(displayOf({ value: true })).toEqual({ text: 'TRUE', kind: 'bool' });
    expect(displayOf({ value: false })).toEqual({ text: 'FALSE', kind: 'bool' });
    expect(displayOf({ value: '房租' })).toEqual({ text: '房租', kind: 'text' });
  });
});

describe('TSV 解析与生成', () => {
  it('普通多行多列', () => {
    expect(parseDelimited('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('忽略末尾空行与 CRLF', () => {
    expect(parseDelimited('a\tb\r\n1\t2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('引号包裹的制表符、换行与转义引号', () => {
    expect(parseDelimited('"hello\tworld"\t"a\nb"\n"say ""hi"""\t2')).toEqual([
      ['hello\tworld', 'a\nb'],
      ['say "hi"', '2'],
    ]);
  });

  it('单个值与空文本', () => {
    expect(parseDelimited('42')).toEqual([['42']]);
    expect(parseDelimited('')).toEqual([]);
  });

  it('toTSV 给特殊字符加引号', () => {
    expect(toTSV([['a', 'b\tc'], ['d\ne', 'say "hi"'], ['plain', '1']])).toBe('a\t"b\tc"\n"d\ne"\t"say ""hi"""\nplain\t1');
  });

  it('toTSV 与 parseDelimited 互为逆运算', () => {
    const matrix = [
      ['房租', '3,200.00', 'x\ty'],
      ['含"引号"', '第一行\n第二行', ''],
    ];
    expect(parseDelimited(toTSV(matrix))).toEqual(matrix);
  });
});
