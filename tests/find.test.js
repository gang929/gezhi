// 查找与替换：纯函数（src/core/find.js）与 store（src/stores/workbook.js）单元测试。
// 依据：docs/iterations/find-replace/01-requirements.md（R1–R11 与 4.1 口径）与 02-design.md 第 3–11 节。
// node 环境：store 测试沿用 workbook.test.js 的方式——内存 localStorage 垫片 + vi.resetModules() 重载干净 store。
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  isSearchable,
  countOccurrences,
  replaceOccurrences,
  scanCells,
  stepIndex,
} from '../src/core/find.js';
import { parseKey } from '../src/core/utils.js';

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

afterEach(() => {
  delete globalThis.localStorage;
});

// 在干净的新工作表上布置数据，然后清空撤销栈 / 选区 / 查找状态，得到可计数的起点。
async function freshSheet(cells = {}) {
  const { S, storage } = await loadStore();
  S.addSheet('测试表');
  for (const [addr, spec] of Object.entries(cells)) {
    const { r, c } = parseKey(addr);
    const value = typeof spec === 'string' ? spec : spec.raw;
    S.setRaw(r, c, value);
    if (typeof spec === 'object' && spec.style) {
      if (S.state.cells[addr]) S.state.cells[addr].style = spec.style;
      else S.state.cells[addr] = { raw: '', style: spec.style }; // 仅样式格
    }
  }
  S.resetTransient();
  return { S, storage };
}

// 把撤销栈全部倒空后返回步数（用于断言“恰好一步撤销”）
function undoAll(S) {
  let n = 0;
  while (S.undo() && n < 50) n++;
  return n;
}

// =====================================================================
// 一、纯函数
// =====================================================================
describe('find.js 纯函数：isSearchable', () => {
  it('只有 raw 为非空字符串且首字符不是 = 的单元格可查找', () => {
    expect(isSearchable({ raw: '预算' })).toBe(true);
    expect(isSearchable({ raw: '  ' })).toBe(true); // 空白原文也是用户的直接录入
    expect(isSearchable({ raw: ' =1+1' })).toBe(true); // 首字符是空格，不是公式
    expect(isSearchable({ raw: '=1+1' })).toBe(false);
    expect(isSearchable({ raw: '=#REF!' })).toBe(false);
    expect(isSearchable({ raw: '' })).toBe(false);
    expect(isSearchable({ raw: '', style: { bold: true } })).toBe(false); // 仅样式格
    expect(isSearchable({ raw: 123 })).toBe(false); // raw 不是字符串
    expect(isSearchable({ style: { italic: true } })).toBe(false);
    expect(isSearchable(null)).toBe(false);
    expect(isSearchable(undefined)).toBe(false);
  });
});

describe('find.js 纯函数：countOccurrences 的匹配口径', () => {
  it('空查询一律 0；公式格、空串、仅样式格一律 0', () => {
    expect(countOccurrences('预算', '')).toBe(0);
    expect(countOccurrences('预算', '', {})).toBe(0);
    expect(countOccurrences('=预算', '预算')).toBe(0); // 公式源码不查
    expect(countOccurrences('=""&"预算"', '预算')).toBe(0);
    expect(countOccurrences('', '预算')).toBe(0);
    expect(countOccurrences('预算', '预算', { wholeCell: true })).toBe(1);
  });

  it('默认忽略大小写，区分大小写后按原字符比较', () => {
    expect(countOccurrences('Alpha', 'alpha')).toBe(1);
    expect(countOccurrences('ALPHA', 'alpha')).toBe(1);
    expect(countOccurrences('alpha', 'ALPHA')).toBe(1);
    expect(countOccurrences('Alpha', 'alpha', { caseSensitive: true })).toBe(0);
    expect(countOccurrences('alpha', 'alpha', { caseSensitive: true })).toBe(1);
    expect(countOccurrences('AAAA', 'aa')).toBe(2);
    expect(countOccurrences('AAaa', 'aa', { caseSensitive: true })).toBe(1);
  });

  it('按从左到右、不重叠计数：aaa 中找 aa 是 1 处', () => {
    expect(countOccurrences('aaa', 'aa')).toBe(1);
    expect(countOccurrences('aaaa', 'aa')).toBe(2);
    expect(countOccurrences('aaaaa', 'aa')).toBe(2);
    expect(countOccurrences('abababa', 'aba')).toBe(2); // 位置 0、4
    expect(countOccurrences('预算预算', '预算预算')).toBe(1);
    expect(countOccurrences('预算预算', '预算')).toBe(2);
  });

  it('整格匹配：只认整串相等，大小写依选项', () => {
    expect(countOccurrences('预算', '预算', { wholeCell: true })).toBe(1);
    expect(countOccurrences('预算表', '预算', { wholeCell: true })).toBe(0);
    expect(countOccurrences(' 预算', '预算', { wholeCell: true })).toBe(0);
    expect(countOccurrences('预算 ', '预算', { wholeCell: true })).toBe(0);
    expect(countOccurrences('ALPHA', 'alpha', { wholeCell: true })).toBe(1);
    expect(countOccurrences('ALPHA', 'alpha', { wholeCell: true, caseSensitive: true })).toBe(0);
    expect(countOccurrences('aaa', 'aa', { wholeCell: true })).toBe(0);
    expect(countOccurrences('预算', '预算', { wholeCell: true })).toBe(1); // 整格命中固定算 1 处
  });

  it('通配符与正则元字符全部按字面量处理', () => {
    expect(countOccurrences('a*b', 'a*')).toBe(1);
    expect(countOccurrences('axb', 'a*b')).toBe(0); // * 不是通配
    expect(countOccurrences('aaab', 'a*b')).toBe(0);
    expect(countOccurrences('a?b', 'a?')).toBe(1);
    expect(countOccurrences('axb', 'a?b')).toBe(0); // ? 不是单字符通配
    expect(countOccurrences('a~b', '~?')).toBe(0);
    expect(countOccurrences('~?x', '~?')).toBe(1);
    expect(countOccurrences('~*~', '~*')).toBe(1);
    expect(countOccurrences('axb', 'a.b')).toBe(0); // . 不是任意字符
    expect(countOccurrences('a.b.c', 'a.b')).toBe(1);
    expect(countOccurrences('a.b', 'a.b')).toBe(1);
    expect(countOccurrences('[x]', '[x]')).toBe(1);
    expect(countOccurrences('x', '[x]')).toBe(0); // 字符类不生效
    expect(countOccurrences('(a)', '(a)')).toBe(1);
    expect(countOccurrences('a', '(a)')).toBe(0);
    expect(countOccurrences('a+b', 'a+b')).toBe(1);
    expect(countOccurrences('a\\b', 'a\\b')).toBe(1);
    expect(countOccurrences('$1 $&', '$&')).toBe(1);
    expect(countOccurrences('^a$', '^a$')).toBe(1);
    expect(countOccurrences('a|b', 'a|b')).toBe(1);
    expect(countOccurrences('a', 'a|b')).toBe(0);
  });

  it('查询词与原文都不 trim、不归一化：前后空格、连续空格、全半角都按字面量', () => {
    expect(countOccurrences('本月预算', ' 预算')).toBe(0);
    expect(countOccurrences('本月  预算', ' 预算')).toBe(1); // 原文里带空格
    expect(countOccurrences(' 预算', '预算')).toBe(1); // 查询词不加空格也能命中中间
    expect(countOccurrences('预算 ', '预算 ')).toBe(1);
    expect(countOccurrences('预算', '预算 ')).toBe(0);
    expect(countOccurrences('a  b', 'a b')).toBe(0);
    expect(countOccurrences('a  b', 'a  b')).toBe(1); // 两个连续空格可以查找
    expect(countOccurrences('a  b', '  ')).toBe(1);
    expect(countOccurrences(' ', ' ')).toBe(1);
    expect(countOccurrences(' 100 ', '100')).toBe(1);
    expect(countOccurrences(' 100 ', '100', { wholeCell: true })).toBe(0);
    expect(countOccurrences(' 100 ', ' 100 ', { wholeCell: true })).toBe(1);
    expect(countOccurrences('ＡＢＣ', 'ABC')).toBe(0); // 不做全半角归一化
    expect(countOccurrences('ＡＢＣ', 'ＡＢＣ')).toBe(1);
    expect(countOccurrences('¥5,828.00', '5828')).toBe(0); // 不还原数字格式
  });

  it('忽略大小写时处理折叠后长度变化的字符（İ）不会切错原文', () => {
    // 'İ'.toLowerCase() 是 'i' + 组合点（2 个 UTF-16 单元），比原文长
    expect(countOccurrences('İX', 'x')).toBe(1);
    const out = replaceOccurrences('İX', 'x', 'y');
    expect(out).toEqual({ raw: 'İy', count: 1, changed: true }); // 原文的 İ 保持不动
  });
});

