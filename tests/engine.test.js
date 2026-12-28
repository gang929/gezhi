import { describe, it, expect } from 'vitest';
import { evaluateWorkbook, translateFormula, shiftFormulaRefs } from '../src/core/engine/index.js';

const ROWS = 200;
const COLS = 40;

// 把若干公式写在第 150 行（A150 起），与 extra 里的 A1 附近的测试数据错开
function evalFormulas(formulas, extra = {}) {
  const cells = { ...extra };
  const keys = [];
  [].concat(formulas).forEach((f, i) => {
    const key = `${String.fromCharCode(65 + 1 + i)}150`;
    cells[key] = { raw: f };
    keys.push(key);
  });
  const results = evaluateWorkbook(cells, ROWS, COLS);
  return keys.map((k) => {
    const r = results[k];
    if (!r) return undefined;
    return r.error ? r.error : r.value;
  });
}

const one = (formula, extra) => evalFormulas(formula, extra)[0];

// 常用测试数据
const data = {
  A1: { raw: '苹果' },
  B1: { raw: '100' },
  A2: { raw: '香蕉' },
  B2: { raw: '200' },
  A3: { raw: '苹果' },
  B3: { raw: '300' },
  A4: { raw: '橙子' },
  C1: { raw: 'x' },
  D1: { raw: '10' },
  D2: { raw: '20' },
  E1: { raw: 'TRUE' },
  E2: { raw: 'FALSE' },
};

