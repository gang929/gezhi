import { describe, it, expect } from 'vitest';
import { evaluateWorkbook, translateFormula } from '../src/core/engine/index.js';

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
    expect(evalFormulas(['=SUMPRODUCT(1,2)', '=FOO(A1)', '=bar'], data)).toEqual(['#NAME?', '#NAME?', '#NAME?']);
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