describe('find.js 纯函数：replaceOccurrences', () => {
  it('默认忽略大小写，但未匹配部分保留原文大小写', () => {
    expect(replaceOccurrences('Apple apple', 'apple', '梨')).toEqual({ raw: '梨 梨', count: 2, changed: true });
    expect(replaceOccurrences('Apple apple', 'apple', '梨', { caseSensitive: true })).toEqual({
      raw: 'Apple 梨',
      count: 1,
      changed: true,
    });
    expect(replaceOccurrences('ALPHA alpha', 'alpha', 'X')).toEqual({ raw: 'X X', count: 2, changed: true });
    expect(replaceOccurrences('ALPHA alpha', 'alpha', 'X', { caseSensitive: true })).toEqual({
      raw: 'ALPHA X',
      count: 1,
      changed: true,
    });
  });

  it('整格匹配替换整格；整格替换为空得到空串', () => {
    expect(replaceOccurrences('Apple', 'apple', '梨', { wholeCell: true })).toEqual({ raw: '梨', count: 1, changed: true });
    expect(replaceOccurrences('Apple pie', 'apple', '梨', { wholeCell: true })).toEqual({
      raw: 'Apple pie',
      count: 0,
      changed: false,
    });
    expect(replaceOccurrences('预算', '预算', '', { wholeCell: true })).toEqual({ raw: '', count: 1, changed: true });
    expect(replaceOccurrences('预算', '预算', '')).toEqual({ raw: '', count: 1, changed: true });
  });

  it('不重叠、一次完成、不递归：a→aa 只替换开始时的匹配', () => {
    expect(replaceOccurrences('a', 'a', 'aa')).toEqual({ raw: 'aa', count: 1, changed: true });
    expect(replaceOccurrences('aaa', 'a', 'aa')).toEqual({ raw: 'aaaaaa', count: 3, changed: true });
    expect(replaceOccurrences('aaa', 'aa', 'b')).toEqual({ raw: 'ba', count: 1, changed: true });
    expect(replaceOccurrences('aaaa', 'aa', 'b')).toEqual({ raw: 'bb', count: 2, changed: true });
    expect(replaceOccurrences('aaaaa', 'aa', 'b')).toEqual({ raw: 'bba', count: 2, changed: true });
    // 替换词本身包含查询词时不会把替换词再替换一遍
    expect(replaceOccurrences('x', 'x', 'xx')).toEqual({ raw: 'xx', count: 1, changed: true });
    expect(replaceOccurrences('ab', 'a', 'aa')).toEqual({ raw: 'aab', count: 1, changed: true });
  });

  it('替换词中的 $&、$1、反斜杠、* 等按普通字符原样写入', () => {
    expect(replaceOccurrences('x', 'x', '$&\\1*')).toEqual({ raw: '$&\\1*', count: 1, changed: true });
    expect(replaceOccurrences('a-a', 'a', '$&$1$`$\'')).toEqual({
      raw: '$&$1$`$\'-$&$1$`$\'',
      count: 2,
      changed: true,
    });
    expect(replaceOccurrences('预算', '预算', '$$')).toEqual({ raw: '$$', count: 1, changed: true });
    expect(replaceOccurrences('预算', '预算', '$&')).toEqual({ raw: '$&', count: 1, changed: true });
    expect(replaceOccurrences('a', 'a', '\\n\\\\')).toEqual({ raw: '\\n\\\\', count: 1, changed: true });
    expect(replaceOccurrences('a', 'a', '*?~')).toEqual({ raw: '*?~', count: 1, changed: true });
    expect(replaceOccurrences('x', 'x', '$&\\1*', { wholeCell: true })).toEqual({ raw: '$&\\1*', count: 1, changed: true });
  });

  it('空替换删除命中文字，保留周围空白与其它字符', () => {
    expect(replaceOccurrences(' 预算', '预算', '')).toEqual({ raw: ' ', count: 1, changed: true });
    expect(replaceOccurrences('预算 预算 ', '预算', '')).toEqual({ raw: '  ', count: 2, changed: true });
    expect(replaceOccurrences('预算', '预算', '')).toEqual({ raw: '', count: 1, changed: true });
    expect(replaceOccurrences('本月预算表', '预算', '')).toEqual({ raw: '本月表', count: 1, changed: true });
  });

  it('替换结果与原文字面相同：count 仍计处数，但 changed 为 false', () => {
    expect(replaceOccurrences('a', 'a', 'a')).toEqual({ raw: 'a', count: 1, changed: false });
    expect(replaceOccurrences('预算预算', '预算', '预算')).toEqual({ raw: '预算预算', count: 2, changed: false });
    expect(replaceOccurrences('Apple', 'apple', 'Apple', { wholeCell: true })).toEqual({
      raw: 'Apple',
      count: 1,
      changed: false,
    });
    // 大小写不同则确实变化
    expect(replaceOccurrences('apple', 'apple', 'Apple', { wholeCell: true })).toEqual({
      raw: 'Apple',
      count: 1,
      changed: true,
    });
  });

  it('守卫：空查询、公式格、空串原样返回', () => {
    expect(replaceOccurrences('预算', '', 'X')).toEqual({ raw: '预算', count: 0, changed: false });
    expect(replaceOccurrences('=预算', '预算', 'X')).toEqual({ raw: '=预算', count: 0, changed: false });
    expect(replaceOccurrences('', '', 'X')).toEqual({ raw: '', count: 0, changed: false });
    // 把替换词设成公式也不会改写公式格
    expect(replaceOccurrences('=SUM(1)', 'SUM', '=1+1')).toEqual({ raw: '=SUM(1)', count: 0, changed: false });
  });
});

describe('find.js 纯函数：scanCells', () => {
  it('按行优先、列号数值排序（B1 在 AZ1 前，AZ1 在 A2 前），并带每格出现次数', () => {
    const cells = {
      AZ1: { raw: '预算 AZ' },
      A2: { raw: '预算 A2' },
      B1: { raw: '预算 B1' },
      AA10: { raw: '预算 AA10' },
      C3: { raw: '预算预算 C3' },
    };
    const hits = scanCells(cells, '预算');
    expect(hits.map((h) => h.key)).toEqual(['B1', 'AZ1', 'A2', 'C3', 'AA10']);
    expect(hits.map((h) => [h.r, h.c])).toEqual([
      [0, 1],
      [0, 51],
      [1, 0],
      [2, 2],
      [9, 26],
    ]);
    expect(hits.find((h) => h.key === 'C3').count).toBe(2);
    expect(hits.find((h) => h.key === 'B1').count).toBe(1);
  });

  it('排除公式格、空串、仅样式格与不匹配格；只扫描当前传入的 cells', () => {
    const cells = {
      A1: { raw: '预算' },
      A2: { raw: '="预算"' },
      A3: { raw: '=IF(1,"预算","x")' },
      A4: { raw: '' },
      A5: { raw: '', style: { bold: true } },
      A6: { raw: '其他' },
      B1: { raw: '本月预算表' },
    };
    expect(scanCells(cells, '预算').map((h) => h.key)).toEqual(['A1', 'B1']);
    // 公式的计算结果含「预算」也不算命中
    expect(scanCells({ A1: { raw: '=IF(D7<0,"本月超支","本月有结余")' } }, '本月有结余')).toEqual([]);
  });

  it('空查询 / 空表 / 全是公式的表都返回空数组，不抛错', () => {
    expect(scanCells({ A1: { raw: '预算' } }, '')).toEqual([]);
    expect(scanCells({}, '预算')).toEqual([]);
    expect(scanCells(null, '预算')).toEqual([]);
    expect(scanCells({ A1: { raw: '=1' }, B2: { raw: '=A1' } }, '=')).toEqual([]);
  });

  it('整格匹配与区分大小写影响扫描结果', () => {
    const cells = {
      A1: { raw: 'Alpha' },
      A2: { raw: 'alpha' },
      A3: { raw: 'ALPHA' },
      A4: { raw: 'alpha 2' },
    };
    expect(scanCells(cells, 'alpha').map((h) => h.key)).toEqual(['A1', 'A2', 'A3', 'A4']);
    expect(scanCells(cells, 'alpha', { caseSensitive: true }).map((h) => h.key)).toEqual(['A2', 'A4']);
    expect(scanCells(cells, 'alpha', { wholeCell: true }).map((h) => h.key)).toEqual(['A1', 'A2', 'A3']);
    expect(scanCells(cells, 'alpha', { wholeCell: true, caseSensitive: true }).map((h) => h.key)).toEqual(['A2']);
  });
});