describe('字面量、运算符与优先级', () => {
  it('四则运算与括号', () => {
    expect(evalFormulas(['=1+2*3', '=(1+2)*3', '=(10-4)/4', '=7-3-2', '=2+3&4'])).toEqual([7, 9, 1.5, 2, '54']);
  });

  it('幂与一元负号', () => {
    expect(evalFormulas(['=2^3^2', '=-2^2', '=2^-1', '=--3'])).toEqual([512, 4, 0.5, 3]);
  });

  it('百分比与字符串拼接', () => {
    expect(evalFormulas(['=50%', '=100*10%', '="格"&"纸"', '="共"&2&"行"'])).toEqual([0.5, 10, '格纸', '共2行']);
  });

  it('比较运算', () => {
    expect(evalFormulas(['=1<2', '=2<=2', '=3>4', '=1<>2', '="a"="A"', '="abc"<"abd"', '=1=TRUE', '="1"=1'])).toEqual([
      true,
      true,
      false,
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it('布尔字面量与 true/false 参与算术', () => {
    expect(evalFormulas(['=TRUE', '=false', '=TRUE+1', '=TRUE&"!"'])).toEqual([true, false, 2, 'TRUE!']);
  });

  it('配合 ROUND 处理浮点误差', () => {
    expect(one('=IF(ROUND(0.1+0.2,1)=0.3,"相等","不等")')).toBe('相等');
  });
});

describe('单元格引用与整表计算', () => {
  it('读取字面量并按类型解析', () => {
    expect(one('=B1+B2', data)).toBe(300);
    expect(one('=A1&"汁"', data)).toBe('苹果汁');
    expect(one('=E1', data)).toBe(true);
    expect(one('=D1*D2', data)).toBe(200);
  });

  it('小写引用与绝对引用', () => {
    expect(evalFormulas(['=b1+1', '=$B$1+B$2+$B1'], data)).toEqual([101, 400]);
  });

  it('空单元格当 0 或空字符串', () => {
    expect(evalFormulas(['=Z1+5', '=Z1&"x"', '=IF(Z1="","空","非空")'], data)).toEqual([5, 'x', '空']);
  });

  it('超出表格范围的引用报 #REF!', () => {
    expect(one('=A500', data)).toBe('#REF!');
    expect(one('=ZZ1', data)).toBe('#REF!');
  });

  it('整表结果只包含有内容的单元格', () => {
    const res = evaluateWorkbook({ A1: { raw: '=1+1' }, A2: { raw: '' }, A3: { raw: 'x' } }, 10, 10);
    expect(res.A1).toEqual({ value: 2 });
    expect(res.A3).toEqual({ value: 'x' });
    expect('A2' in res).toBe(false);
  });
});

describe('统计与数学函数', () => {
  it('SUM / AVERAGE / MIN / MAX / COUNT / COUNTA 忽略区域里的文本与布尔', () => {
    expect(evalFormulas(['=SUM(B1:B3)', '=AVERAGE(B1:B3)', '=MIN(B1:B3)', '=MAX(B1:B3)', '=COUNT(B1:B3)', '=COUNTA(A1:B3)'], data)).toEqual([
      600, 200, 100, 300, 3, 6,
    ]);
  });

  it('SUM 直接参数里的数字文本也能相加', () => {
    expect(evalFormulas(['=SUM(1,2,"3",TRUE)', '=SUM(B1:B2,10)'], data)).toEqual([7, 310]);
  });

  it('AVERAGE 没有数字时报 #DIV/0!', () => {
    expect(one('=AVERAGE(C1:C2)', data)).toBe('#DIV/0!');
  });

  it('MIN / MAX 全空时返回 0；COUNT 只数数字', () => {
    expect(evalFormulas(['=MIN(C1:C2)', '=MAX(C1:C2)', '=COUNT(A1:A4)'], data)).toEqual([0, 0, 0]);
  });

  it('AND / OR / NOT', () => {
    expect(evalFormulas(['=AND(TRUE,1,2>1)', '=AND(TRUE,FALSE)', '=OR(FALSE,0,3)', '=NOT(E1)', '=AND(E1:E2)', '=OR(E1:E2)'], data)).toEqual([
      true,
      false,
      true,
      false,
      false,
      true,
    ]);
  });

  it('ROUND / INT / ABS / MOD / SQRT / POWER', () => {
    expect(evalFormulas(['=ROUND(2.5)', '=ROUND(-2.5)', '=ROUND(1.005,2)', '=ROUND(1234.567,-2)', '=INT(-1.2)', '=ABS(-3.5)', '=MOD(-7,3)', '=MOD(7,3)', '=SQRT(16)', '=POWER(2,10)'])).toEqual([
      3, -3, 1.01, 1200, -2, 3.5, 2, 1, 4, 1024,
    ]);
  });

  it('数学函数定义域错误', () => {
    expect(evalFormulas(['=SQRT(-1)', '=MOD(5,0)', '=POWER(10,400)'])).toEqual(['#NUM!', '#DIV/0!', '#NUM!']);
  });
});

describe('文本函数', () => {
  it('LEN / LEFT / RIGHT / MID / UPPER / LOWER / TRIM', () => {
    expect(
      evalFormulas([
        '=LEN("格纸表格")',
        '=LEFT("格纸表格",2)',
        '=LEFT("abc")',
        '=RIGHT("格纸表格",2)',
        '=RIGHT("abc",0)',
        '=MID("格纸表格",2,2)',
        '=UPPER("aBc")',
        '=LOWER("AbC")',
        '=TRIM("  a   b  ")',
      ])
    ).toEqual([4, '格纸', 'a', '表格', '', '纸表', 'ABC', 'abc', 'a b']);
  });

  it('CONCAT / CONCATENATE 把区域摊平后拼接', () => {
    expect(evalFormulas(['=CONCAT(A1,"-",B2)', '=CONCATENATE(B1:B3)', '=CONCAT(A1:A3,"!")'], data)).toEqual(['苹果-200', '100200300', '苹果香蕉苹果!']);
  });

  it('LEFT / MID 的个数为负报 #VALUE!', () => {
    expect(evalFormulas(['=LEFT("abc",-1)', '=MID("abc",0,1)'])).toEqual(['#VALUE!', '#VALUE!']);
  });
});

describe('逻辑函数：IF 与 IFERROR 惰性求值', () => {
  it('IF 只计算选中的分支', () => {
    expect(evalFormulas(['=IF(TRUE,1,1/0)', '=IF(FALSE,1/0,2)', '=IF(1>2,"a")', '=IF(0.5,"过","不过")', '=IF(TRUE,1/0,2)'])).toEqual([1, 2, false, '过', '#DIV/0!']);
  });

  it('IFERROR 捕获错误并返回备用值', () => {
    expect(evalFormulas(['=IFERROR(1/0,"出错了")', '=IFERROR(5,"出错了")', '=IFERROR(VLOOKUP("不存在",A1:B3,2,FALSE),"没找到")', '=IFERROR(1/0,"a"&"b")'], data)).toEqual([
      '出错了',
      5,
      '没找到',
      'ab',
    ]);
  });

  it('参数个数不对报 #VALUE!', () => {
    expect(evalFormulas(['=IF(TRUE)', '=IFERROR(1)'])).toEqual(['#VALUE!', '#VALUE!']);
  });
});

describe('查找与条件统计', () => {
  it('VLOOKUP 精确匹配（不区分大小写）', () => {
    expect(evalFormulas(['=VLOOKUP("香蕉",A1:B3,2,FALSE)', '=VLOOKUP("橙子",A1:B3,2,0)'], data)).toEqual([200, '#N/A']);
  });

  it('VLOOKUP 找不到报 #N/A，列号越界报 #REF!', () => {
    expect(evalFormulas(['=VLOOKUP("西瓜",A1:B3,2,FALSE)', '=VLOOKUP("香蕉",A1:B3,3,FALSE)', '=VLOOKUP("香蕉",A1:B3,0,FALSE)'], data)).toEqual([
      '#N/A',
      '#REF!',
      '#REF!',
    ]);
  });

  it('VLOOKUP 近似匹配（默认）找最后一个不大于查找值的项', () => {
    const table = {
      A1: { raw: '0' },
      B1: { raw: '差' },
      A2: { raw: '60' },
      B2: { raw: '及格' },
      A3: { raw: '80' },
      B3: { raw: '良好' },
      A4: { raw: '90' },
      B4: { raw: '优秀' },
    };
    expect(
      evalFormulas(
        ['=VLOOKUP(59,A1:B4,2)', '=VLOOKUP(60,A1:B4,2,TRUE)', '=VLOOKUP(85,A1:B4,2)', '=VLOOKUP(100,A1:B4,2)', '=VLOOKUP(-1,A1:B4,2)'],
        table
      )
    ).toEqual(['差', '及格', '良好', '优秀', '#N/A']);
  });

  it('VLOOKUP 精确匹配支持 * 与 ? 通配符', () => {
    expect(evalFormulas(['=VLOOKUP("苹*",A1:B3,2,FALSE)', '=VLOOKUP("?蕉",A1:B3,2,FALSE)'], data)).toEqual([100, 200]);
  });

  it('COUNTIF：比较符、通配符、数值与空值', () => {
    expect(
      evalFormulas(
        ['=COUNTIF(B1:B3,">150")', '=COUNTIF(B1:B3,">=200")', '=COUNTIF(B1:B3,200)', '=COUNTIF(A1:A3,"苹果")', '=COUNTIF(A1:A3,"<>苹果")', '=COUNTIF(A1:A3,"*果")', '=COUNTIF(B1:B4,"")'],
        data
      )
    ).toEqual([2, 2, 1, 2, 1, 2, 1]);
  });

  it('SUMIF：第三参数省略时对条件区域求和', () => {
    expect(
      evalFormulas(
        ['=SUMIF(A1:A3,"苹果",B1:B3)', '=SUMIF(A1:A3,"<>苹果",B1:B3)', '=SUMIF(B1:B3,">150")', '=SUMIF(B1:B3,">=100",B1:B3)', '=SUMIF(A1:A3,"橘子",B1:B3)'],
        data
      )
    ).toEqual([400, 200, 500, 600, 0]);
  });

  it('SUMIF 遇到错误值向上传播', () => {
    const cells = { A1: { raw: 'x' }, B1: { raw: '=1/0' } };
    expect(one('=SUMIF(A1:A1,"x",B1:B1)', cells)).toBe('#DIV/0!');
  });
});

describe('错误处理', () => {
  it('未知函数与未知名称报 #NAME?', () => {
    expect(evalFormulas(['=NOTAFUNC(1,2)', '=FOO(A1)', '=bar'], data)).toEqual(['#NAME?', '#NAME?', '#NAME?']);
  });

  it('语法错误报 #VALUE!', () => {
    expect(evalFormulas(['=1+', '=SUM(', '=1 2', '=)', '="未闭合', '=A1:', '=1+*2'], data)).toEqual([
      '#VALUE!',
      '#VALUE!',
      '#VALUE!',
      '#VALUE!',
      '#VALUE!',
      '#VALUE!',
      '#VALUE!',
    ]);
  });

  it('文本参与算术报 #VALUE!，错误值沿引用链传播', () => {
    const cells = { ...data, F1: { raw: '=1/0' }, F2: { raw: '=F1+1' }, F3: { raw: '=F2&"x"' } };
    expect(evalFormulas(['=A1+1', '=F1', '=F2', '=F3', '=SUM(F1:F2)'], cells)).toEqual(['#VALUE!', '#DIV/0!', '#DIV/0!', '#DIV/0!', '#DIV/0!']);
  });

  it('函数名不区分大小写', () => {
    expect(evalFormulas(['=sum(B1:B3)', '=Round(1.25,1)', '=vlookup("香蕉",a1:b3,2,false)'], data)).toEqual([600, 1.3, 200]);
  });

  it('除零报 #DIV/0!', () => {
    expect(evalFormulas(['=1/0', '=0/0', '=1/(2-2)'], data)).toEqual(['#DIV/0!', '#DIV/0!', '#DIV/0!']);
  });
});

describe('循环引用', () => {
  it('互相引用与自引用都返回 #CIRC!', () => {
    const cells = { A1: { raw: '=A2+1' }, A2: { raw: '=A1+1' }, B1: { raw: '=B1+1' }, C1: { raw: '=SUM(C1:C3)' } };
    const res = evaluateWorkbook(cells, 10, 10);
    expect(res.A1).toEqual({ error: '#CIRC!' });
    expect(res.A2).toEqual({ error: '#CIRC!' });
    expect(res.B1).toEqual({ error: '#CIRC!' });
    expect(res.C1).toEqual({ error: '#CIRC!' });
  });

  it('循环引用可以被 IFERROR 接住，环外的单元格不受影响', () => {
    const cells = { A1: { raw: '=A2' }, A2: { raw: '=A1' }, B1: { raw: '=IFERROR(A1,0)' }, B2: { raw: '=A1+1' }, B3: { raw: '=2+2' } };
    const res = evaluateWorkbook(cells, 10, 10);
    expect(res.B1).toEqual({ value: 0 });
    expect(res.B2).toEqual({ error: '#CIRC!' });
    expect(res.B3).toEqual({ value: 4 });
  });
});

describe('日期时间函数', () => {
  it('TODAY 返回 YYYY/M/D，NOW 额外带时间', () => {
    expect(one('=TODAY()')).toMatch(/^\d{4}\/\d{1,2}\/\d{1,2}$/);
    expect(one('=NOW()')).toMatch(/^\d{4}\/\d{1,2}\/\d{1,2} \d{2}:\d{2}$/);
  });
});

describe('translateFormula：复制粘贴时平移相对引用', () => {
  it('相对引用随行列偏移', () => {
    expect(translateFormula('=SUM(B2:B6)', 0, 1)).toBe('=SUM(C2:C6)');
    expect(translateFormula('=C2-B2', 1, 0)).toBe('=C3-B3');
    expect(translateFormula('=IF(D7<0,"本月超支","本月有结余")', 2, 0)).toBe('=IF(D9<0,"本月超支","本月有结余")');
  });

  it('绝对引用不动', () => {
    expect(translateFormula('=$B$2+$B2+B$2', 1, 1)).toBe('=$B$2+$B3+C$2');
  });

  it('字符串字面量里的内容不动', () => {
    expect(translateFormula('=IF(A1>0,"A1=B2","x")', 1, 1)).toBe('=IF(B2>0,"A1=B2","x")');
    expect(translateFormula('="a""B2""c"&A1', 0, 2)).toBe('="a""B2""c"&C1');
  });

  it('函数名不会被当成引用', () => {
    expect(translateFormula('=LOG10(A1)', 1, 0)).toBe('=LOG10(A2)');
    expect(translateFormula('=SUM(A1:A2)', 1, 1)).toBe('=SUM(B2:B3)');
  });

  it('平移后越界变成 #REF!', () => {
    expect(translateFormula('=A1+B2', -1, 0)).toBe('=#REF!+B1');
    expect(translateFormula('=A1', 0, -1)).toBe('=#REF!');
  });

  it('非公式与非零偏移原样返回', () => {
    expect(translateFormula('普通文本 A1', 1, 1)).toBe('普通文本 A1');
    expect(translateFormula('=A1+1', 0, 0)).toBe('=A1+1');
  });
});

describe('shiftFormulaRefs：插入 / 删除行列时调整公式引用', () => {
  const insRow = (at, count = 1) => ({ axis: 'row', mode: 'insert', at, count });
  const delRow = (at, count = 1) => ({ axis: 'row', mode: 'delete', at, count });
  const insCol = (at, count = 1) => ({ axis: 'col', mode: 'insert', at, count });
  const delCol = (at, count = 1) => ({ axis: 'col', mode: 'delete', at, count });

  it('插入行：插入点及之后的单格引用后移，之前的保持不动', () => {
    expect(shiftFormulaRefs('=A1+B2', insRow(0))).toBe('=A2+B3');
    expect(shiftFormulaRefs('=A3+B4', insRow(2, 2))).toBe('=A5+B6');
    expect(shiftFormulaRefs('=A1+B2+C3', insRow(1))).toBe('=A1+B3+C4');
  });

  it('插入行：区间包含插入点时扩大，整体在下方时一起后移', () => {
    expect(shiftFormulaRefs('=SUM(B2:B6)', insRow(2))).toBe('=SUM(B2:B7)');
    expect(shiftFormulaRefs('=SUM(B2:B6)', insRow(2, 2))).toBe('=SUM(B2:B8)');
    expect(shiftFormulaRefs('=SUM(B2:B6)', insRow(1))).toBe('=SUM(B3:B7)');
    expect(shiftFormulaRefs('=SUM(B2:B6)', insRow(0))).toBe('=SUM(B3:B7)');
    expect(shiftFormulaRefs('=SUM(B2:B6)', insRow(6))).toBe('=SUM(B2:B6)'); // 插在区间下方，不变
  });

  it('插入列：引用右移、区间扩大，多字母列名同样处理', () => {
    expect(shiftFormulaRefs('=A1+B2', insCol(1))).toBe('=A1+C2');
    expect(shiftFormulaRefs('=SUM(B2:D2)', insCol(2))).toBe('=SUM(B2:E2)');
    expect(shiftFormulaRefs('=Z1+AA1', insCol(26))).toBe('=Z1+AB1');
  });

  it('绝对引用（$）同样随插入移动，$ 标记保留', () => {
    expect(shiftFormulaRefs('=$B$2+B$2+$B2', insRow(1))).toBe('=$B$3+B$3+$B3');
    expect(shiftFormulaRefs('=$B$1+B$1+$B1', insRow(1))).toBe('=$B$1+B$1+$B1'); // 插入点之前不动
    expect(shiftFormulaRefs('=$A$1+$B$3', insRow(0))).toBe('=$A$2+$B$4');
    expect(shiftFormulaRefs('=$B$2', insCol(0))).toBe('=$C$2');
  });

  it('删除行：被删范围内的单格变 #REF!，之后的引用前移', () => {
    expect(shiftFormulaRefs('=A1+B2+C3', delRow(1))).toBe('=A1+#REF!+C2');
    expect(shiftFormulaRefs('=SUM(A3:A5)', delRow(0, 2))).toBe('=SUM(A1:A3)');
    expect(shiftFormulaRefs('=$B$2+$B$4', delRow(1))).toBe('=#REF!+$B$3');
  });

  it('删除行：区间收缩；整段被删掉时变 #REF!', () => {
    expect(shiftFormulaRefs('=SUM(B2:B6)', delRow(2))).toBe('=SUM(B2:B5)');
    expect(shiftFormulaRefs('=SUM(B2:B6)', delRow(1))).toBe('=SUM(B2:B5)');
    expect(shiftFormulaRefs('=SUM(B2:B6)', delRow(0, 2))).toBe('=SUM(B1:B4)');
    expect(shiftFormulaRefs('=SUM(B2:B6)', delRow(1, 5))).toBe('=SUM(#REF!)');
    expect(shiftFormulaRefs('=SUM(B2:B6)', delRow(7))).toBe('=SUM(B2:B6)'); // 删在区间下方，不变
  });

  it('删除列：单格变 #REF!、区间收缩、之后的引用左移', () => {
    expect(shiftFormulaRefs('=B1', delCol(0))).toBe('=A1');
    expect(shiftFormulaRefs('=SUM(A1:C1)', delCol(0))).toBe('=SUM(A1:B1)');
    expect(shiftFormulaRefs('=SUM(B1:C1)', delCol(1, 2))).toBe('=SUM(#REF!)');
    expect(shiftFormulaRefs('=SUM(B1:D1)', delCol(1, 2))).toBe('=SUM(B1:B1)'); // D 保留下来并左移成 B
    expect(shiftFormulaRefs('=C3*2', delCol(2))).toBe('=#REF!*2');
  });

  it('字符串字面量不动，函数名不会被当成引用', () => {
    expect(shiftFormulaRefs('=IF(A1>0,"A1 B2","x")&A1', insRow(0))).toBe('=IF(A2>0,"A1 B2","x")&A2');
    expect(shiftFormulaRefs('="a""B2""c"&A1', insRow(0))).toBe('="a""B2""c"&A2');
    expect(shiftFormulaRefs('=LOG10(A1)', insRow(0))).toBe('=LOG10(A2)');
  });

  it('无需改动、非公式与解析失败时原样返回', () => {
    const f = '=A1+B2';
    expect(shiftFormulaRefs(f, insRow(5))).toBe(f);
    expect(shiftFormulaRefs('普通文本 A1', insRow(0))).toBe('普通文本 A1');
    expect(shiftFormulaRefs('=SUM("A1', insRow(0))).toBe('=SUM("A1');
  });

  it('公式里已有 #REF! 时仍能继续调整其他引用，求值也保留 #REF!', () => {
    expect(shiftFormulaRefs('=#REF!+A2', insRow(0))).toBe('=#REF!+A3');
    expect(shiftFormulaRefs('=SUM(#REF!,B2:B3)', delRow(1))).toBe('=SUM(#REF!,B2:B2)');
    expect(one('=#REF!*2', {})).toBe('#REF!');
    expect(one('=IFERROR(#REF!,99)', {})).toBe(99);
  });
});

describe('SUMPRODUCT / INDEX / MATCH / TEXT', () => {
  const table = {
    A1: { raw: '苹果' },
    B1: { raw: '10' },
    C1: { raw: '2' },
    A2: { raw: '香蕉' },
    B2: { raw: '20' },
    C2: { raw: '3' },
    A3: { raw: '苹果' },
    B3: { raw: '30' },
    C3: { raw: '4' },
    D1: { raw: '=1/0' },
    F1: { raw: 'Apple' },
    F2: { raw: 'Banana' },
    G1: { raw: '10' },
    G2: { raw: '20' },
    G3: { raw: '30' },
    G4: { raw: '40' },
    H1: { raw: '50' },
    H2: { raw: '40' },
    H3: { raw: '30' },
    H4: { raw: '20' },
    K1: { raw: '5' },
    L1: { raw: '15' },
    M1: { raw: '25' },
  };

  it('SUMPRODUCT：对应位置相乘再求和，单独一个区域就是求和', () => {
    expect(one('=SUMPRODUCT(B1:B3,C1:C3)', table)).toBe(200); // 10*2 + 20*3 + 30*4
    expect(one('=SUMPRODUCT(B1:B3)', table)).toBe(60);
    expect(one('=SUMPRODUCT(B1:C1,B1:C1)', table)).toBe(104); // 10² + 2²
    // 文本、布尔、空白按 0 处理
    expect(one('=SUMPRODUCT(A1:A2,B1:B2)', table)).toBe(0);
    expect(one('=SUMPRODUCT(B1:B3,C1:C3,{1})', table)).toBe('#VALUE!');
  });

  it('SUMPRODUCT：维度不一致报 #VALUE!，区域里的错误值向上传播，非区域参数报错', () => {
    expect(one('=SUMPRODUCT(B1:B3,C1:C2)', table)).toBe('#VALUE!');
    expect(one('=SUMPRODUCT(B1:C1,B1:B2)', table)).toBe('#VALUE!');
    expect(one('=SUMPRODUCT(D1:D1,B1:B1)', table)).toBe('#DIV/0!');
    expect(one('=SUMPRODUCT(5,5)', table)).toBe('#VALUE!');
    expect(one('=SUMPRODUCT()', table)).toBe('#VALUE!');
  });

  it('INDEX：二维、单列、单行取值；空白返回 0；越界报 #REF!', () => {
    expect(one('=INDEX(B1:C3,2,2)', table)).toBe(3);
    expect(one('=INDEX(B1:C3,3,1)', table)).toBe(30);
    expect(one('=INDEX(B1:B3,2)', table)).toBe(20);
    expect(one('=INDEX(B1:C1,2)', table)).toBe(2); // 单行时第二个参数是列号
    expect(one('=INDEX(B1:C3,2)', table)).toBe(20); // 多列省略列号默认取第 1 列
    expect(one('=INDEX(E1:E2,2)', table)).toBe(0); // 空白格 → 0
    expect(one('=INDEX(B1:C3,4,1)', table)).toBe('#REF!');
    expect(one('=INDEX(B1:C3,1,3)', table)).toBe('#REF!');
    expect(one('=INDEX(B1:C3,0,1)', table)).toBe('#REF!');
    expect(one('=INDEX(B1:C3,1.9,1)', table)).toBe(10); // 小数截断为整数
    expect(one('=INDEX(5,1)', table)).toBe('#VALUE!');
  });

  it('MATCH：0 精确匹配（不区分大小写、支持通配符），找不到报 #N/A', () => {
    expect(one('=MATCH("香蕉",A1:A3,0)', table)).toBe(2);
    expect(one('=MATCH("苹果",A1:A3,0)', table)).toBe(1);
    expect(one('=MATCH("apple",F1:F2,0)', table)).toBe(1);
    expect(one('=MATCH("香*",A1:A3,0)', table)).toBe(2);
    expect(one('=MATCH("香?",A1:A3,0)', table)).toBe(2);
    expect(one('=MATCH("*果",A1:A3,0)', table)).toBe(1);
    expect(one('=MATCH("苹?果",A1:A3,0)', table)).toBe('#N/A'); // ? 只匹配恰好一个字符
    expect(one('=MATCH(20,B1:B3,0)', table)).toBe(2);
    expect(one('=MATCH(15,K1:M1,0)', table)).toBe(2); // 横向区域
    expect(one('=MATCH("西瓜",A1:A3,0)', table)).toBe('#N/A');
    expect(one('=MATCH(99,B1:B3,0)', table)).toBe('#N/A');
  });

  it('MATCH：1 升序近似（默认）、-1 降序近似；多维区域报 #N/A', () => {
    expect(one('=MATCH(25,G1:G4,1)', table)).toBe(2);
    expect(one('=MATCH(25,G1:G4)', table)).toBe(2); // 省略第三参数默认 1
    expect(one('=MATCH(30,G1:G4,1)', table)).toBe(3);
    expect(one('=MATCH(40,G1:G4,1)', table)).toBe(4);
    expect(one('=MATCH(5,G1:G4,1)', table)).toBe('#N/A'); // 比最小值还小
    expect(one('=MATCH(35,H1:H4,-1)', table)).toBe(2); // 降序：最小的大于等于 35 的是 40
    expect(one('=MATCH(50,H1:H4,-1)', table)).toBe(1);
    expect(one('=MATCH(20,H1:H4,-1)', table)).toBe(4);
    expect(one('=MATCH(60,H1:H4,-1)', table)).toBe('#N/A');
    expect(one('=MATCH("苹果",A1:B2,0)', table)).toBe('#N/A'); // 查找区域必须是一行或一列
    expect(one('=MATCH(10,B1:B3,5)', table)).toBe('#N/A'); // 不支持的匹配方式
  });

  it('TEXT：小数位、千分位、百分比、前后缀与补零', () => {
    expect(one('=TEXT(1234.5,"0.00")', table)).toBe('1234.50');
    expect(one('=TEXT(1234.5,"#,##0")', table)).toBe('1,235');
    expect(one('=TEXT(1234.5,"#,##0.00")', table)).toBe('1,234.50');
    expect(one('=TEXT(1234567.891,"#,##0.00")', table)).toBe('1,234,567.89');
    expect(one('=TEXT(0.988,"0.0%")', table)).toBe('98.8%');
    expect(one('=TEXT(0.988,"0%")', table)).toBe('99%');
    expect(one('=TEXT(-1234.5,"¥#,##0.00")', table)).toBe('-¥1,234.50');
    expect(one('=TEXT(12,"000")', table)).toBe('012');
    expect(one('=TEXT(5,"0.##")', table)).toBe('5');
    expect(one('=TEXT(1.5,"0.##")', table)).toBe('1.5');
    expect(one('=TEXT(1.234,"0.##")', table)).toBe('1.23');
    expect(one('=TEXT(-0.001,"0.00")', table)).toBe('0.00');
    expect(one('=TEXT(12,"0"&"元")', table)).toBe('12元');
  });

  it('TEXT：文本原样返回、数字文本按数字格式化、布尔与错误值与未知格式', () => {
    expect(one('=TEXT("你好","0.00")', table)).toBe('你好');
    expect(one('=TEXT("123","0.00")', table)).toBe('123.00');
    expect(one('=TEXT(TRUE,"0.00")', table)).toBe('TRUE');
    expect(one('=TEXT(E1,"0.00")', table)).toBe('0.00'); // 空白按 0
    expect(one('=TEXT(5,"@")', table)).toBe('5');
    expect(one('=TEXT(1234.5,"General")', table)).toBe('1234.5');
    expect(one('=TEXT(1/0,"0.00")', table)).toBe('#DIV/0!');
    expect(one('=TEXT(1.5,"#,##0.00")&" 元"', table)).toBe('1.50 元');
  });
});