describe('find.js 纯函数：stepIndex', () => {
  const hits = [
    { key: 'B1', r: 0, c: 1 },
    { key: 'F2', r: 1, c: 5 },
    { key: 'A3', r: 2, c: 0 },
  ];

  it('空集合返回 -1；没有 anchor 时向后取第一个、向前取最后一个', () => {
    expect(stepIndex([], { anchor: { r: 0, c: 0 } }, 1)).toBe(-1);
    expect(stepIndex(hits, { cursorIndex: -1, anchor: null }, 1)).toBe(0);
    expect(stepIndex(hits, { cursorIndex: -1, anchor: null }, -1)).toBe(2);
  });

  it('未定位时以 anchor 为参考，严格向后 / 向前，首尾循环', () => {
    // anchor A1 (0,0)：B1、F2、A3 都严格在后；上一个循环到最后一个 A3
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 0, c: 0 } }, 1)).toBe(0);
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 0, c: 0 } }, -1)).toBe(2);
    // anchor B1 (0,1) 本身就是命中：下一个取严格在后的 F2，不取自己；上一个循环到 A3
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 0, c: 1 } }, 1)).toBe(1);
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 0, c: 1 } }, -1)).toBe(2);
    // anchor 在 B1 与 F2 之间（D1 = 0,3）
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 0, c: 3 } }, 1)).toBe(1);
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 0, c: 3 } }, -1)).toBe(0);
    // anchor F2 本身：下一个 A3；上一个 B1
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 1, c: 5 } }, 1)).toBe(2);
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 1, c: 5 } }, -1)).toBe(0);
    // anchor 在最后一个之后：下一个回到第一个，上一个取最后一个之前的严格更小项
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 5, c: 0 } }, 1)).toBe(0);
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 5, c: 0 } }, -1)).toBe(2);
    // anchor 在第一个之前（不可能有负坐标，这里用第 0 行第 0 列在前）已覆盖；按行严格比较：B2 在 B1 之后
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 1, c: 0 } }, 1)).toBe(1); // F2
    expect(stepIndex(hits, { cursorIndex: -1, anchor: { r: 1, c: 0 } }, -1)).toBe(0); // B1
  });

  it('已定位时从游标递增 / 递减并首尾循环', () => {
    expect(stepIndex(hits, { cursorIndex: 0, anchor: { r: 0, c: 1 } }, 1)).toBe(1);
    expect(stepIndex(hits, { cursorIndex: 1, anchor: { r: 1, c: 5 } }, 1)).toBe(2);
    expect(stepIndex(hits, { cursorIndex: 2, anchor: { r: 2, c: 0 } }, 1)).toBe(0);
    expect(stepIndex(hits, { cursorIndex: 0, anchor: { r: 0, c: 1 } }, -1)).toBe(2);
    expect(stepIndex(hits, { cursorIndex: 1, anchor: { r: 1, c: 5 } }, -1)).toBe(0);
    expect(stepIndex(hits, { cursorIndex: 2, anchor: { r: 2, c: 0 } }, -1)).toBe(1);
  });

  it('单命中：在 anchor 上两个方向都原地；不在 anchor 上也都选它', () => {
    const one = [{ key: 'B2', r: 1, c: 1 }];
    expect(stepIndex(one, { cursorIndex: -1, anchor: { r: 1, c: 1 } }, 1)).toBe(0);
    expect(stepIndex(one, { cursorIndex: -1, anchor: { r: 1, c: 1 } }, -1)).toBe(0);
    expect(stepIndex(one, { cursorIndex: 0, anchor: { r: 1, c: 1 } }, 1)).toBe(0);
    expect(stepIndex(one, { cursorIndex: 0, anchor: { r: 1, c: 1 } }, -1)).toBe(0);
    expect(stepIndex(one, { cursorIndex: -1, anchor: { r: 0, c: 0 } }, 1)).toBe(0);
    expect(stepIndex(one, { cursorIndex: -1, anchor: { r: 9, c: 9 } }, -1)).toBe(0);
    expect(stepIndex(one, { cursorIndex: 5, anchor: { r: 0, c: 0 } }, 1)).toBe(0); // 越界游标视为无游标
  });
});

// =====================================================================
// 二、store：状态、开关、模式
// =====================================================================
describe('store：find 状态初始值与开关语义', () => {
  it('新会话的 find 初始值：关闭、查找模式、空查询、选项未勾选、状态为空、按钮禁用', async () => {
    const { S } = await loadStore();
    expect(S.find).toMatchObject({
      open: false,
      mode: 'find',
      query: '',
      replacement: '',
      caseSensitive: false,
      wholeCell: false,
      composing: false,
      feedback: null,
      focusRequest: null,
    });
    expect(S.findHits.value).toEqual([]);
    expect(S.findIndex.value).toBe(-1);
    expect(S.findStatus.value).toBe('');
    expect(S.canFind.value).toBe(false);
    expect(S.canReplace.value).toBe(false);
    // 打开时不带游标，也不会把当前活动单元格（A1）当作已定位命中
    S.openFind();
    expect(S.find.unlocated).toBe(true);
    expect(S.findIndex.value).toBe(-1);
    S.setFindQuery('预算');
    expect(S.findStatus.value).toBe('共 2 个单元格');
  });

  it('openFind：默认沿用模式、可强制模式、发出焦点请求、不主动改选区', async () => {
    const { S } = await freshSheet({ A1: '预算', B2: '预算' });
    S.selectCell(4, 3);
    expect(S.openFind()).toBe(true);
    expect(S.find.open).toBe(true);
    expect(S.find.mode).toBe('find');
    expect(S.find.focusRequest).toMatchObject({ target: 'query' });
    expect(S.ui.anchor).toEqual({ r: 4, c: 3 }); // 打开不改选区
    const nonce1 = S.find.focusRequest.nonce;
    expect(S.openFind('replace')).toBe(true);
    expect(S.find.mode).toBe('replace');
    expect(S.find.focusRequest.nonce).toBeGreaterThan(nonce1);
    expect(S.ui.anchor).toEqual({ r: 4, c: 3 });
    // 再次 openFind 不传 mode：沿用 replace
    S.openFind();
    expect(S.find.mode).toBe('replace');
  });

  it('openFind 在编辑中先提交草稿，不丢内容', async () => {
    const { S } = await freshSheet({ A1: '原值' });
    S.startEditing(0, 0, '新草稿', true);
    S.openFind('find');
    expect(S.ui.editing).toBeNull();
    expect(S.state.cells.A1).toEqual({ raw: '新草稿' });
    expect(S.history.canUndo).toBe(true);
  });

  it('closeFind / toggleFind：保留查询词、替换词、选项与模式，清反馈与组词状态；再次打开游标回未定位', async () => {
    const { S } = await freshSheet({ A1: '预算', B2: '预算', C3: '无' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    S.setFindOption('caseSensitive', true);
    S.setFindOption('wholeCell', false);
    S.selectCell(4, 3); // 参考点放到命中之前，下一个定位到 A1
    S.findStep(1);
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(S.findStatus.value).toBe('第 1 / 2 个');
    S.replaceCurrent();
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 }); // 下一命中 B2
    expect(S.findIndex.value).toBe(0); // 当前游标是剩下的 B2

    expect(S.closeFind()).toBe(true);
    expect(S.find.open).toBe(false);
    expect(S.find.feedback).toBeNull();
    expect(S.find.composing).toBe(false);
    expect(S.find.query).toBe('预算');
    expect(S.find.replacement).toBe('开支');
    expect(S.find.caseSensitive).toBe(true);
    expect(S.find.mode).toBe('replace');
    expect(S.canReplace.value).toBe(true);
    expect(S.closeFind()).toBe(false); // 已关闭

    // 工具栏按钮：沿用当前模式（replace），焦点请求到查找框
    expect(S.toggleFind()).toBe(true);
    expect(S.find.open).toBe(true);
    expect(S.find.mode).toBe('replace');
    expect(S.find.focusRequest.target).toBe('query');
    expect(S.find.query).toBe('预算');
    expect(S.find.replacement).toBe('开支');
    expect(S.find.caseSensitive).toBe(true);
    expect(S.find.unlocated).toBe(true); // R5：打开时游标失效
    expect(S.findStatus.value).toBe('共 1 个单元格');
    // toggleFind 已打开时关闭
    expect(S.toggleFind()).toBe(true);
    expect(S.find.open).toBe(false);
    expect(S.toggleFind()).toBe(true);
    expect(S.find.open).toBe(true);
  });

  it('关闭后重新打开时清掉「内容未变化」动作文案', async () => {
    const { S } = await freshSheet({ A1: 'a', A2: 'a' });
    S.openFind('replace');
    S.setFindQuery('a');
    S.setFindReplacement('a');
    S.replaceCurrent();
    expect(S.findStatus.value).toBe('内容未变化');
    S.closeFind();
    S.openFind();
    expect(S.find.feedback).toBeNull();
    expect(S.findStatus.value).toBe('共 2 个单元格');
  });

  it('openFind 已在打开状态重复调用时不清反馈（R1：Ctrl+H 在查找框展开替换行）', async () => {
    const { S } = await freshSheet({ A1: 'a', A2: 'a', A3: 'x' });
    S.openFind('replace');
    S.setFindQuery('a');
    S.setFindReplacement('aa');
    S.replaceCurrent();
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    S.openFind('replace', 'replace');
    S.openFind('find', 'query');
    expect(S.find.feedback).not.toBeNull();
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
  });
});

describe('store：查询词 / 选项 / 模式变化与派生状态', () => {
  it('空查询：状态为空、不是「未找到」、按钮都禁用；非空无命中显示「未找到匹配项」', async () => {
    const { S } = await freshSheet({ A1: '预算' });
    S.openFind('replace');
    expect(S.findStatus.value).toBe('');
    S.setFindQuery('不存在');
    expect(S.findStatus.value).toBe('未找到匹配项');
    expect(S.canFind.value).toBe(false);
    expect(S.canReplace.value).toBe(false);
    S.setFindQuery('');
    expect(S.findStatus.value).toBe('');
    expect(S.canReplace.value).toBe(false);
    // 查找模式下 canFind 为真但 canReplace 恒为假
    S.setFindQuery('预算');
    expect(S.canFind.value).toBe(true);
    S.setFindMode('find');
    expect(S.canFind.value).toBe(true);
    expect(S.canReplace.value).toBe(false);
    S.setFindMode('replace');
    expect(S.canReplace.value).toBe(true);
  });

  it('查询词或选项变化：清游标、清动作反馈；值没变则不动；替换词变化不清反馈', async () => {
    const { S } = await freshSheet({ A1: 'Alpha', A2: 'alpha', A3: 'ALPHA', A4: 'alpha 2' });
    S.openFind('replace');
    S.setFindQuery('alpha');
    S.setFindReplacement('x');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'A2', 'A3', 'A4']);
    S.selectCell(5, 0); // 参考点放在所有命中之后，下一个循环到 A1
    S.findStep(1);
    expect(S.findStatus.value).toBe('第 1 / 4 个');
    S.replaceCurrent();
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    expect(S.findIndex.value).toBe(0); // A2 成为游标（A1 已改为 x）

    // 替换词变化：不清反馈、不动游标
    S.setFindReplacement('y');
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    expect(S.findIndex.value).toBe(0);

    // 选项变化：清反馈、游标回未定位 → 共 N 个单元格
    expect(S.setFindOption('caseSensitive', true)).toBe(true);
    expect(S.find.feedback).toBeNull();
    expect(S.find.unlocated).toBe(true);
    expect(S.findIndex.value).toBe(-1);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A2', 'A4']);
    expect(S.findStatus.value).toBe('共 2 个单元格');

    // 手工点选命中格 A2 成为游标后，同值写入不改变任何东西
    S.selectCell(1, 0);
    expect(S.findStatus.value).toBe('第 1 / 2 个');
    expect(S.setFindOption('caseSensitive', true)).toBe(false);
    expect(S.setFindQuery('alpha')).toBe(false);
    expect(S.findStatus.value).toBe('第 1 / 2 个');
    expect(S.find.unlocated).toBe(false);

    // 查询词变化：清游标、按新规则重算
    S.setFindQuery('ALPHA');
    expect(S.find.unlocated).toBe(true);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A3']);
    expect(S.findStatus.value).toBe('共 1 个单元格');

    // 整格匹配
    S.setFindQuery('alpha');
    S.setFindOption('wholeCell', true);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A2']);
    S.setFindOption('caseSensitive', false);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A2', 'A3']);
  });

  it('setFindMode 只改模式：查询词、替换词、选项、选区、游标与反馈都不动', async () => {
    const { S } = await freshSheet({ A1: 'foo', A2: 'foo' });
    S.openFind('replace');
    S.setFindQuery('foo');
    S.setFindReplacement('bar');
    S.setFindOption('wholeCell', true);
    S.replaceCurrent();
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    const sel = { a: { ...S.ui.anchor }, f: { ...S.ui.focus } };
    expect(S.setFindMode('find')).toBe(true);
    expect(S.find.mode).toBe('find');
    expect(S.find.query).toBe('foo');
    expect(S.find.replacement).toBe('bar');
    expect(S.find.wholeCell).toBe(true);
    expect(S.find.unlocated).toBe(false);
    expect(S.find.feedback).not.toBeNull();
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    expect(S.ui.anchor).toEqual(sel.a);
    expect(S.ui.focus).toEqual(sel.f);
    expect(S.canFind.value).toBe(true);
    expect(S.canReplace.value).toBe(false);
    expect(S.setFindMode('find')).toBe(false);
    expect(S.setFindMode('bogus')).toBe(false);
  });
});

// =====================================================================
// 三、导航（R5）
// =====================================================================
describe('store：findStep 定位与循环', () => {
  it('示例表查「预算」：共 2 个单元格（B1、F2），按行优先循环，显示第 k / N 个', async () => {
    const { S } = await loadStore();
    S.openFind('find');
    S.setFindQuery('预算');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B1', 'F2']);
    expect(S.findStatus.value).toBe('共 2 个单元格');

    expect(S.findStep(1)).toBe(true);
    expect(S.ui.anchor).toEqual({ r: 0, c: 1 });
    expect(S.ui.focus).toEqual({ r: 0, c: 1 });
    expect(S.findStatus.value).toBe('第 1 / 2 个');

    S.findStep(1);
    expect(S.ui.anchor).toEqual({ r: 1, c: 5 });
    expect(S.findStatus.value).toBe('第 2 / 2 个');

    S.findStep(1); // 循环回第一个
    expect(S.ui.anchor).toEqual({ r: 0, c: 1 });
    expect(S.findStatus.value).toBe('第 1 / 2 个');

    S.findStep(-1); // 从第一个向前循环到最后一个
    expect(S.ui.anchor).toEqual({ r: 1, c: 5 });
    expect(S.findStatus.value).toBe('第 2 / 2 个');
  });

  it('未定位时从当前活动单元格严格向后 / 向前找，并循环', async () => {
    const { S } = await freshSheet({ A1: 'foo', C1: 'foo', A2: 'foo', C3: 'foo' });
    S.openFind();
    S.setFindQuery('foo');
    S.selectCell(1, 0); // A2 本身是命中格
    expect(S.findStatus.value).toBe('第 3 / 4 个'); // 手工点选命中格即成为游标
    S.setFindQuery('fo'); // 改变查询词后回到未定位，选区仍在 A2
    expect(S.findStatus.value).toBe('共 4 个单元格');
    S.findStep(1); // 严格在 A2 之后 → C3
    expect(S.ui.anchor).toEqual({ r: 2, c: 2 });
    expect(S.findStatus.value).toBe('第 4 / 4 个');

    S.setFindQuery('foo');
    S.selectCell(5, 0); // 最后一个命中之后
    expect(S.findStatus.value).toBe('共 4 个单元格');
    S.findStep(1);
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(S.findStatus.value).toBe('第 1 / 4 个');

    S.setFindQuery('foo');
    S.selectCell(5, 0);
    S.findStep(-1);
    expect(S.ui.anchor).toEqual({ r: 2, c: 2 });
    expect(S.findStatus.value).toBe('第 4 / 4 个');
  });

  it('只有一个命中时停在原地；无命中 / 空查询时 findStep 返回 false 且不改选区', async () => {
    const { S } = await freshSheet({ B2: '唯一' });
    S.openFind();
    S.setFindQuery('唯一');
    S.findStep(1);
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 });
    expect(S.findStatus.value).toBe('第 1 / 1 个');
    S.findStep(1);
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 });
    expect(S.findStatus.value).toBe('第 1 / 1 个');
    S.findStep(-1);
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 });

    S.setFindQuery('没有');
    S.selectCell(3, 3);
    expect(S.findStep(1)).toBe(false);
    expect(S.findStep(-1)).toBe(false);
    expect(S.ui.anchor).toEqual({ r: 3, c: 3 });
    S.setFindQuery('');
    expect(S.findStep(1)).toBe(false);
    expect(S.ui.anchor).toEqual({ r: 3, c: 3 });
  });

  it('定位不改 updatedAt、不记历史、不写存档、不清查询词', async () => {
    const { S } = await freshSheet({ A1: 'foo', B2: 'foo' });
    const before = S.state.updatedAt;
    const rawBefore = JSON.stringify(S.state.sheets);
    S.openFind();
    S.setFindQuery('foo');
    S.findStep(1);
    S.findStep(1);
    S.findStep(-1);
    expect(S.state.updatedAt).toBe(before);
    expect(S.history.canUndo).toBe(false);
    expect(S.history.canRedo).toBe(false);
    expect(JSON.stringify(S.state.sheets)).toBe(rawBefore);
    expect(S.find.query).toBe('foo');
  });

  it('手工点选：命中格成为游标（包括再次点选当前活动格），非命中格只显示总数', async () => {
    const { S } = await freshSheet({ A1: 'foo', B1: 'foo', C1: 'bar' });
    S.openFind();
    S.setFindQuery('foo');
    S.selectCell(0, 1);
    expect(S.findStatus.value).toBe('第 2 / 2 个');
    expect(S.findIndex.value).toBe(1);
    S.selectCell(0, 2); // 非命中格
    expect(S.findStatus.value).toBe('共 2 个单元格');
    expect(S.findIndex.value).toBe(-1);
    S.selectCell(0, 0);
    expect(S.findStatus.value).toBe('第 1 / 2 个');

    // 修改查询词回到未定位，但选区 A1 仍是命中格：此时显示总数
    S.setFindQuery('fo');
    expect(S.findStatus.value).toBe('共 2 个单元格');
    // 再次点选同一个活动格 A1：activeKey 不变也要成为游标（R4 第 7 条）
    S.selectCell(0, 0);
    expect(S.findStatus.value).toBe('第 1 / 2 个');
    expect(S.findIndex.value).toBe(0);

    // 修改选项后同理
    S.setFindOption('caseSensitive', true);
    expect(S.findStatus.value).toBe('共 2 个单元格');
    S.selectCell(0, 0);
    expect(S.findStatus.value).toBe('第 1 / 2 个');
  });

  it('手工点选命中格会清掉替换动作反馈并显示当前位置', async () => {
    const { S } = await freshSheet({ A1: '预算预算', B1: '预算', C1: '预算' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    S.selectCell(5, 0); // 参考点放在所有命中之前，单个替换先选 A1
    S.replaceCurrent(); // A1（2 处）→ B1 选中，反馈 1 个单元格（2 处）
    expect(S.findStatus.value).toBe('已替换 1 个单元格（2 处）');
    expect(S.ui.anchor).toEqual({ r: 0, c: 1 });
    S.selectCell(0, 1); // 再次点选当前活动命中格
    expect(S.find.feedback).toBeNull();
    expect(S.findStatus.value).toBe('第 1 / 2 个');
  });

  it('查找栏关闭时手工点选不影响已保留的游标标记，重新打开后仍从未定位开始', async () => {
    const { S } = await freshSheet({ A1: 'foo', B1: 'foo' });
    S.openFind();
    S.setFindQuery('foo');
    S.findStep(1); // 定位到 A1
    S.closeFind();
    S.selectCell(0, 1); // 关闭状态下点选 B1
    S.openFind();
    expect(S.find.unlocated).toBe(true);
    expect(S.findStatus.value).toBe('共 2 个单元格');
    S.findStep(1); // 从 B1（当前活动格）严格向后循环 → A1
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(S.findStatus.value).toBe('第 1 / 2 个');
  });
});

// =====================================================================
// 四、单个替换（R6）与全部替换（R7）
// =====================================================================
describe('store：replaceCurrent 单个替换', () => {
  it('未定位时先选第一个命中再替换，保留样式，随后自动选到下一个命中并给出反馈', async () => {
    const { S } = await freshSheet({ A1: '预算', B1: 'abc 预算 def', C1: '预算使用率' });
    S.state.cells.A1.style = { bold: true };
    S.selectCell(2, 4);
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.A1).toEqual({ raw: '开支', style: { bold: true } });
    expect(S.state.cells.B1.raw).toBe('abc 预算 def');
    expect(S.ui.anchor).toEqual({ r: 0, c: 1 });
    expect(S.find.unlocated).toBe(false);
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B1', 'C1']);
    expect(S.history.canUndo).toBe(true);
    expect(S.canFind.value).toBe(true);
  });

  it('已定位时替换游标所在格；一个单元格里出现 2 处时全部替换并计 2 处', async () => {
    const { S } = await freshSheet({ A1: '预算预算', B1: '预算', C1: '预算预算表' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    S.selectCell(5, 0); // 参考点放在命中之前
    S.findStep(1); // A1
    S.findStep(1); // 游标到 B1
    expect(S.findStatus.value).toBe('第 2 / 3 个');
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.B1.raw).toBe('开支');
    expect(S.ui.anchor).toEqual({ r: 0, c: 2 }); // 下一个命中 C1
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');

    // 手工选 A1 再替换：2 处一次换完，下一个命中 C1
    S.selectCell(0, 0);
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('开支开支');
    expect(S.ui.anchor).toEqual({ r: 0, c: 2 });
    expect(S.findStatus.value).toBe('已替换 1 个单元格（2 处）');
  });

  it('示例表把「预算」替换成「开支」：只改目标常量格，公式格不受影响', async () => {
    const { S } = await loadStore();
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.B1.raw).toBe('开支 (¥)');
    expect(S.state.cells.B1.style).toMatchObject({ bold: true });
    expect(S.state.cells.F2.raw).toBe('预算使用率'); // 下一命中被选中但未替换
    expect(S.ui.anchor).toEqual({ r: 1, c: 5 });
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    expect(S.state.cells.F3.raw).toBe('=C7/B7'); // 公式格原样
    expect(S.state.cells.A1.raw).toBe('项目');
  });

  it('唯一命中：替换后没有命中，选区停在刚替换的格，游标未定位，按钮按 N=0 禁用', async () => {
    const { S } = await freshSheet({ B2: { raw: '预算', style: { italic: true } } });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.B2).toEqual({ raw: '开支', style: { italic: true } });
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 });
    expect(S.find.unlocated).toBe(true);
    expect(S.findHits.value).toEqual([]);
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    expect(S.canFind.value).toBe(false);
    expect(S.canReplace.value).toBe(false);
    expect(S.replaceCurrent()).toBe(false); // 即使反馈还在，N=0 时不能再替换
    expect(S.replaceAllMatches()).toBe(false);
    expect(undoAll(S)).toBe(1);
  });

  it('空替换：无样式格删除，带样式格保留 { raw: "", style }，并从命中集合消失', async () => {
    const { S } = await freshSheet({ A1: '预算', A2: { raw: '预算', style: { bold: true } }, A3: '预算' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('');
    S.selectCell(0, 0);
    expect(S.replaceCurrent()).toBe(true);
    expect('A1' in S.state.cells).toBe(false); // 无样式 → 删格
    expect(S.ui.anchor).toEqual({ r: 1, c: 0 });
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');

    expect(S.replaceCurrent()).toBe(true); // 替换 A2
    expect(S.state.cells.A2).toEqual({ raw: '', style: { bold: true } }); // 仅样式空格保留
    expect(S.ui.anchor).toEqual({ r: 2, c: 0 });
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A3']); // 仅样式格不再命中

    expect(S.replaceCurrent()).toBe(true); // 替换 A3
    expect('A3' in S.state.cells).toBe(false);
    expect(S.findHits.value).toEqual([]);
    expect(S.find.unlocated).toBe(true);
    expect(S.ui.anchor).toEqual({ r: 2, c: 0 }); // 仍停在刚替换的格
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');

    // 三次替换各记一步，全部可撤销
    expect(undoAll(S)).toBe(3);
    expect(S.state.cells.A1).toEqual({ raw: '预算' });
    expect(S.state.cells.A2).toEqual({ raw: '预算', style: { bold: true } });
    expect(S.state.cells.A3).toEqual({ raw: '预算' });
  });

  it('替换词与命中内容相同：显示「内容未变化」，不记历史、不改 updatedAt，选区仍推进到下一个命中', async () => {
    const { S } = await freshSheet({ A1: 'foo', B2: 'foo', C3: 'x' });
    const before = S.state.updatedAt;
    S.openFind('replace');
    S.setFindQuery('foo');
    S.setFindReplacement('foo');
    S.selectCell(0, 0);
    expect(S.replaceCurrent()).toBe(false);
    expect(S.state.cells.A1.raw).toBe('foo');
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 }); // 推进到下一个命中
    expect(S.findStatus.value).toBe('内容未变化');
    expect(S.history.canUndo).toBe(false);
    expect(S.state.updatedAt).toBe(before);
    expect(S.canFind.value).toBe(true); // 命中仍在，按钮可用
  });

  it('整格匹配 + 大小写：a→A 时只统计实际变化的格（A 格显示内容未变化并推进）', async () => {
    const { S } = await freshSheet({ A1: 'a', A2: 'A' });
    S.openFind('replace');
    S.setFindQuery('a');
    S.setFindOption('wholeCell', true);
    S.setFindReplacement('A');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'A2']);
    S.selectCell(0, 0);
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('A');
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    expect(S.ui.anchor).toEqual({ r: 1, c: 0 }); // 下一格 A2 仍是命中（忽略大小写）

    expect(S.replaceCurrent()).toBe(false); // A2 的 'A' 整格替换成 'A' 没变化
    expect(S.findStatus.value).toBe('内容未变化');
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 }); // 推进绕过自己到 A1
    expect(undoAll(S)).toBe(1); // 只有第一次替换进了历史
  });

  it('a→aa：替换后仍匹配也不会卡在同一格，单格场景再次替换也只按当时命中处理一次', async () => {
    const { S } = await freshSheet({ A1: 'a', A2: 'x', B2: 'a' });
    S.openFind('replace');
    S.setFindQuery('a');
    S.setFindReplacement('aa');
    S.selectCell(0, 0);
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('aa'); // 不会变成 aaaa…（不递归）
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 }); // 下一个命中是 B2，而不是刚替换的 A1
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'B2']);
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');

    // B2 也换成 aa 后，A1 仍是命中（raw 'aa' 含 'a'），下一步会绕回 A1
    expect(S.replaceCurrent()).toBe(true);
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');

    // 再对 A1（'aa'）替换一次：格内 2 处一次处理，结果 'aaaa'，不会无限进行
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('aaaa');
    expect(S.findStatus.value).toBe('已替换 1 个单元格（2 处）');
    expect(undoAll(S)).toBe(3);
  });

  it('替换结果以 = 开头：写入后成为公式格，自然退出命中集合', async () => {
    const { S } = await freshSheet({ A1: 'foo', B2: 'foo' });
    S.openFind('replace');
    S.setFindQuery('foo');
    S.setFindReplacement('=1+1');
    S.selectCell(0, 0);
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('=1+1');
    expect(S.results.value.A1).toEqual({ value: 2 });
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B2']); // 公式格不再可查找
    expect(S.ui.anchor).toEqual({ r: 1, c: 1 });
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
  });

  it('查找模式 / 空查询 / 无命中时 replaceCurrent 不执行', async () => {
    const { S } = await freshSheet({ A1: 'foo' });
    S.openFind('find');
    S.setFindQuery('foo');
    S.setFindReplacement('bar');
    expect(S.replaceCurrent()).toBe(false);
    expect(S.replaceAllMatches()).toBe(false);
    S.setFindMode('replace');
    S.setFindQuery('nope');
    expect(S.replaceCurrent()).toBe(false);
    expect(S.replaceAllMatches()).toBe(false);
    expect(S.history.canUndo).toBe(false);
    S.setFindQuery('');
    expect(S.replaceCurrent()).toBe(false);
    expect(S.state.cells.A1.raw).toBe('foo');
  });
});

describe('store：replaceAllMatches 全部替换', () => {
  it('固定起始命中、a→aa 不递归、只一步撤销、选区不动、清游标', async () => {
    const { S } = await freshSheet({ A1: 'a', B1: 'a', C1: 'x' });
    S.selectCell(0, 2);
    S.openFind('replace');
    S.setFindQuery('a');
    S.setFindReplacement('aa');
    S.findStep(1); // 先定位到 A1，验证全部替换后游标清掉
    expect(S.findStatus.value).toBe('第 1 / 2 个');
    const anchorBefore = { ...S.ui.anchor };
    const focusBefore = { ...S.ui.focus };

    expect(S.replaceAllMatches()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('aa'); // 只替换一次，新产生的匹配不再处理
    expect(S.state.cells.B1.raw).toBe('aa');
    expect(S.state.cells.C1.raw).toBe('x');
    expect(S.find.unlocated).toBe(true);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'B1']); // 'aa' 里仍含 'a'，仍是 2 个命中格
    expect(S.findStatus.value).toBe('已替换 2 个单元格（2 处）');
    expect(S.ui.anchor).toEqual(anchorBefore); // 选区不动
    expect(S.ui.focus).toEqual(focusBefore);
    expect(S.canFind.value).toBe(true); // N>0，按钮仍可用
    expect(S.history.canUndo).toBe(true);

    expect(undoAll(S)).toBe(1); // 只一步撤销
    expect(S.state.cells.A1.raw).toBe('a');
    expect(S.state.cells.B1.raw).toBe('a');
  });

  it('多格多处：X = 实际变化格数，Y = 这些格的处数之和；保留样式；反馈优先于计数', async () => {
    const { S } = await freshSheet({
      A1: { raw: '预算预算', style: { bold: true } },
      B2: '预算',
      C3: '本月预算表，预算',
      D4: '无',
    });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    expect(S.replaceAllMatches()).toBe(true);
    expect(S.state.cells.A1).toEqual({ raw: '开支开支', style: { bold: true } });
    expect(S.state.cells.B2).toEqual({ raw: '开支' });
    expect(S.state.cells.C3).toEqual({ raw: '本月开支表，开支' });
    expect(S.state.cells.D4).toEqual({ raw: '无' });
    expect(S.findHits.value).toEqual([]);
    expect(S.findStatus.value).toBe('已替换 3 个单元格（5 处）'); // 2 + 1 + 2
    expect(S.canFind.value).toBe(false);
    expect(S.canReplace.value).toBe(false);
    expect(undoAll(S)).toBe(1);
    expect(S.state.cells.A1).toEqual({ raw: '预算预算', style: { bold: true } });
    expect(S.state.cells.C3).toEqual({ raw: '本月预算表，预算' });
  });

  it('整格匹配 + 大小写只统计实际变化的格：a→A 对 a、A 两格得 1 个单元格（1 处）', async () => {
    const { S } = await freshSheet({ A1: 'a', A2: 'A', A3: 'aa' });
    S.openFind('replace');
    S.setFindQuery('a');
    S.setFindOption('wholeCell', true);
    S.setFindReplacement('A');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'A2']);
    expect(S.replaceAllMatches()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('A');
    expect(S.state.cells.A2.raw).toBe('A');
    expect(S.state.cells.A3.raw).toBe('aa'); // 整格不命中
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    expect(undoAll(S)).toBe(1);
  });

  it('全部替换时 N>0 但原文都没变化：显示「内容未变化」，不记历史、不改 updatedAt、选区不动', async () => {
    const { S } = await freshSheet({ A1: '预算', B2: '预算' });
    S.selectCell(3, 3);
    const before = S.state.updatedAt;
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('预算');
    S.findStep(1);
    const anchorBefore = { ...S.ui.anchor };
    expect(S.replaceAllMatches()).toBe(false);
    expect(S.findStatus.value).toBe('内容未变化');
    expect(S.find.unlocated).toBe(true); // 游标清为未定位
    expect(S.ui.anchor).toEqual(anchorBefore); // 选区不动
    expect(S.history.canUndo).toBe(false);
    expect(S.state.updatedAt).toBe(before);
    expect(S.canFind.value).toBe(true); // N>0
  });

  it('全部替换为空的删格 / 留壳规则与单个替换一致', async () => {
    const { S } = await freshSheet({ A1: '预算', A2: { raw: '预算', style: { fill: '#f2b84b' } }, B1: '保留' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('');
    expect(S.replaceAllMatches()).toBe(true);
    expect('A1' in S.state.cells).toBe(false);
    expect(S.state.cells.A2).toEqual({ raw: '', style: { fill: '#f2b84b' } });
    expect(S.state.cells.B1).toEqual({ raw: '保留' });
    expect(S.findStatus.value).toBe('已替换 2 个单元格（2 处）');
    expect(S.findHits.value).toEqual([]);
    expect(undoAll(S)).toBe(1);
    expect(S.state.cells.A1).toEqual({ raw: '预算' });
    expect(S.state.cells.A2).toEqual({ raw: '预算', style: { fill: '#f2b84b' } });
  });

  it('连续执行两次全部替换 a→aa：第二次处理的是 aa 里的匹配，有限且各记一步', async () => {
    const { S } = await freshSheet({ A1: 'a', A2: 'a' });
    S.openFind('replace');
    S.setFindQuery('a');
    S.setFindReplacement('aa');
    expect(S.replaceAllMatches()).toBe(true);
    expect(S.findStatus.value).toBe('已替换 2 个单元格（2 处）');
    expect(S.replaceAllMatches()).toBe(true); // 每格 'aa' 里的 2 处 → 'aaaa'
    expect(S.state.cells.A1.raw).toBe('aaaa');
    expect(S.state.cells.A2.raw).toBe('aaaa');
    expect(S.findStatus.value).toBe('已替换 2 个单元格（4 处）');
    expect(undoAll(S)).toBe(2);
    // 撤销一步回到第一轮结果
  });
});

// =====================================================================
// 五、撤销 / 重做、外部变化与查找刷新（R8 / R9）
// =====================================================================
describe('store：撤销 / 重做与命中、反馈刷新', () => {
  it('替换后撤销：内容还原、反馈清除、命中与位置状态按最新数据重算；重做再次生效', async () => {
    const { S } = await freshSheet({ A1: '预算', B1: '预算' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    S.selectCell(0, 0);
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('开支');
    expect(S.ui.anchor).toEqual({ r: 0, c: 1 }); // 下一命中 B1
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');

    expect(S.undo()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('预算');
    expect(S.find.feedback).toBeNull();
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'B1']);
    // 选区仍在 B1，它是命中格 → 成为游标
    expect(S.findStatus.value).toBe('第 2 / 2 个');
    expect(S.history.canRedo).toBe(true);
    expect(S.find.query).toBe('预算'); // 撤销不动查找条件
    expect(S.find.replacement).toBe('开支');

    expect(S.redo()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('开支');
    expect(S.find.feedback).toBeNull();
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B1']);
    expect(S.findStatus.value).toBe('第 1 / 1 个'); // 选区 B1 是唯一命中
  });

  it('全部替换后撤销 / 重做：一次撤销还原全部格，反馈让位给最新计数', async () => {
    const { S } = await freshSheet({ A1: '预算', B1: '预算', C1: '预算' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    expect(S.replaceAllMatches()).toBe(true);
    expect(S.findStatus.value).toBe('已替换 3 个单元格（3 处）');
    expect(S.undo()).toBe(true);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'B1', 'C1']);
    // 撤销属于外部内容变化：反馈清除；活动格 A1 重新成为命中格 → 成为游标
    expect(S.findStatus.value).toBe('第 1 / 3 个');
    expect(S.redo()).toBe(true);
    expect(S.findHits.value).toEqual([]);
    expect(S.findStatus.value).toBe('未找到匹配项');
    expect(S.state.cells.B1.raw).toBe('开支');
  });

  it('外部内容变化（编辑、删除、清空）后反馈被清除，命中自动重算', async () => {
    const { S } = await freshSheet({ A1: '预算', B1: '预算' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    S.replaceAllMatches();
    expect(S.findStatus.value).toBe('已替换 2 个单元格（2 处）');

    // 外部把 A1 改回「预算」：反馈让位、命中重新出现，选区 A1 成为游标
    S.setRaw(0, 0, '预算');
    expect(S.find.feedback).toBeNull();
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1']);
    expect(S.findStatus.value).toBe('第 1 / 1 个');

    // 再编辑 B1 为不匹配内容
    S.setRaw(0, 1, '别的');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1']);

    // 开始编辑未提交不算变化；提交后重算
    S.startEditing(0, 0, '预算表');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1']);
    S.commitEditing(0);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1']);
    S.setRaw(0, 0, '=1+1');
    expect(S.findHits.value).toEqual([]);
    expect(S.findStatus.value).toBe('未找到匹配项');
  });

  it('查找命中来自最新 cells：公式格改为常量后可命中，常量改为公式后退出；仅样式格不命中', async () => {
    const { S } = await freshSheet({ A1: '=1+1', A2: '预算', A3: { raw: '', style: { bold: true } } });
    S.openFind();
    S.setFindContent('values'); // 本用例验证「值（常量原文）」口径（默认是「结果内容」）
    S.setFindQuery('预算');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A2']);
    S.setRaw(0, 0, '预算'); // 公式 → 常量
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'A2']);
    S.setRaw(1, 0, '=A1'); // 常量 → 公式
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1']);
    S.setRaw(2, 0, ''); // 仅样式空格
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1']);
  });

  it('只改样式不影响命中，也不清替换反馈', async () => {
    const { S } = await freshSheet({ A1: '预算', B1: '预算' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    S.selectCell(0, 0);
    S.replaceCurrent(); // A1 → 开支，选中 B1，反馈
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    S.selectCell(0, 1);
    // 手工点选本身会清反馈，这里重新做一次替换来验证样式操作
    S.replaceCurrent(); // B1 → 开支，N=0
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    S.toggleStyleOnSelection('bold');
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）'); // 样式不改变 contentStamp
    expect(S.find.feedback).not.toBeNull();
  });
});

// =====================================================================
// 六、工作表切换（R10）与持久化 / 快照（R9）
// =====================================================================
describe('store：切换工作表保留查询并重新扫描', () => {
  it('切换工作表：查找栏状态、查询词、替换词、选项保留；清反馈与游标；空表显示未找到', async () => {
    const { S } = await freshSheet({ A1: '预算', B1: '预算' });
    const firstId = S.state.activeSheetId;
    const second = S.addSheet('第二表'); // 先在新表布置数据，再切回第一张表做替换
    S.setRaw(0, 0, '预算二');
    S.setRaw(1, 1, '预算');
    S.setActiveSheet(firstId);

    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    S.setFindOption('wholeCell', false);
    S.setFindOption('caseSensitive', false);
    S.selectCell(5, 0);
    S.findStep(1); // A1
    S.replaceCurrent(); // A1 → 开支，B1 成为游标，反馈
    expect(S.ui.anchor).toEqual({ r: 0, c: 1 });
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');

    // 切到已有数据的新表：保留条件、清反馈与游标、按新表重新扫描
    expect(S.setActiveSheet(second.id)).toBe(true);
    expect(S.find.open).toBe(true);
    expect(S.find.mode).toBe('replace');
    expect(S.find.query).toBe('预算');
    expect(S.find.replacement).toBe('开支');
    expect(S.find.feedback).toBeNull();
    expect(S.find.unlocated).toBe(true);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'B2']);
    expect(S.findStatus.value).toBe('共 2 个单元格'); // 新表 A1 不会被误当成已定位
    expect(S.findIndex.value).toBe(-1);

    // 在新表手工选 A1 成为游标，再单个替换：只改当前表
    // （切表后同一同步调用栈里 selectCell 会被视为切表的内部选区收拢，等一个微任务模拟用户后续点击）
    await Promise.resolve();
    S.selectCell(0, 0);
    expect(S.findStatus.value).toBe('第 1 / 2 个');
    expect(S.replaceCurrent()).toBe(true);
    expect(S.state.cells.A1.raw).toBe('开支二');
    expect(S.state.cells.B2.raw).toBe('预算');
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');

    // 切回第一张表：条件保留、重新扫描第一张表、游标未定位、旧表内容不被误改
    expect(S.setActiveSheet(firstId)).toBe(true);
    expect(S.find.open).toBe(true);
    expect(S.find.query).toBe('预算');
    expect(S.find.replacement).toBe('开支');
    expect(S.find.feedback).toBeNull();
    expect(S.find.unlocated).toBe(true);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['B1']);
    expect(S.findStatus.value).toBe('共 1 个单元格');
    expect(S.state.cells.A1.raw).toBe('开支');
    expect(S.state.cells.B1.raw).toBe('预算');
    // 第一张表只有 A1 被自己那次替换改过，第二张表的内容不受影响
    expect(S.state.sheets.find((x) => x.id === second.id).cells.A1.raw).toBe('开支二');
  });

  it('切到空工作表：查找栏保持打开、查询词保留、状态显示未找到匹配项', async () => {
    const { S } = await freshSheet({ A1: '预算', B1: '预算' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    S.selectCell(5, 0);
    S.findStep(1);
    S.replaceCurrent();
    expect(S.findStatus.value).toBe('已替换 1 个单元格（1 处）');
    S.addSheet('空表');
    expect(S.find.open).toBe(true);
    expect(S.find.query).toBe('预算');
    expect(S.find.feedback).toBeNull();
    expect(S.findHits.value).toEqual([]);
    expect(S.findStatus.value).toBe('未找到匹配项');
    expect(S.canFind.value).toBe(false);
    // 在空表录入数据后自动重算
    S.setRaw(0, 0, '预算二');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1']);
    expect(S.canFind.value).toBe(true);
  });

  it('在第二张表做全部替换后撤销，自动切回第二张表；第一张表不参与全部替换', async () => {
    const { S } = await freshSheet({ A1: '预算', B1: '预算' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    const firstId = S.state.activeSheetId;
    const second = S.addSheet('第二表');
    S.setRaw(0, 0, '预算');
    S.setRaw(0, 1, '预算');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'B1']);
    expect(S.replaceAllMatches()).toBe(true);
    expect(S.findStatus.value).toBe('已替换 2 个单元格（2 处）');
    // 第一张表原封不动
    expect(S.state.sheets.find((s) => s.id === firstId).cells.A1.raw).toBe('预算');
    expect(S.state.sheets.find((s) => s.id === firstId).cells.B1.raw).toBe('预算');
    expect(S.undo()).toBe(true);
    expect(S.state.activeSheetId).toBe(second.id);
    expect(S.state.cells.A1.raw).toBe('预算');
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1', 'B1']);
    // 撤销是外部内容变化：反馈清除，活动格 A1 重新命中而成为游标
    expect(S.findStatus.value).toBe('第 1 / 2 个');
  });

  it('切换工作表不是历史步骤；在查找栏定位后切换，不会把新表 A1 当成已定位', async () => {
    const { S } = await freshSheet({ A1: '预算', B1: '预算' });
    const firstId = S.state.activeSheetId;
    const second = S.addSheet('第二表'); // 新表 A1 录入「预算」后先切回第一张表
    S.setRaw(0, 0, '预算');
    S.setActiveSheet(firstId);
    S.resetTransient();

    S.openFind();
    S.setFindQuery('预算');
    S.findStep(1);
    expect(S.find.unlocated).toBe(false);
    expect(S.history.canUndo).toBe(false); // 切换工作表本身不进历史

    S.setActiveSheet(second.id); // 新表 A1 也是命中格，但不应被当成已定位
    expect(S.find.unlocated).toBe(true);
    expect(S.findHits.value.map((h) => h.key)).toEqual(['A1']);
    expect(S.findStatus.value).toBe('共 1 个单元格');
    expect(S.findIndex.value).toBe(-1);
    expect(S.history.canUndo).toBe(false);
    await Promise.resolve();
    S.selectCell(0, 0); // 手动点选才成为游标
    expect(S.findStatus.value).toBe('第 1 / 1 个');
  });
});

describe('store：find 不进入存档与撤销快照；resetTransient / initWorkbook 清空', () => {
  it('find 状态与查询词不写进 localStorage 存档、不出现在撤销快照里', async () => {
    const { S, storage } = await loadStore();
    S.openFind('replace');
    S.setFindQuery('秘密查询词预算');
    S.setFindReplacement('秘密替换词');
    S.setFindOption('caseSensitive', true);
    S.flushSave();
    let payload = JSON.parse(storage.getItem(KEY));
    expect(Object.keys(payload).sort()).toEqual(['activeSheetId', 'calc', 'customLists', 'defaultFont', 'names', 'sheets', 'title', 'updatedAt', 'version']);
    expect(JSON.stringify(payload)).not.toContain('秘密查询词');
    expect(JSON.stringify(payload)).not.toContain('秘密替换词');
    expect(JSON.stringify(payload)).not.toContain('caseSensitive');

    // 纯查询 / 定位 / 开关查找栏不产生存档变化、不产生历史
    const savedRaw = storage.getItem(KEY);
    S.setFindQuery('预算');
    S.findStep(1);
    S.closeFind();
    S.openFind();
    S.flushSave();
    expect(storage.getItem(KEY)).toBe(savedRaw);
    expect(S.history.canUndo).toBe(false);

    // 替换进入历史与存档，但撤销快照 / 存档仍不含查找状态；撤销后查询词保持不变
    S.setFindReplacement('开支');
    S.replaceCurrent();
    S.flushSave();
    payload = JSON.parse(storage.getItem(KEY));
    expect(JSON.stringify(payload)).not.toContain('"find"');
    expect(JSON.stringify(payload)).not.toContain('"feedback"');
    expect(JSON.stringify(payload)).not.toContain('"unlocated"');
    S.undo();
    expect(S.find.query).toBe('预算');
    expect(S.find.replacement).toBe('开支');
    expect(S.find.mode).toBe('replace');
    S.redo();
    expect(S.find.query).toBe('预算');
    expect(S.history.canUndo).toBe(true);
  });

  it('resetTransient 清空全部查找状态与历史；数据保留', async () => {
    const { S } = await freshSheet({ A1: '预算', B1: '预算' });
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    S.setFindOption('caseSensitive', true);
    S.setFindOption('wholeCell', true);
    S.find.composing = true;
    S.selectCell(5, 0); // 参考点放在命中之前，单个替换先选 A1
    S.replaceCurrent();
    expect(S.state.cells.A1.raw).toBe('开支');
    S.resetTransient();
    expect(S.find).toMatchObject({
      open: false,
      mode: 'find',
      query: '',
      replacement: '',
      caseSensitive: false,
      wholeCell: false,
      composing: false,
      unlocated: true,
      feedback: null,
      focusRequest: null,
    });
    expect(S.findStatus.value).toBe('');
    expect(S.findHits.value).toEqual([]);
    expect(S.history.canUndo).toBe(false);
    expect(S.history.canRedo).toBe(false);
    expect(S.ui.anchor).toEqual({ r: 0, c: 0 });
    expect(S.state.cells.A1.raw).toBe('开支'); // 数据保留
  });

  it('initWorkbook（刷新、测试重载）清空查找状态；存档恢复后查找栏关闭', async () => {
    const { S, storage } = await loadStore();
    S.openFind('replace');
    S.setFindQuery('预算');
    S.setFindReplacement('开支');
    S.findStep(1);
    S.flushSave();
    const saved = storage.getItem(KEY);

    // 同一模块内重新 initWorkbook，相当于页面刷新
    expect(S.initWorkbook()).toBe('restored');
    expect(S.find).toMatchObject({
      open: false,
      mode: 'find',
      query: '',
      replacement: '',
      caseSensitive: false,
      wholeCell: false,
      unlocated: true,
      feedback: null,
    });
    expect(S.findStatus.value).toBe('');
    // 数据仍来自存档
    expect(S.state.cells.B1.raw).toBe('预算 (¥)');

    // 重新加载模块同样是初始查找状态
    const second = await loadStore({ [KEY]: saved });
    expect(second.S.find.open).toBe(false);
    expect(second.S.find.query).toBe('');
    expect(second.S.findStatus.value).toBe('');
    expect(second.S.state.title).toBe('家庭预算 · 示例');
  });
});
